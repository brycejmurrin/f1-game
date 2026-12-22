/* flake-tally.test.mjs — nightly flake tally parsers and aggregation.
 *
 * The tool reads scheduled CI runs for deflake / quarantine targets. The
 * load-bearing pure bits (no network): Playwright report.json outcomes,
 * live-reporter FLAKY / x FAIL log lines, junit retry pairs, markdown table,
 * and exact-name artifact URL shaping (never a repo-wide page scan).
 *
 * Run: node --test tests/unit/flake-tally.test.mjs
 */
import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { deflateRawSync } from "node:zlib";
import {
  normaliseSpec,
  reportTitle,
  parseReportJson,
  parseLiveLogFlakes,
  parseJunitAttempts,
  extractReportJsonFromHtml,
  readZipEntry,
  tallyEvents,
  formatMarkdownTable,
  isPlaywrightArtifactName,
  artifactNamePath,
  pickArtifactForRun,
  DEPLOY_BRANCH,
  ARTIFACT_PREFIX,
} from "../../tools/ci/flake-tally.mjs";
import LiveReporter from "../helpers/live-reporter.js";
import { mkTmpDir } from "../helpers/tmp-dir.mjs";
import { ROOT } from "../helpers/root.mjs";

const FIX = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "fixtures", "flake-tally");

// Workflow shells are stubbed on PATH. On a Cursor VM, bash with a socket for
// stdin sources ~/.bashrc and prepends /usr/local/cargo/bin, so the real node
// runs flake-tally and GitHub answers 401. Closed stdin, --norc, and a bad
// token keep the script on the stubs.
function runWorkflowShell(script, env) {
  return spawnSync("bash", ["--noprofile", "--norc", "-eo", "pipefail", "-c", script], {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
    env: { ...env, GH_TOKEN: "bad-token", GITHUB_TOKEN: "bad-token" },
  });
}

test("normaliseSpec restores the tests/ prefix junit and reports drop", () => {
  assert.equal(normaliseSpec("specs/agent-view.spec.js"), "tests/specs/agent-view.spec.js");
  assert.equal(normaliseSpec("tests/specs/smoke.spec.js"), "tests/specs/smoke.spec.js");
  assert.equal(normaliseSpec("./specs/smoke.spec.js"), "tests/specs/smoke.spec.js");
});

test("reportTitle joins path + title like live-reporter key()", () => {
  assert.equal(reportTitle(["atmosphere()"], "night is dark"), "atmosphere() › night is dark");
  assert.equal(reportTitle([], "solo"), "solo");
});

test("parseReportJson: flaky → flaky-pass, unexpected → fail", () => {
  const report = JSON.parse(fs.readFileSync(path.join(FIX, "report-flaky.json"), "utf8"));
  const ev = parseReportJson(report, 38392542652);
  assert.deepEqual(ev, [
    {
      spec: "tests/specs/agent-view.spec.js",
      title: "atmosphere() › night is dark, floodlit, and names the moon — not a high sun",
      kind: "flaky",
      runId: 38392542652,
    },
    {
      spec: "tests/specs/agent-view.spec.js",
      title: "frame() › driving on track, the road dominates the lower frame",
      kind: "flaky",
      runId: 38392542652,
    },
    {
      spec: "tests/specs/parts-persistence.spec.js",
      title: "Parts persistence — localStorage writes › selecting a gearbox part saves it to localStorage",
      kind: "fail",
      runId: 38392542652,
      retried: false,
    },
  ]);
});

test("parseLiveLogFlakes reads = FLAKY BLOCKING rows and x FAIL lines", () => {
  const log = fs.readFileSync(path.join(FIX, "live-reporter-flaky.log"), "utf8");
  const ev = parseLiveLogFlakes(log, 99);
  assert.equal(ev.filter((e) => e.kind === "flaky").length, 2);
  assert.equal(ev.filter((e) => e.kind === "fail").length, 1);
  assert.ok(ev.some((e) => e.kind === "flaky" && /atmosphere/.test(e.title)));
  assert.ok(ev.some((e) => e.kind === "fail" && e.spec.endsWith("menu-keyboard.spec.js")));
});

// #14112: titlePath() tails, driven through the real reporter so a format change there reds here.
const PAREN = JSON.parse(fs.readFileSync(path.join(FIX, "paren-titles.json"), "utf8"));

/** One run's log as Actions stores it: each case fails its only attempt, or passes on retry. */
function reporterLog(cases, { retryPass = false, stamp = true, statuses = retryPass ? ["failed", "passed"] : ["failed"] } = {}) {
  const r = new LiveReporter();
  const lines = [];
  r.write = (l) => lines.push(l);
  r.startHeartbeat = () => {};
  const tests = cases.map(({ spec, path: parts }, i) => ({
    id: `t${i}`,
    titlePath: () => ["", "", spec, ...parts],
    location: { file: `/w/tests/${spec}` },
    retries: statuses.length - 1,
    results: [],
    outcome: () => (retryPass ? "flaky" : "unexpected"),
  }));
  r.onBegin({ workers: 1 }, { allTests: () => tests });
  for (const t of tests) {
    for (const status of statuses) {
      const result = { status, duration: 1234, workerIndex: 0, annotations: [], steps: [], attachments: [] };
      t.results.push(result);
      r.onTestBegin(t, result);
      r.onTestEnd(t, result);
    }
  }
  r.onEnd({ status: retryPass ? "passed" : "failed" });
  return lines.map((l) => (stamp ? `2026-12-21T11:47:13.9864105Z ${l}` : l)).join("\n");
}

test("#14112: live-reporter titles round-trip whole: only the terminal duration is dropped", () => {
  const want = PAREN.map((c) => [`tests/${c.spec}`, c.path.join(" › ")]);
  assert.ok(want.some(([, t]) => /\(large\)$/.test(t)) && want.some(([, t]) => /\(larger\)$/.test(t)));
  for (const stamp of [true, false]) {
    const got = parseLiveLogFlakes(reporterLog(PAREN, { stamp }), 1).filter((e) => e.kind === "fail");
    assert.deepEqual(got.map((e) => [e.spec, e.title]), want, `timestamp prefix: ${stamp}`);
  }
});

test("#14112: (large) and (larger) failures stay separate rows; the same title on 3 branches still counts", () => {
  const at = (c, i) => parseLiveLogFlakes(reporterLog([c]), i).map((e) => ({ ...e, branch: `cursor/${i}` }));
  const [large, larger] = PAREN;
  const mixed = tallyEvents([...at(large, 1), ...at(larger, 2), ...at(large, 3)]);
  assert.deepEqual(mixed.map((r) => [r.test, r.fails]), [[large.path.join(" › "), 2], [larger.path.join(" › "), 1]]);
  assert.deepEqual([baseRedRows(mixed), proposeRows(mixed)], [[], []]);
  for (const c of PAREN) {
    const same = tallyEvents([...at(c, 1), ...at(c, 2), ...at(c, 3)]);
    assert.deepEqual([same.length, baseRedRows(same).length, bugRows(same).length], [1, 1, 1], c.path.join(" › "));
  }
});

test("#14112: a retry pass joins the row of the same title's failure", () => {
  const rows = tallyEvents([
    ...parseLiveLogFlakes(reporterLog(PAREN), 1),
    ...parseLiveLogFlakes(reporterLog(PAREN, { retryPass: true }), 2),
  ]);
  assert.deepEqual(rows.map((r) => [r.fails, r.flakyPasses]), PAREN.map(() => [1, 1]));
});

test("parseJunitAttempts: fail-then-pass is flaky; lone failure is fail", () => {
  const xml = fs.readFileSync(path.join(FIX, "junit-retries.xml"), "utf8");
  const ev = parseJunitAttempts(xml, 7);
  assert.deepEqual(
    ev.map((e) => [e.kind, e.title]).sort(),
    [
      ["fail", "hard fail"],
      ["flaky", "flaky one"],
    ].sort(),
  );
});

test("extractReportJsonFromHtml reads embedded zip report.json", () => {
  const report = { files: [{ fileName: "specs/smoke.spec.js", tests: [{ title: "t", path: [], outcome: "flaky" }] }] };
  const raw = Buffer.from(JSON.stringify(report), "utf8");
  const compressed = deflateRawSync(raw);
  // Build a one-entry zip (local + central + EOCD) with deflated report.json
  const name = Buffer.from("report.json");
  const local = Buffer.alloc(30 + name.length);
  local.writeUInt32LE(0x04034b50, 0);
  local.writeUInt16LE(20, 4);
  local.writeUInt16LE(0, 6);
  local.writeUInt16LE(8, 8); // deflate
  local.writeUInt32LE(0, 10);
  local.writeUInt32LE(0, 14); // crc ignored
  local.writeUInt32LE(compressed.length, 18);
  local.writeUInt32LE(raw.length, 22);
  local.writeUInt16LE(name.length, 26);
  local.writeUInt16LE(0, 28);
  name.copy(local, 30);
  const cd = Buffer.alloc(46 + name.length);
  cd.writeUInt32LE(0x02014b50, 0);
  cd.writeUInt16LE(20, 4);
  cd.writeUInt16LE(20, 6);
  cd.writeUInt16LE(0, 8);
  cd.writeUInt16LE(8, 10);
  cd.writeUInt32LE(0, 12);
  cd.writeUInt32LE(0, 16);
  cd.writeUInt32LE(compressed.length, 20);
  cd.writeUInt32LE(raw.length, 24);
  cd.writeUInt16LE(name.length, 28);
  cd.writeUInt16LE(0, 30);
  cd.writeUInt16LE(0, 32);
  cd.writeUInt16LE(0, 34);
  cd.writeUInt16LE(0, 36);
  cd.writeUInt32LE(0, 38);
  cd.writeUInt32LE(0, 42); // local offset
  name.copy(cd, 46);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(1, 8);
  eocd.writeUInt16LE(1, 10);
  eocd.writeUInt32LE(cd.length, 12);
  eocd.writeUInt32LE(local.length + compressed.length, 16);
  eocd.writeUInt16LE(0, 20);
  const zip = Buffer.concat([local, compressed, cd, eocd]);
  assert.equal(readZipEntry(zip, "report.json"), JSON.stringify(report));
  const html = `<html><script>x</script><a href="data:application/zip;base64,${zip.toString("base64")}"></a></html>`;
  const parsed = extractReportJsonFromHtml(html);
  assert.deepEqual(parseReportJson(parsed, 1), [{
    spec: "tests/specs/smoke.spec.js",
    title: "t",
    kind: "flaky",
    runId: 1,
  }]);
});

test("tallyEvents aggregates fails, flaky-passes, runs seen, last seen run id", () => {
  const rows = tallyEvents([
    { spec: "tests/specs/smoke.spec.js", title: "one", kind: "flaky", runId: 10 },
    { spec: "tests/specs/smoke.spec.js", title: "one", kind: "flaky", runId: 11 },
    { spec: "tests/specs/smoke.spec.js", title: "one", kind: "fail", runId: 12 },
    { spec: "tests/specs/agent-view.spec.js", title: "two", kind: "fail", runId: 10 },
  ]);
  assert.equal(rows[0].spec, "tests/specs/smoke.spec.js");
  assert.equal(rows[0].flakyPasses, 2);
  assert.equal(rows[0].fails, 1);
  assert.equal(rows[0].runsSeen, 3);
  assert.equal(rows[0].lastSeenRunId, 12);
  assert.equal(rows[1].fails, 1);
  assert.equal(rows[1].flakyPasses, 0);
});

test("formatMarkdownTable has the required columns and deploy branch", () => {
  const md = formatMarkdownTable([
    { test: "t", spec: "tests/specs/smoke.spec.js", fails: 1, flakyPasses: 2, runsSeen: 3, lastSeenRunId: 99 },
  ], { runsExamined: 14 });
  assert.match(md, /\| test \| spec \| fails \| flaky-passes \| runs seen \| last seen run id \|/);
  assert.match(md, /\| t \| tests\/specs\/smoke\.spec\.js \| 1 \| 2 \| 3 \| 99 \|/);
  assert.match(md, new RegExp(DEPLOY_BRANCH.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
  assert.match(md, /Scheduled CI runs examined: \*\*14\*\*/);
});

test("artifact lookups are exact-name; never a bare repo-wide page scan", () => {
  assert.equal(isPlaywrightArtifactName(ARTIFACT_PREFIX + "smoke-2"), true);
  assert.equal(isPlaywrightArtifactName("spec-timings-junit-smoke-2"), false);
  const p = artifactNamePath("playwright-artifacts-smoke-2");
  assert.match(p, /^actions\/artifacts\?per_page=100&name=playwright-artifacts-smoke-2$/);
  assert.match(p, /[?&]name=/);
  // Source must not page repo-wide without name= (the garage-before 500 class).
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
  const src = fs.readFileSync(path.join(root, "tools/ci/flake-tally.mjs"), "utf8");
  assert.doesNotMatch(src, /actions\/artifacts\?per_page=\d+&page=/);
  assert.match(src, /name=\$\{encodeURIComponent\(name\)\}/);
});

test("pickArtifactForRun keeps the matching workflow_run id", () => {
  const arts = [
    { id: 1, name: "playwright-artifacts-smoke-2", expired: false, workflow_run: { id: 111 } },
    { id: 2, name: "playwright-artifacts-smoke-2", expired: false, workflow_run: { id: 38392542652 } },
  ];
  assert.equal(pickArtifactForRun(arts, 38392542652).id, 2);
  assert.equal(pickArtifactForRun(arts, 999), null);
});

// #2188: Node's built-in fetch ignores HTTPS_PROXY, so in a cloud container the
// GitHub callers got 401 / a rate-limited 403. They default to proxyFetch.
test("#2188: GitHub callers default to the proxy-aware fetch; curl carries headers on stdin and never disables TLS", async () => {
  const { fetchBypassesProxy, pickFetch, curlRequest, parseCurlStatus, curlFetch } = await import("../../tools/lib/proxy-fetch.mjs");
  assert.equal(fetchBypassesProxy({ HTTPS_PROXY: "http://p:1" }), true);
  assert.equal(fetchBypassesProxy({ https_proxy: "http://p:1" }), true);
  assert.equal(fetchBypassesProxy({ HTTPS_PROXY: "http://p:1", NODE_USE_ENV_PROXY: "1" }), false, "Node proxies itself");
  assert.equal(fetchBypassesProxy({}), false);
  assert.notEqual(pickFetch({ HTTPS_PROXY: "x" }).toString(), pickFetch({}).toString());
  const { args, config } = curlRequest("https://api.github.com/x", { headers: { Authorization: "Bearer SECRET", Accept: "a\"b" }, timeoutMs: 3000 });
  assert.ok(!args.join(" ").includes("SECRET"), "the token never reaches argv");
  assert.match(config, /^header = "Authorization: Bearer SECRET"$/m);
  assert.match(config, /^header = "Accept: a\\"b"$/m);
  assert.ok(args.includes("-L") && args.includes("-K") && args.includes("3"));
  assert.ok(!args.some((a) => /^(-k|--insecure|--proxy-insecure)$/.test(a)), "TLS verification is never disabled");
  assert.equal(parseCurlStatus("\n__APEX_HTTP_CODE__404"), 404);
  assert.equal(parseCurlStatus("curl: (6) could not resolve"), null);
  // curlFetch over a fake child: body bytes, status and the stdin config.
  const { EventEmitter } = await import("node:events");
  const { PassThrough } = await import("node:stream");
  let stdin = "";
  const fakeSpawn = () => {
    const c = new EventEmitter();
    c.stdout = new PassThrough(); c.stderr = new PassThrough();
    c.stdin = { end: (s) => { stdin = s; setImmediate(() => { c.stdout.end(Buffer.from('{"ok":1}')); c.stderr.end("\n__APEX_HTTP_CODE__200"); setImmediate(() => c.emit("close", 0)); }); } };
    c.kill = () => {};
    return c;
  };
  const res = await curlFetch("https://api.github.com/y", { headers: { Authorization: "Bearer T" } }, fakeSpawn);
  assert.equal(res.status, 200);
  assert.equal(res.ok, true);
  assert.deepEqual(await res.json(), { ok: 1 });
  assert.match(stdin, /Authorization: Bearer T/);
  // The three callers import it instead of a bare fetch.
  for (const f of ["tools/ci/flake-tally.mjs", "tools/ci/live-run-check.mjs", "tools/shot/garage-before.mjs"]) {   // live-run-check: verify-change imports liveCiRuns from it (audit4 C2)
    const src = fs.readFileSync(fileURLToPath(new URL(`../../${f}`, import.meta.url)), "utf8");
    assert.match(src, /import \{ proxyFetch \} from "\.\.\/lib\/proxy-fetch\.mjs"/, f);
    assert.doesNotMatch(src.replace(/\/\/.*$/gm, ""), /(^|[^.\w])fetch\(|globalThis\.fetch/m, `${f} has no bare fetch left`);
  }
});

// ── daily tally (2026-10-16, CI/CD review #2333) ───────────────────────────
import {
  proposeRows,
  bugRows,
  collectQuarantinedRetries,
  greenCiLanes,
  groupsHolding,
  runFlakeTally,
  quarantineRows,
  quarantineSchemaKeys,
  formatIssueBody,
  listAllRuns,
  listRunJobs,
  JOBS_PAGE,
  upsertIssue,
  baseRedRows, formatBaseRedBody, syncBaseRedIssue, BASE_RED_MARKER, BASE_RED_TITLE,
  baseRedIssueAction, baseRedWindowHours, pickLastBaseRedRun, lastSuccessfulBaseRedRun,
  hasBaseRedReceipt, BASE_RED_RECEIPT_STEP, MAX_JOB_PAGES,
  setFlakeTallyTestHooks,
  ISSUE_MARKER,
  ISSUE_TITLE,
  PROPOSE_FLAKY_RUNS,
  PROPOSE_FAIL_BRANCHES,
} from "../../tools/ci/flake-tally.mjs";


test("tallyEvents keeps the distinct branches a test failed on", () => {
  const rows = tallyEvents([
    { spec: "tests/specs/hud-layout.spec.js", title: "u", kind: "fail", runId: 3, branch: "cursor/p" },
    { spec: "tests/specs/hud-layout.spec.js", title: "u", kind: "fail", runId: 4, branch: "cursor/q" },
    { spec: "tests/specs/hud-layout.spec.js", title: "u", kind: "fail", runId: 5, branch: "cursor/p" },
  ]);
  assert.deepEqual(rows[0].branches, ["cursor/p", "cursor/q"]);
});

test("proposeRows: a pass-on-retry in 2 runs, or a fail on 3 branches with a pass on retry, is proposed; one branch's red is not", () => {
  assert.equal(PROPOSE_FLAKY_RUNS, 2);
  assert.equal(PROPOSE_FAIL_BRANCHES, 3);
  const rows = tallyEvents([
    { spec: "tests/specs/smoke.spec.js", title: "t", kind: "flaky", runId: 1, branch: "x" },
    { spec: "tests/specs/smoke.spec.js", title: "t", kind: "flaky", runId: 2, branch: "y" },
    { spec: "tests/specs/hud-layout.spec.js", title: "u", kind: "fail", runId: 3, branch: "p" },
    { spec: "tests/specs/hud-layout.spec.js", title: "u", kind: "fail", runId: 4, branch: "q" },
    { spec: "tests/specs/hud-layout.spec.js", title: "u", kind: "fail", runId: 5, branch: "r" },
    { spec: "tests/specs/hud-layout.spec.js", title: "u", kind: "flaky", runId: 9, branch: "r" },
    { spec: "tests/specs/menu-baseline.spec.js", title: "v", kind: "fail", runId: 6, branch: "p" },
    { spec: "tests/specs/menu-baseline.spec.js", title: "v", kind: "fail", runId: 7, branch: "p" },
    { spec: "tests/specs/agent-view.spec.js", title: "w", kind: "flaky", runId: 8, branch: "p" },
  ]);
  const p = proposeRows(rows);
  assert.deepEqual(p.map((r) => r.spec).sort(), ["tests/specs/hud-layout.spec.js", "tests/specs/smoke.spec.js"]);
  assert.match(p.find((r) => r.spec.endsWith("smoke.spec.js")).reason, /passed only on retry in 2 run/);
  assert.equal(p.find((r) => r.spec.endsWith("hud-layout.spec.js")).reason, "failed first-try on 3 branches (p, q, r) and passed on retry in 1 run(s)");
  assert.deepEqual(bugRows(rows), [], "a pass on retry, or one branch's red, is not on the bug list");
});

/** The non-empty lines under one `## ` heading of a report (heading included), or [] when it is absent. */
const section = (md, heading) => (md.split(/\n(?=## |Re-run by hand)/).find((part) => part.startsWith(`## ${heading}`)) || "").split("\n").filter(Boolean);

test("#14325: red on 3 branches with no pass on retry is one bug row, never a proposal or a quarantine row", () => {
  const spec = "tests/specs/phone-shipped-defaults.spec.js";
  const at = (retried) => tallyEvents(["p", "q", "r"].map((branch, i) =>
    ({ spec, title: "fits", kind: "fail", runId: i + 1, branch, ...(retried[i] === undefined ? {} : { retried: retried[i] }) })));
  const rows = at([false, false, false]);   // three --retries=0 legs
  assert.deepEqual([proposeRows(rows), quarantineRows(proposeRows(rows)), baseRedRows(rows).length], [[], [], 1]);
  assert.deepEqual(bugRows(rows).map((b) => [b.spec, b.reason]),
    [[spec, "failed on 3 branches (p, q, r), no pass on retry; no retry was tried"]]);
  const why = "failed on 3 branches (p, q, r), no pass on retry";
  assert.equal(bugRows(at([true, false, true]))[0].reason, `${why}; no retry was tried in 1 of 3 failures`);
  assert.equal(bugRows(at([true, true, true]))[0].reason, why);
  assert.equal(bugRows(at([]))[0].reason, why, "a source that does not say claims nothing");
  const body = formatIssueBody(rows, { proposals: proposeRows(rows), bugs: bugRows(rows) });
  assert.equal(section(body, "Proposed quarantine rows").length, 2, "the heading and its None line: no row, no JSON");
  assert.deepEqual(section(body, "Fails every time"), ["## Fails every time, treat as a bug (1)", `- \`${spec}\` › fits — ${why}; no retry was tried`]);
  assert.deepEqual(section(body, "Quarantined retries"), [], "no green read, no section");
});

test("#14325: the live log says whether a failure had a retry", () => {
  const [c] = PAREN;
  assert.deepEqual(parseLiveLogFlakes(reporterLog([c]), 1).map((e) => e.retried), [false]);
  assert.deepEqual(parseLiveLogFlakes(reporterLog([c], { statuses: ["failed", "failed"] }), 1).map((e) => [e.kind, e.retried]), [["fail", true]]);
});

// ── #14325 member 2: a quarantined test's retries on green runs ──────────
const Q_ROW = { spec: "tests/specs/garage-out-before-card.spec.js", title: "garage-out › Data Hub JUMP IN" };
const Q_LOG = ["2026-12-20T02:12:40.5Z [02:12:40] = FLAKY: 1 test(s) passed only on retry (deterministic suite — investigate)",
  `2026-12-20T02:12:40.5Z              quarantined  ${Q_ROW.spec} › ${Q_ROW.title}`,
  "2026-12-20T02:12:40.5Z [02:12:40] = run passed  (224/216 done, 0 failed, 0 skipped)"].join("\n");
const Q_GROUPS = { "test:car": { kind: "browser", files: ["tests/specs/garage-*.spec.js"] }, "test:ui": { kind: "browser", files: ["tests/specs/hud-layout.spec.js"] } };
const Q_LEG = "Selected specs (change-aware gate) (oversize-garage-out-before-card-1of2, tests/specs/garage-out-...";

/** GitHub with one green train run (a quarantined leg), one green PR run and `sweeps` green sweeps. */
function greenHooks({ sweeps = 0, log = Q_LOG } = {}) {
  const calls = [];
  const json = (o) => ({ status: 200, arrayBuffer: async () => Buffer.from(typeof o === "string" ? o : JSON.stringify(o)) });
  setFlakeTallyTestHooks({ delay: async () => {}, fetch: async (url) => {
    calls.push(url);
    if (/actions\/runs\?status=failure/.test(url)) return json({ workflow_runs: [] });
    if (/tip-sweep\.yml\/runs\?status=success/.test(url)) return json({ workflow_runs: Array.from({ length: sweeps }, (_, i) => ({ id: 100 + i })) });
    if (/ci\.yml\/runs\?status=success/.test(url)) return json({ workflow_runs: [{ id: 7, head_branch: "claude/x" }, { id: 8, head_branch: "train/20261221T1" }] });
    if (/runs\/8\/artifacts/.test(url)) return json({ artifacts: [{ name: "spec-timings-junit-selected-oversize-garage-out-before-card-1of2-10" }, { name: "spec-timings-junit-selected-packed-1-2" }] });
    if (/runs\/8\/jobs/.test(url)) return json({ jobs: [{ id: 81, name: "Selected specs (change-aware gate) (packed-1, tests/specs/smoke.spec.js)", conclusion: "success" }, { id: 82, name: Q_LEG, conclusion: "success" }] });
    if (/runs\/1\d\d\/jobs/.test(url)) return json({ jobs: [{ id: 91, name: "sweep ui 2/4", conclusion: "success" }, { id: 92, name: "sweep car", conclusion: "success" }] });
    if (/jobs\/(82|92)\/logs/.test(url)) return json(log);
    throw new Error(`unexpected ${url}`);
  } });
  return calls;
}

test("#14325: one green run with a quarantined retry counts 1; only lanes that can hold the row are read", async () => {
  try {
    let calls = greenHooks();
    const g = await collectQuarantinedRetries({ token: "t", quarantine: [Q_ROW], groups: Q_GROUPS });
    assert.deepEqual(g.rows, [{ ...Q_ROW, retries: 1, legs: 1 }]);
    assert.deepEqual([g.calls, calls.length, g.capped, g.notes], [5, 5, false, []], "2 run lists, artifacts, jobs, 1 log");
    assert.equal(calls.filter((u) => u.split("/").includes("7")).length, 0, "a PR-branch run is not read");

    greenHooks({ sweeps: 1 });
    assert.deepEqual((await collectQuarantinedRetries({ token: "t", quarantine: [Q_ROW], groups: Q_GROUPS })).rows, [{ ...Q_ROW, retries: 2, legs: 2 }], "a green sweep of its group counts too");

    greenHooks({ log: Q_LOG.replace("quarantined ", "unlisted    ") });
    assert.deepEqual((await collectQuarantinedRetries({ token: "t", quarantine: [Q_ROW], groups: Q_GROUPS })).rows, [{ ...Q_ROW, retries: 0, legs: 1 }]);

    calls = greenHooks();
    const none = await collectQuarantinedRetries({ token: "t", quarantine: [], groups: Q_GROUPS });
    assert.deepEqual([none.rows, none.calls, calls], [[], 0, []], "no quarantine rows: no API call");

    calls = greenHooks({ sweeps: 30 });
    const capped = await collectQuarantinedRetries({ token: "t", quarantine: [Q_ROW], groups: Q_GROUPS, cap: 6 });
    assert.deepEqual([capped.calls, calls.length, capped.capped], [6, 6, true]);
    assert.equal(section(formatIssueBody([], { green: capped }), "Quarantined retries").at(-1), "**Partial read:** the 6-call cap was reached, so each count is a minimum.");
  } finally { setFlakeTallyTestHooks(); }
});

test("#14325: the daily tally reports the green-run count; --base-red never reads green runs", async () => {
  const workDir = mkTmpDir("flake-tally-");
  const saved = { s: process.env.GITHUB_STEP_SUMMARY, o: process.env.GITHUB_OUTPUT };
  delete process.env.GITHUB_STEP_SUMMARY; delete process.env.GITHUB_OUTPUT;
  try {
    let calls = greenHooks();
    const r = await runFlakeTally(["--events", "all", "--propose", "--work-dir", workDir], { token: "t", quarantine: [Q_ROW] });
    assert.equal(section(r.text, "Quarantined retries").at(-1), `- \`${Q_ROW.spec}\` › ${Q_ROW.title} — 1 pass(es) on retry in 1 green leg(s) read`);
    calls = greenHooks();
    const empty = await runFlakeTally(["--events", "all", "--propose", "--work-dir", workDir], { token: "t", quarantine: [] });
    assert.deepEqual([calls.length, section(empty.text, "Quarantined retries")], [1, []], "an empty ledger adds no call: the failed-run list only");
    calls = greenHooks();
    await runFlakeTally(["--base-red", "--work-dir", workDir], { token: "t", quarantine: [Q_ROW] });
    assert.equal(calls.length, 1);
  } finally {
    setFlakeTallyTestHooks();
    for (const [k, v] of [["GITHUB_STEP_SUMMARY", saved.s], ["GITHUB_OUTPUT", saved.o]]) if (v !== undefined) process.env[k] = v;
    fs.rmSync(workDir, { recursive: true, force: true });
  }
});

test("#14325: lane names match the real legs, and a spec whose name starts the same does not", () => {
  const [lane] = greenCiLanes([Q_ROW.spec]);
  const art = (n) => lane.artifact.test(`spec-timings-junit-selected-${n}`);
  assert.deepEqual(["oversize-garage-out-before-card-17", "oversize-garage-out-before-card-1of2-25", "oversize-garage-out-before-card-more-3", "packed-1-26"].map(art), [true, true, false, false]);
  const smoke = greenCiLanes(["tests/specs/smoke.spec.js"], true)[1];
  assert.deepEqual([lane.job.test(Q_LEG), smoke.job.test("Smoke (page boots, __apex responds) (1)")], [true, true]);
  const groups = JSON.parse(fs.readFileSync(path.join(ROOT, "tests/groups.json"), "utf8")).groups;
  assert.notEqual(groupsHolding([Q_ROW.spec], groups).indexOf("car"), -1);
});

test("quarantineRows follows the ledger's shape: legacy spec rows, or #2280's exact-title rows with evidence and expiry", () => {
  const p = proposeRows(tallyEvents([
    { spec: "tests/specs/smoke.spec.js", title: "t", kind: "flaky", runId: 11, branch: "x" },
    { spec: "tests/specs/smoke.spec.js", title: "t", kind: "flaky", runId: 12, branch: "y" },
  ]));
  const today = new Date("2026-10-16T00:00:00Z");
  const legacy = quarantineRows(p, { today });
  assert.deepEqual(Object.keys(legacy[0]), ["spec", "since", "owner", "why"]);
  assert.equal(legacy[0].since, "2026-10-16");
  assert.match(legacy[0].why, /actions\/runs\/12/);
  const exact = quarantineRows(p, { today, schemaKeys: ["spec", "since", "owner", "why", "title", "evidence", "expires", "review"] });
  assert.equal(exact[0].title, "t");
  assert.equal(exact[0].expires, "2026-11-15");
  assert.match(exact[0].evidence, /actions\/runs\/12$/);
  // The shape is read from the committed ledger, so the tool never prints a row its test would refuse.
  const keys = quarantineSchemaKeys();
  const ledger = JSON.parse(fs.readFileSync(path.join(ROOT, "tests/data/flaky-quarantine.json"), "utf8"));
  const row0 = ledger.quarantine && ledger.quarantine[0];
  assert.deepEqual(keys, row0 ? Object.keys(row0) : keys);
});

test("formatIssueBody starts with the marker and carries the table, the proposals and the hand recipe", () => {
  const rows = tallyEvents([{ spec: "tests/specs/smoke.spec.js", title: "t | pipe", kind: "fail", runId: 1, branch: "x" }]);
  const body = formatIssueBody(rows, { runsExamined: 3, days: 2, proposals: [], quarantine: [], now: new Date("2026-10-16T03:00:00Z") });
  assert.ok(body.startsWith(ISSUE_MARKER));
  assert.match(body, /\*\*3\*\* runs/);
  assert.match(body, /\| t \\\| pipe \| tests\/specs\/smoke\.spec\.js \| 1 \| 0 \| 1 \| 1 \| 1 \|/);
  assert.match(body, /None: no test passed only on retry/);
  assert.match(body, /flake-tally\.mjs --events all --days 2 --propose/);
});

test("listAllRuns pages FAILED ci.yml / pages.yml runs since the window; green, cancelled and other workflows are skipped", async () => {
  const calls = [];
  setFlakeTallyTestHooks({
    fetch: async (url) => {
      calls.push(url);
      const page = Number(/[?&]page=(\d+)/.exec(url)?.[1]);
      const runs = page === 1
        ? [{ id: 1, path: ".github/workflows/ci.yml", conclusion: "success" },
          { id: 2, path: ".github/workflows/pages.yml", conclusion: "failure" },
          { id: 3, path: ".github/workflows/ci.yml", conclusion: "cancelled" },
          { id: 4, path: ".github/workflows/gpu-census.yml", conclusion: "failure" },
          { id: 5, path: ".github/workflows/ci.yml", conclusion: "failure" }]
        : [];
      return { status: 200, arrayBuffer: async () => Buffer.from(JSON.stringify({ workflow_runs: runs })) };
    },
    delay: async () => {},
  });
  try {
    const r = await listAllRuns({ days: 2, token: "t", now: new Date("2026-10-16T00:00:00Z") });
    assert.deepEqual(r.runs.map((x) => x.id), [2, 5]);
    assert.match(calls[0], /actions\/runs\?status=failure&created=%3E%3D2026-10-14T00%3A00%3A00Z&per_page=100&page=1/);
    assert.equal(calls.length, 1, "a short page ends the listing");
    calls.length = 0;
    const capped = await listAllRuns({ days: 2, token: "t", now: new Date("2026-10-16T00:00:00Z"), maxRuns: 1 });
    assert.deepEqual(capped.runs.map((x) => x.id), [2], "maxRuns bounds the API budget");
  } finally { setFlakeTallyTestHooks(); }
});

test("upsertIssue rewrites the open marker issue, else creates one with the flaky label", async () => {
  const calls = [];
  const hook = (issues) => ({
    fetch: async (url, init) => {
      calls.push([init.method, url, init.body ? JSON.parse(init.body) : null]);
      if (init.method === "GET") return { status: 200, arrayBuffer: async () => Buffer.from(JSON.stringify(issues)) };
      return { status: 200, arrayBuffer: async () => Buffer.from(JSON.stringify({ number: 77 })) };
    },
    delay: async () => {},
  });
  try {
    setFlakeTallyTestHooks(hook([{ number: 5, body: ISSUE_MARKER + "\nold" }, { number: 6, body: "unrelated" }]));
    assert.deepEqual(await upsertIssue("new body", { token: "t" }), { number: 5, updated: true });
    assert.equal(calls[1][0], "PATCH");
    assert.match(calls[1][1], /issues\/5$/);
    assert.equal(calls[1][2].body, "new body");
    calls.length = 0;
    setFlakeTallyTestHooks(hook([]));
    assert.deepEqual(await upsertIssue("new body", { token: "t" }), { number: 77, created: true });
    assert.equal(calls[1][0], "POST");
    assert.deepEqual(calls[1][2], { title: ISSUE_TITLE, body: "new body", labels: ["flaky"] });
  } finally { setFlakeTallyTestHooks(); }
});

const row = (spec, branches, fails = 1) => ({ test: "t", spec, fails, flakyPasses: 0, runsSeen: fails, lastSeenRunId: 9, branches, failBranches: fails ? branches : [] });

test("baseRedRows: 3 unrelated branches, or 2 with a train, is a red on the base; one branch's red and a retry-pass are not", () => {
  const rows = [
    row("tests/specs/menu-keyboard.spec.js", ["cursor/a", "cursor/b", "cursor/c"], 3),
    row("tests/specs/hud-layout.spec.js", ["cursor/a", DEPLOY_BRANCH], 2),
    row("tests/specs/career.spec.js", ["cursor/a", "cursor/b"], 2),
    row("tests/specs/smoke.spec.js", ["cursor/a"], 4),
    { ...row("tests/specs/agent-view.spec.js", ["cursor/a", "cursor/b", "cursor/c"], 0), flakyPasses: 3 },
  ];
  const got = baseRedRows(rows).map((r) => r.spec);
  assert.deepEqual(got, ["tests/specs/menu-keyboard.spec.js", "tests/specs/hud-layout.spec.js"]);
  assert.match(baseRedRows(rows)[1].reason, /including a train/);
});

test("formatBaseRedBody starts with its own marker (not the daily one) and lists the suspects", () => {
  const body = formatBaseRedBody(baseRedRows([row("tests/specs/menu-keyboard.spec.js", ["a", "b", "c"], 3)]), { runsExamined: 12, hours: 3, now: new Date("2026-10-16T09:00:00Z") });
  assert.ok(body.startsWith(BASE_RED_MARKER));
  assert.notEqual(BASE_RED_MARKER, ISSUE_MARKER);
  assert.match(body, /menu-keyboard\.spec\.js \| 3 \| 3 \|/);
  assert.match(body, /last 3 h, read 2026-10-16T09:00Z \(12 failed/);
});

test("syncBaseRedIssue opens on the first suspect, refreshes while it lasts, closes when the window is clean, and is a no-op with nothing open", async () => {
  const calls = [];
  const hook = (issues) => ({
    fetch: async (url, init) => {
      calls.push([init.method, url, init.body ? JSON.parse(init.body) : null]);
      if (init.method === "GET") return { status: 200, arrayBuffer: async () => Buffer.from(JSON.stringify(issues)) };
      return { status: 200, arrayBuffer: async () => Buffer.from(JSON.stringify({ number: 88 })) };
    },
    delay: async () => {},
  });
  const suspects = [{ spec: "s", test: "t" }];
  try {
    setFlakeTallyTestHooks(hook([]));
    assert.deepEqual(await syncBaseRedIssue(suspects, "B", { token: "t" }), { number: 88, created: true });
    assert.match(calls[0][1], /labels=base-red/);
    assert.deepEqual(calls[1][2], { title: BASE_RED_TITLE, body: "B", labels: ["base-red"] });
    calls.length = 0;
    setFlakeTallyTestHooks(hook([{ number: 12, body: BASE_RED_MARKER + "\nold" }, { number: 13, body: "unrelated" }]));
    assert.deepEqual(await syncBaseRedIssue(suspects, "B2", { token: "t" }), { number: 12, updated: true });
    assert.equal(calls[1][0], "PATCH");
    calls.length = 0;
    assert.deepEqual(await syncBaseRedIssue([], "clean", { token: "t" }), { number: 12, closed: true });
    assert.deepEqual(calls[1][2], { state: "closed", state_reason: "completed", body: "clean" });
    calls.length = 0;
    setFlakeTallyTestHooks(hook([]));
    assert.deepEqual(await syncBaseRedIssue([], "clean", { token: "t" }), { none: true });
    assert.equal(calls.length, 1, "nothing open and nothing to report: only the listing call");
  } finally { setFlakeTallyTestHooks(); }
});

test("baseRedIssueAction: a clean window closes only when every run was read in full", () => {
  assert.equal(baseRedIssueAction({ suspects: 0, hasOpen: true }), "close");
  assert.equal(baseRedIssueAction({ suspects: 0, hasOpen: true, incomplete: true }), "keep",
    "an API error or unreadable run means the window is not known clean");
  assert.equal(baseRedIssueAction({ suspects: 0, hasOpen: false, incomplete: true }), "none");
  assert.equal(baseRedIssueAction({ suspects: 2, hasOpen: true, incomplete: true }), "update", "a suspect is still news");
  assert.equal(baseRedIssueAction({ suspects: 1, hasOpen: false, incomplete: true }), "create");
});

test("syncBaseRedIssue keeps the open issue untouched when a run's read produced a note", async () => {
  const calls = [];
  setFlakeTallyTestHooks({
    fetch: async (url, init) => {
      calls.push([init.method, url]);
      return { status: 200, arrayBuffer: async () => Buffer.from(JSON.stringify([{ number: 12, body: BASE_RED_MARKER + "\nold" }])) };
    },
    delay: async () => {},
  });
  try {
    assert.deepEqual(await syncBaseRedIssue([], "clean", { token: "t", incomplete: true }), { number: 12, kept: true });
    assert.deepEqual(calls.map((c) => c[0]), ["GET"], "no PATCH: the issue is neither closed nor rewritten");
  } finally { setFlakeTallyTestHooks(); }
});

test("baseRedWindowHours: since 1 h before the last successful base-red run, 3-24 h; 24 h when none", () => {
  const now = new Date("2026-10-16T12:00:00Z");
  assert.deepEqual(baseRedWindowHours({ lastSuccessAt: "2026-10-16T10:00:00Z", now }), { hours: 3, source: "last-success" },
    "an on-time 2 h slot reads 3 h, as before");
  assert.deepEqual(baseRedWindowHours({ lastSuccessAt: "2026-10-16T04:00:00Z", now }), { hours: 9, source: "last-success" },
    "three dropped slots widen the next read");
  assert.deepEqual(baseRedWindowHours({ lastSuccessAt: "2026-10-16T11:30:00Z", now }), { hours: 3, source: "last-success" }, "at least 3 h");
  assert.deepEqual(baseRedWindowHours({ lastSuccessAt: "2026-10-10T00:00:00Z", now }), { hours: 24, source: "last-success" }, "capped at 24 h");
  assert.deepEqual(baseRedWindowHours({ lastSuccessAt: null, now }), { hours: 24, source: "fallback" });
  assert.deepEqual(baseRedWindowHours({ lastSuccessAt: "not a date", now }), { hours: 24, source: "fallback" });
});

test("pickLastBaseRedRun takes the newest successful base-red run, never a daily one or the current run", () => {
  const runs = [
    { id: 9, conclusion: "success", display_title: "Flake tally (base-red)", created_at: "c9" },
    { id: 8, conclusion: "success", display_title: "Flake tally (daily)", created_at: "c8" },
    { id: 7, conclusion: "failure", display_title: "Flake tally (base-red)", created_at: "c7" },
    { id: 6, conclusion: "success", display_title: "Flake tally (base-red)", created_at: "c6" },
  ];
  assert.equal(pickLastBaseRedRun(runs).id, 9);
  assert.equal(pickLastBaseRedRun(runs, { currentRunId: 9 }).id, 6);
  assert.equal(pickLastBaseRedRun(runs.slice(1, 3)), null);
  assert.equal(pickLastBaseRedRun([{ id: 1, conclusion: "success", display_title: "Flake tally" }]), null,
    "a run from before the run-name carried the mode is not matched (the 24 h fallback reads it)");
});

const receiptJob = (conclusion) => ({ name: "tally", steps: [{ name: "Tally the failed runs", conclusion: "success" }, { name: BASE_RED_RECEIPT_STEP, conclusion }] });

test("lastSuccessfulBaseRedRun lists this workflow's successful runs and reports an API error", async () => {
  const calls = [];
  setFlakeTallyTestHooks({
    fetch: async (url) => {
      calls.push(url);
      const body = /attempts\/1\/jobs/.test(url) ? { jobs: [receiptJob("success")] } : { workflow_runs: [
        { id: 5, run_attempt: 1, conclusion: "success", display_title: "Flake tally (base-red)", created_at: "2026-10-16T10:17:00Z" }] };
      return { status: 200, arrayBuffer: async () => Buffer.from(JSON.stringify(body)) };
    },
    delay: async () => {},
  });
  try {
    const r = await lastSuccessfulBaseRedRun({ token: "t", currentRunId: null });
    assert.equal(r.run.id, 5);
    assert.match(calls[0], /actions\/workflows\/flake-tally\.yml\/runs\?status=success&per_page=50$/);
    assert.equal(new URL(calls[1]).pathname.split("/actions/")[1], "runs/5/attempts/1/jobs", "the exact attempt's jobs carry the receipt");
    setFlakeTallyTestHooks({ fetch: async () => ({ status: 404, arrayBuffer: async () => Buffer.from("nope") }), delay: async () => {} });
    assert.match((await lastSuccessfulBaseRedRun({ token: "t", currentRunId: null })).error, /HTTP 404/);
  } finally { setFlakeTallyTestHooks(); }
});

test("runFlakeTally --base-red: a run whose jobs call fails is a printed note, and the open issue stays open", async () => {
  const { runFlakeTally } = await import("../../tools/ci/flake-tally.mjs");
  const workDir = mkTmpDir("flake-tally-");
  const calls = [];
  const json = (o, status = 200) => ({ status, arrayBuffer: async () => Buffer.from(JSON.stringify(o)) });
  setFlakeTallyTestHooks({
    fetch: async (url, init) => {
      calls.push([init.method, url]);
      if (/workflows\/flake-tally\.yml\/runs/.test(url)) return json({ workflow_runs: [] });
      if (/actions\/runs\?status=failure/.test(url)) return json({ workflow_runs: [{ id: 41, path: ".github/workflows/ci.yml", conclusion: "failure", head_branch: "cursor/a", created_at: "x" }] });
      if (/actions\/runs\/41\/jobs/.test(url)) return json({ message: "boom" }, 403);
      if (/issues\?state=open/.test(url)) return json([{ number: 12, body: BASE_RED_MARKER + "\nold" }]);
      throw new Error(`unexpected ${init.method} ${url}`);
    },
    delay: async () => {},
  });
  const savedSummary = process.env.GITHUB_STEP_SUMMARY;
  delete process.env.GITHUB_STEP_SUMMARY;
  try {
    const r = await runFlakeTally(["--base-red", "--since-last-success", "--issue", "--work-dir", workDir], { token: "t" });
    assert.equal(r.code, 0);
    assert.deepEqual(r.issue, { number: 12, kept: true });
    assert.ok(!calls.some(([m]) => m === "PATCH"), "the issue is not closed");
    assert.match(r.text, /kept open \(1 run\(s\) not read in full\)/);
    assert.match(r.text, /notes \(1 run\(s\) not read in full\):\n- 41: jobs: HTTP 403/, "notes print without --json");
    assert.match(r.text, /none in the last 24 h/, "no earlier success: the 24 h fallback window");
  } finally {
    setFlakeTallyTestHooks();
    if (savedSummary !== undefined) process.env.GITHUB_STEP_SUMMARY = savedSummary;
    fs.rmSync(workDir, { recursive: true, force: true });
  }
});

test("flake-tally.yml: a 2-hourly base-red mode beside the daily tally, same least privilege; the base-red label exists", () => {
  const wf = fs.readFileSync(path.join(ROOT, ".github/workflows/flake-tally.yml"), "utf8");
  assert.match(wf, /^\s+- cron: "8 \*\/2 \* \* \*"$/m, "every 2 h");
  assert.match(wf, /MODE: \$\{\{ github\.event\.schedule == '8 \*\/2 \* \* \*' && 'base-red' \|\| inputs\.mode \|\| 'daily' \}\}/);
  // The window runs from the last successful base-red run, not a fixed 3 h
  // (a dropped 2-hourly slot left its runs unread); the run-name carries the
  // mode so that lookup can tell base-red runs from daily ones.
  assert.match(wf, /node tools\/ci\/flake-tally\.mjs --base-red --since-last-success --issue/);
  assert.doesNotMatch(wf, /--base-red --hours/, "no fixed base-red window in the workflow");
  const mode = /MODE: \$\{\{ (.+) \}\}/.exec(wf)?.[1];
  assert.ok(mode);
  assert.ok(wf.includes(`run-name: Flake tally (\${{ ${mode} }})`), "run-name and MODE use the same expression");
  assert.ok(pickLastBaseRedRun([{ id: 1, conclusion: "success", display_title: "Flake tally (base-red)" }]), "the tool matches the run-name");
  assert.match(wf, /^permissions:\n  contents: read\n  actions: read\n  issues: write$/m, "no new permission");
  const labels = JSON.parse(fs.readFileSync(path.join(ROOT, ".github/labels.json"), "utf8"));
  const l = labels.find((x) => x.name === "base-red");
  assert.ok(l && l.description.length <= 100, "labels.json is the label source; GitHub caps a description at 100 chars");
});

test("flake-tally.yml yields the last 150 calls of the shared token in both modes, before the tool runs (#9633, #9715)", async () => {
  const { parse } = await import("yaml");
  const wf = parse(fs.readFileSync(path.join(ROOT, ".github/workflows/flake-tally.yml"), "utf8"));
  const step = wf.jobs.tally.steps.find((st) => /flake-tally\.mjs/.test(st.run || ""));
  assert.ok(step.run.indexOf("gh api rate_limit") >= 0, "the step reads the budget");
  assert.ok(step.run.indexOf("gh api rate_limit") < step.run.indexOf("node tools/ci/flake-tally.mjs"), "the read comes first");
  const dir = mkTmpDir("tally-reserve-");
  try {
    const ran = (left, mode) => {
      fs.writeFileSync(path.join(dir, "gh"), `#!/bin/sh\necho ${left}\n`, { mode: 0o755 });
      fs.writeFileSync(path.join(dir, "node"), "#!/bin/sh\necho TALLIED \"$@\"\n", { mode: 0o755 });
      const r = runWorkflowShell(step.run, { PATH: `${dir}:/usr/bin:/bin`, MODE: mode, DAYS: "2", RUNNER_TEMP: dir });
      assert.equal(r.status, 0, r.stderr);
      assert.match(r.stdout, new RegExp(`github token: core\\.remaining=${left}`));
      return r.stdout.includes("TALLIED");
    };
    for (const mode of ["base-red", "daily"]) {
      assert.equal(ran(149, mode), false, `${mode}: under the 150-call reserve the tally waits`);
      assert.equal(ran(150, mode), true, `${mode}: at the reserve it runs`);
      assert.equal(ran("unknown", mode), true, `${mode}: an unreadable budget fails open`);
    }
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test("flake-tally.yml runs the daily tally with least privilege, and the flaky label exists", () => {
  const wf = fs.readFileSync(path.join(ROOT, ".github/workflows/flake-tally.yml"), "utf8");
  assert.match(wf, /^\s+- cron: "19 6 \* \* \*"$/m, "daily");
  assert.match(wf, /^permissions:\n  contents: read\n  actions: read\n  issues: write$/m, "issues: write for the one issue, nothing else");
  assert.doesNotMatch(wf, /pull-requests: write|contents: write|secrets\./);
  assert.match(wf, /timeout-minutes: 20/);
  assert.match(wf, /persist-credentials: false/);
  assert.match(wf, /node tools\/ci\/flake-tally\.mjs --events all --days "\$DAYS" --propose --issue/);
  const labels = JSON.parse(fs.readFileSync(path.join(ROOT, ".github/labels.json"), "utf8"));
  assert.ok(labels.some((l) => l.name === "flaky"), "labels.json is the label source; the issue needs the label");
});

test("#2233: listRunJobs pages 30 at a time (per_page=100 is a 502 on large runs) and keeps what it read when a later page fails", async () => {
  const calls = [];
  const job = (id) => ({ id, name: `j${id}` });
  const serve = (failPage) => async (url) => {
    calls.push(url);
    const page = Number(/[?&]page=(\d+)/.exec(url)?.[1]);
    if (page === failPage) return { status: 502, arrayBuffer: async () => Buffer.from("bad gateway") };
    const all = Array.from({ length: 70 }, (_, i) => job(i + 1));
    const slice = all.slice((page - 1) * 30, page * 30);
    return { status: 200, arrayBuffer: async () => Buffer.from(JSON.stringify({ total_count: 70, jobs: slice })) };
  };
  try {
    setFlakeTallyTestHooks({ fetch: serve(0), delay: async () => {} });
    const r = await listRunJobs(123, { token: "t" });
    assert.equal(r.jobs.length, 70);
    assert.equal(calls.length, 3, "30 + 30 + 10: the short page ends the listing");
    assert.ok(calls.every((u) => /jobs\?per_page=30&page=\d+$/.test(u)), calls.join("\n"));
    assert.ok(!calls.some((u) => /per_page=100/.test(u)));
    assert.equal(JOBS_PAGE, 30);
    // a page that keeps failing after the first: the jobs already read are returned, not thrown away
    calls.length = 0;
    setFlakeTallyTestHooks({ fetch: serve(2), delay: async () => {} });
    const partial = await listRunJobs(123, { token: "t" });
    assert.equal(partial.jobs.length, 30);
    assert.equal(partial.incomplete, "jobs page 2: HTTP 502 bad gateway", "#9848: the prefix is kept AND marked incomplete");
    assert.equal(partial.error, undefined);
    // the first page failing is an error
    setFlakeTallyTestHooks({ fetch: serve(1), delay: async () => {} });
    assert.match((await listRunJobs(123, { token: "t" })).error, /HTTP 502/);
  } finally { setFlakeTallyTestHooks(); }
});


test("curlFetch rejects pre-aborted requests without creating a child", async () => {
  const { curlFetch } = await import("../../tools/lib/proxy-fetch.mjs");
  const controller = new AbortController();
  const reason = new Error("already cancelled");
  controller.abort(reason);
  let spawned = 0;
  await assert.rejects(curlFetch("https://example.invalid/", { signal: controller.signal }, () => {
    spawned++;
    return { kill() {} };
  }), e => e === reason);
  assert.equal(spawned, 0, "pre-aborted requests must never spawn curl");
});


test("curlFetch retains child error handling during cancellation and removes abort listeners", async () => {
  const { curlFetch } = await import("../../tools/lib/proxy-fetch.mjs");
  const { EventEmitter, getEventListeners } = await import("node:events");
  const { PassThrough } = await import("node:stream");
  const controller = new AbortController();
  let child, killed = false;
  const promise = curlFetch("https://example.invalid/", { signal: controller.signal }, () => {
    child = new EventEmitter(); child.stdout = new PassThrough(); child.stderr = new PassThrough();
    child.stdin = { end() {} }; child.kill = () => { killed = true; };
    return child;
  });
  const reason = new Error("cancelled while running");
  controller.abort(reason);
  await assert.rejects(promise, e => e === reason);
  assert.equal(killed, true);
  assert.doesNotThrow(() => child.emit("error", new Error("spawn failed during abort")));
  assert.equal(getEventListeners(controller.signal, "abort").length, 0);
});

test("node jobs count: tooling-fast FAIL blocks become first-try fails on the unit file (audit4 D1)", async () => {
  const { parseNodeLogFails, NODE_JOB, BROWSER_JOB, quarantineRows } = await import("../../tools/ci/flake-tally.mjs");
  const log = [
    "2026-10-26T16:28:01.0Z [tooling-fast] FAIL  135/225 tests/unit/census-verdict.test.mjs duration=3.1s exit=1 loadavg=6.60",
    "2026-10-26T16:28:01.1Z [tooling-fast]   | not ok 11 - census gate repo cleans up",
    "2026-10-26T16:28:01.2Z [tooling-fast]   | ok 12 - something else",
    "2026-10-26T16:28:02.0Z [tooling-fast] FAIL  5/225 tests/unit/cross-tool-guards.test.mjs duration=84s exit=1",
    "2026-10-26T16:28:02.1Z [tooling-fast]   | not ok 5 - deny beats allow",
    "2026-10-26T16:28:03.0Z [tooling-fast] bail: 135 of 225 file(s) not started",
    "2026-10-26T16:28:03.1Z   | not ok 9 - an unattributed TAP line is ignored",
  ].join("\n");
  assert.deepEqual(parseNodeLogFails(log, 7), [
    { spec: "tests/unit/census-verdict.test.mjs", title: "census gate repo cleans up", kind: "fail", runId: 7, retried: false },
    { spec: "tests/unit/cross-tool-guards.test.mjs", title: "deny beats allow", kind: "fail", runId: 7, retried: false },
  ]);
  // NODE_JOB / BROWSER_JOB are the subject here: every job name is classified exactly once.
  const names = ["Structural guards (tooling B)", "Pure-node unit suites (vm-a1)", "ci / Parts option-resolution census", "Smoke (page boots, __apex responds)", "Selected specs (change-aware gate) (selected-2)"];
  assert.deepEqual([...names.map((n) => NODE_JOB.test(n)), BROWSER_JOB.test(names[4])], [true, true, true, false, false, true]);
  // A unit file's repeat failure is printed, never proposed as a Playwright quarantine row.
  const rows = quarantineRows([{ spec: ["tests", "unit", "x.test.mjs"].join("/"), test: "t", reason: "r", fails: 3, flakyPasses: 0, runsSeen: 3, lastSeenRunId: 1 },
    { spec: ["tests", "specs", "y.spec.js"].join("/"), test: "t", reason: "r", fails: 0, flakyPasses: 2, runsSeen: 2, lastSeenRunId: 2 }], { schemaKeys: ["spec", "title"] });
  assert.deepEqual(rows.map((r) => r.spec), [["tests", "specs", "y.spec.js"].join("/")]);
});

// ── #9848 m1: incomplete reads keep the incident and the checkpoint ───────
const baseRedFixture = ({ jobPages = null, log = null, runPage = null, receiptRuns = [], openIssue = true } = {}) => {
  const calls = [];
  const json = (o, status = 200) => ({ status, arrayBuffer: async () => Buffer.from(typeof o === "string" ? o : JSON.stringify(o)) });
  const jobsAll = Array.from({ length: 31 }, (_, i) => ({ id: 1000 + i, name: i === 30 ? "Smoke (page boots)" : `Lint ${i}`, conclusion: i === 30 ? "failure" : "success" }));
  return { calls, hooks: {
    fetch: async (url, init) => {
      calls.push([init.method, url, init.body ? JSON.parse(init.body) : null]);
      if (/workflows\/flake-tally\.yml\/runs/.test(url)) return json({ workflow_runs: receiptRuns.map((r) => r.run) });
      const att = /actions\/runs\/(\d+)\/attempts\/(\d+)\/jobs/.exec(url);
      if (att) return json({ jobs: receiptRuns.find((r) => String(r.run.id) === att[1] && String(r.run.run_attempt) === att[2])?.jobs || [] });
      if (/actions\/runs\?status=failure/.test(url)) return runPage ? runPage() : json({ workflow_runs: [{ id: 41, path: ".github/workflows/ci.yml", conclusion: "failure", head_branch: "cursor/a", created_at: "x" }] });
      const jp = /actions\/runs\/41\/jobs\?per_page=30&page=(\d+)/.exec(url);
      if (jp) {
        const page = Number(jp[1]);
        if (jobPages) return jobPages(page, json);
        return json({ total_count: 31, jobs: jobsAll.slice((page - 1) * 30, page * 30) });
      }
      if (/actions\/jobs\/1030\/logs/.test(url)) return log ? log(json) : json("no failures here");
      if (/issues\?state=open/.test(url)) return json(openIssue ? [{ number: 12, body: BASE_RED_MARKER + "\nold" }] : []);
      if (init.method === "PATCH") return json({ number: 12 });
      throw new Error(`unexpected ${init.method} ${url}`);
    },
    delay: async () => {},
  } };
};

async function runBaseRed(fixture) {
  const { runFlakeTally } = await import("../../tools/ci/flake-tally.mjs");
  const workDir = mkTmpDir("flake-tally-");
  const out = path.join(workDir, "github-output");
  fs.writeFileSync(out, "");
  const saved = { s: process.env.GITHUB_STEP_SUMMARY, o: process.env.GITHUB_OUTPUT, id: process.env.GITHUB_RUN_ID };
  delete process.env.GITHUB_STEP_SUMMARY;
  delete process.env.GITHUB_RUN_ID;
  process.env.GITHUB_OUTPUT = out;
  setFlakeTallyTestHooks(fixture.hooks);
  try {
    const r = await runFlakeTally(["--base-red", "--since-last-success", "--issue", "--work-dir", workDir], { token: "t" });
    return { r, output: fs.readFileSync(out, "utf8") };
  } finally {
    setFlakeTallyTestHooks();
    for (const [k, v] of [["GITHUB_STEP_SUMMARY", saved.s], ["GITHUB_OUTPUT", saved.o], ["GITHUB_RUN_ID", saved.id]]) {
      if (v === undefined) delete process.env[k]; else process.env[k] = v;
    }
    fs.rmSync(workDir, { recursive: true, force: true });
  }
}

test("#9848: a later job page error retains the jobs read, keeps the open incident and writes no checkpoint receipt", async () => {
  const f = baseRedFixture({ jobPages: (page, json) => page === 1
    ? json({ total_count: 31, jobs: Array.from({ length: 30 }, (_, i) => ({ id: 1000 + i, name: `Lint ${i}`, conclusion: "success" })) })
    : json("bad gateway", 502) });
  const { r, output } = await runBaseRed(f);
  assert.equal(r.code, 0);
  assert.deepEqual(r.issue, { number: 12, kept: true });
  assert.ok(!f.calls.some(([m]) => m === "PATCH"), "no close PATCH on a partial read");
  assert.equal(r.complete, false);
  assert.equal(output, "", "no complete=true: the next window still measures from the last complete receipt");
  assert.deepEqual(r.notes, ["41: jobs page 2: HTTP 502 bad gateway"]);
});

test("#9848: a failed log of the last failed job keeps the incident and writes no receipt", async () => {
  const f = baseRedFixture({ log: (json) => json({ message: "forbidden" }, 403) });
  const { r, output } = await runBaseRed(f);
  assert.deepEqual(r.issue, { number: 12, kept: true });
  assert.ok(!f.calls.some(([m]) => m === "PATCH"));
  assert.equal(output, "");
  assert.deepEqual(r.notes, ['41: log 1030: HTTP 403 {"message":"forbidden"}']);
});

test("#9848: a complete empty scan closes the open incident and writes the checkpoint receipt", async () => {
  const f = baseRedFixture();
  const { r, output } = await runBaseRed(f);
  assert.deepEqual(r.issue, { number: 12, closed: true });
  assert.equal(r.complete, true);
  assert.equal(output, "complete=true\n");
  assert.ok(f.calls.some(([m, u, b]) => m === "PATCH" && /issues\/12$/.test(u) && b.state === "closed"));
  assert.ok(f.calls.some(([, u]) => /actions\/jobs\/1030\/logs/.test(u)), "the failed job on page 2 was read");
});

test("#9848: a quota-deferred or incomplete success does not replace the last complete receipt (exact attempt)", async () => {
  const now = Date.now();
  const iso = (hAgo) => new Date(now - hAgo * 36e5).toISOString();
  const run = (id, attempt, hAgo) => ({ id, run_attempt: attempt, conclusion: "success", display_title: "Flake tally (base-red)", created_at: iso(hAgo) });
  const f = baseRedFixture({ receiptRuns: [
    { run: run(9, 1, 1), jobs: [receiptJob("skipped")] },                   // reserve no-op: the receipt step skipped
    { run: run(8, 2, 3), jobs: [receiptJob("skipped")] },                   // an incomplete read, re-run attempt 2
    { run: run(7, 2, 6), jobs: [receiptJob("success")] },                   // complete in attempt 2
  ] });
  const { r } = await runBaseRed(f);
  const attempts = f.calls.map((c) => new URL(c[1]).pathname.split("/actions/")[1] ?? "").filter((u) => u.endsWith("/jobs") && u.includes("/attempts/"));
  assert.deepEqual(attempts, ["runs/9/attempts/1/jobs", "runs/8/attempts/2/jobs", "runs/7/attempts/2/jobs"],
    "newest first, each receipt read from the run's own attempt, stopping at the first complete one");
  assert.ok(r.hours >= 7 && r.hours < 7.1, `6 h since run 7 + 1 h overlap, not 2 h since the no-op run 9 (got ${r.hours})`);
  // no receipt anywhere (runs from before the receipt step): the fallback window
  const g = baseRedFixture({ receiptRuns: [{ run: run(5, 1, 1), jobs: [{ name: "tally", steps: [{ name: "Tally the failed runs", conclusion: "success" }] }] }] });
  assert.equal((await runBaseRed(g)).r.hours, 24);
  assert.equal(hasBaseRedReceipt([receiptJob("success")]), true);
  assert.equal(hasBaseRedReceipt([receiptJob("skipped")]), false);
});

test("#9848: a window or job-page cap and a malformed successful page are incomplete, never a clean read", async () => {
  const runsPage = (n, page) => ({ status: 200, arrayBuffer: async () => Buffer.from(JSON.stringify({ workflow_runs:
    Array.from({ length: n }, (_, i) => ({ id: page * 1000 + i, path: ".github/workflows/ci.yml", conclusion: "failure" })) })) });
  try {
    setFlakeTallyTestHooks({ fetch: async (url) => runsPage(100, Number(/page=(\d+)/.exec(url)[1])), delay: async () => {} });
    const capped = await listAllRuns({ days: 2, token: "t", maxRuns: 150 });
    assert.equal(capped.runs.length, 150);
    assert.equal(capped.incomplete, "runs: 150-run cap reached");
    assert.equal((await listAllRuns({ days: 2, token: "t", maxPages: 2, maxRuns: 1000 })).incomplete, "runs: 2-page cap reached");
    setFlakeTallyTestHooks({ fetch: async (url) => runsPage(/page=1&/.test(url + "&") ? 100 : 0, 1), delay: async () => {} });
    assert.equal((await listAllRuns({ days: 2, token: "t" })).incomplete, undefined, "an exhausted listing is complete");
    setFlakeTallyTestHooks({ fetch: async () => ({ status: 200, arrayBuffer: async () => Buffer.from("<html>oops</html>") }), delay: async () => {} });
    assert.equal((await listAllRuns({ days: 2, token: "t" })).incomplete, "runs page 1: malformed response");
    assert.equal((await listRunJobs(1, { token: "t" })).error, "malformed response");
    setFlakeTallyTestHooks({ fetch: async () => ({ status: 200, arrayBuffer: async () => Buffer.from(JSON.stringify({ jobs: Array.from({ length: 30 }, (_, i) => ({ id: i })) })) }), delay: async () => {} });
    const jc = await listRunJobs(1, { token: "t" });
    assert.equal(jc.jobs.length, 30 * MAX_JOB_PAGES);
    assert.equal(jc.incomplete, `jobs: ${MAX_JOB_PAGES}-page cap reached before the last job`);
  } finally { setFlakeTallyTestHooks(); }
  const f = baseRedFixture({ runPage: () => ({ status: 200, arrayBuffer: async () => Buffer.from("not json") }) });
  const { r, output } = await runBaseRed(f);
  assert.deepEqual(r.issue, { number: 12, kept: true }, "a malformed run page never closes the incident");
  assert.equal(output, "");
  assert.equal(r.scan, "run list not read in full: runs page 1: malformed response");
});

test("#9848: flake-tally.yml gates the receipt step on the tool's complete output; the reserve no-op writes none", async () => {
  const { parse } = await import("yaml");
  const wf = parse(fs.readFileSync(path.join(ROOT, ".github/workflows/flake-tally.yml"), "utf8"));
  const steps = wf.jobs.tally.steps;
  const tally = steps.find((st) => /flake-tally\.mjs/.test(st.run || ""));
  const receipt = steps.find((st) => st.name === BASE_RED_RECEIPT_STEP);
  assert.equal(tally.id, "tally");
  assert.ok(receipt, "the step name is the one the lookup reads");
  assert.equal(receipt.if, "steps.tally.outputs.complete == 'true'");
  assert.deepEqual(steps.slice(-2), [tally, receipt], "the receipt step runs right after the tally");
  const dir = mkTmpDir("tally-receipt-");
  try {
    fs.writeFileSync(path.join(dir, "gh"), "#!/bin/sh\necho 10\n", { mode: 0o755 });
    fs.writeFileSync(path.join(dir, "out"), "");
    const r = runWorkflowShell(tally.run, { PATH: `${dir}:/usr/bin:/bin`, MODE: "base-red", DAYS: "2", RUNNER_TEMP: dir, GITHUB_OUTPUT: path.join(dir, "out") });
    assert.equal(r.status, 0, r.stderr);
    assert.equal(fs.readFileSync(path.join(dir, "out"), "utf8"), "", "a quota-deferred run leaves the receipt step skipped");
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

// ── #9848 m2: first-try thresholds count fail branches only ───────────────
test("#9848: a PR failure plus a deploy retry-pass is not a base-red suspect; a PR failure plus a deploy failure is", () => {
  const ev = (kind, branch, runId) => ({ spec: "tests/specs/menu-keyboard.spec.js", title: "esc", kind, runId, branch });
  const mixed = tallyEvents([ev("fail", "cursor/a", 1), ev("flaky", DEPLOY_BRANCH, 2)]);
  assert.deepEqual([mixed[0].fails, mixed[0].flakyPasses, mixed[0].branches.length, mixed[0].failBranches], [1, 1, 2, ["cursor/a"]],
    "both branches stay attributed for display; only the red one counts as a fail branch");
  assert.deepEqual(baseRedRows(mixed), []);
  const hard = baseRedRows(tallyEvents([ev("fail", "cursor/a", 1), ev("fail", DEPLOY_BRANCH, 2)]));
  assert.equal(hard.length, 1);
  assert.equal(hard[0].reason, `failed first-try on 2 branches including a train (${[DEPLOY_BRANCH, "cursor/a"].sort().join(", ")})`);
});

test("#9848: one fail plus two retry-only branches is no three-fail-branch proposal; two retry-passes still meet their own threshold", () => {
  const ev = (kind, branch, runId) => ({ spec: "tests/specs/hud-layout.spec.js", title: "u", kind, runId, branch });
  const rows = tallyEvents([ev("fail", "p", 1), ev("flaky", "q", 2), ev("flaky", "r", 3)]);
  assert.equal(rows[0].branches.length, 3);
  assert.deepEqual(proposeRows(rows, { flakyRuns: 3 }), [], "three branches, but only one stayed red");
  const p = proposeRows(rows);
  assert.equal(p.length, 1);
  assert.equal(p[0].reason, "passed only on retry in 2 run(s)", "the retry rule proposes it on its own evidence");
  assert.equal(formatBaseRedBody(baseRedRows([{ ...rows[0], failBranches: ["p", "q", "r"] }]), { now: new Date(0) }).split("\n").find((l) => l.startsWith("| u |")),
    "| u | tests/specs/hud-layout.spec.js | 1 | 3 | 3 |", "the base-red table counts fail branches");
});

// #10727 L7 (tools/lib/proxy-fetch.mjs): a request body used to be dropped, so every flake-tally issue PATCH/POST
// went out empty in a cloud container; an early curl exit's EPIPE was unhandled; a post-listener abort check was dead.
const { EventEmitter: PfEmitter } = await import("node:events");
const { PassThrough: PfPass, Writable: PfWritable } = await import("node:stream");
const { curlRequest: pfRequest, curlFetch: pfFetch, bodyText: pfBodyText } = await import("../../tools/lib/proxy-fetch.mjs");

/** The `data-raw` value curl reads back: its config unescapes \\ \" \n \r \t inside quotes. */
function pfConfigBody(config) {
  const m = /^data-raw = "((?:[^"\\]|\\.)*)"$/m.exec(config);
  if (!m) return null;
  return m[1].replace(/\\(.)/g, (_, c) => ({ n: "\n", r: "\r", t: "\t" })[c] ?? c);
}

/** A fake curl child: answers `status` once stdin ends, or exits `exitCode` before reading stdin. */
function pfFakeSpawn({ status = 200, reply = "{}", exitCode = null } = {}) {
  const seen = { args: null, stdin: null };
  const spawnImpl = (_cmd, args) => {
    seen.args = args;
    const c = new PfEmitter();
    c.stdout = new PfPass(); c.stderr = new PfPass(); c.kill = () => {};
    if (exitCode != null) {
      // curl died first: the stdin write fails with EPIPE, then the child closes.
      c.stdin = new PfWritable({ write(_chunk, _enc, cb) { cb(Object.assign(new Error("write EPIPE"), { code: "EPIPE" })); } });
      setImmediate(() => { c.stderr.end("curl: (2) option error"); c.stdout.end(); setImmediate(() => c.emit("close", exitCode)); });
      return c;
    }
    c.stdin = { on() {}, end: (s) => { seen.stdin = s; setImmediate(() => {
      c.stdout.end(Buffer.from(reply)); c.stderr.end(`\n__APEX_HTTP_CODE__${status}`); setImmediate(() => c.emit("close", 0));
    }); } };
    return c;
  };
  return { spawnImpl, seen };
}

test("L7: curlRequest carries a string body in the stdin config, byte for byte, never in argv", () => {
  const payload = '@not-a-file {"t":"a \\"q\\" b\\\\c","n":"x\ny\r\tz ✓"}';
  const { args, config } = pfRequest("https://api.github.com/x", { method: "POST", headers: { Authorization: "Bearer S" }, body: payload });
  assert.equal(pfConfigBody(config), payload, "every byte survives the config's escaping (a leading @ is data: data-raw)");
  assert.equal(args.some((a) => a.includes("not-a-file")), false, "the payload never reaches argv");
  const types = (cfg) => cfg.split("\n").filter((l) => /^header = "content-type:/i.test(l)).map((l) => l.slice(24, -1));
  assert.deepEqual(types(config), ["text/plain;charset=UTF-8"], "labelled as fetch labels a string payload");
  const own = pfRequest("https://x/", { method: "PATCH", headers: { "content-type": "application/json" }, body: "{}" }).config;
  assert.deepEqual(types(own), ["application/json"], "a caller's Content-Type wins");
  const bytesInit = { method: "POST", body: Buffer.from("bytes ✓") };
  assert.equal(pfConfigBody(pfRequest("https://x/", bytesInit).config), "bytes ✓");
  assert.equal(pfConfigBody(pfRequest("https://x/", {}).config), null, "no payload, no data line: a GET stays a GET");
});

test("L7: a body curl cannot carry throws (never a silent empty request)", () => {
  assert.throws(() => pfBodyText(new URLSearchParams("a=1")), TypeError);
  assert.throws(() => pfBodyText({ a: 1 }), TypeError);
  assert.throws(() => pfBodyText(Uint8Array.from([0xff, 0xfe])), /UTF-8/);
  assert.throws(() => pfBodyText("a\0b"), /NUL/);
});

test("L7: curlFetch POSTs the body to curl, and rejects (spawning nothing) on a body it cannot send", async () => {
  const { spawnImpl, seen } = pfFakeSpawn({ status: 201, reply: '{"number":7}' });
  const res = await pfFetch("https://api.github.com/repos/o/r/issues", { method: "POST", headers: { Authorization: "Bearer T" }, body: '{"title":"x"}' }, spawnImpl);
  assert.equal(res.status, 201);
  assert.deepEqual(await res.json(), { number: 7 });
  assert.equal(pfConfigBody(seen.stdin), '{"title":"x"}', "the payload reached curl's stdin");
  assert.deepEqual(seen.args.slice(4, 6), ["-X", "POST"]);
  let spawned = 0;
  const formInit = { method: "POST", body: new URLSearchParams("a=1") };
  await assert.rejects(pfFetch("https://x/", formInit, () => { spawned++; }), TypeError);
  assert.equal(spawned, 0);
});

test("L7: curl exiting before it reads stdin rejects with curl's error, never an unhandled EPIPE", async () => {
  const unhandled = [];
  const onErr = (e) => unhandled.push(e);
  process.on("uncaughtException", onErr);
  try {
    const { spawnImpl } = pfFakeSpawn({ exitCode: 2 });
    const bigPost = { method: "POST", body: "x".repeat(1 << 16) };
    await assert.rejects(pfFetch("https://x/", bigPost, spawnImpl), /curl: .*option error/);
    await new Promise((r) => setImmediate(r));
    assert.deepEqual(unhandled, []);
  } finally { process.off("uncaughtException", onErr); }
});
