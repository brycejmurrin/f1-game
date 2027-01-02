// brief.mjs spec --planner (#10219): a hunt staging issue (open, `tracking` + `source:hunt`) becomes a read-only
// planner TASK spec (m1); `brief.mjs role planner` resolves (m2); the planner template and skill `steward`
// references/labels.md carry the test-readers OWNED rule (m3). No network: the issue, the open-batch pages and the
// live sessions are stand-ins.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { main, specProblems, renderBrief, lintBrief, splitLaunch, OVERRIDE_UNCOUNTED } from "../../tools/ci/brief.mjs";
import { main as ghPost } from "../../tools/ci/gh-post.mjs";
import { loadRoles } from "../../tools/ci/lib/roles.mjs";
import { mkTmpDir } from "../helpers/tmp-dir.mjs";
import { plannerSpecFromIssue, plannerTask, plannerSlug, intakeCap, TEST_READERS_RULE, PLANNER_CAP, INTAKE_PAUSE_AT, DUP_SEARCH_RULE, REVERIFY_RULE, OPEN_BATCH_SEARCH, specFromIssue, barePathsIn, impliedTests } from "../../tools/ci/lib/brief-from-issue.mjs";

const NOW = Date.parse("2026-12-10T10:40:00Z");
const TIP = { state: "green", sha: "29570990aaaa" };
const STAGING = (over = {}) => ({
  number: 10137, title: "Hunt staging: garage, career, data", state: "open",
  labels: [{ name: "tracking" }, { name: "source:hunt" }, { name: "area:garage" }, { name: "area:ui" }],
  body: "- [ ] `js/garage/arrival.js:868` slowWindow twice per frame — not filed yet", ...over,
});
const batches = (n) => Array.from({ length: n }, (_, i) => ({ number: 20000 + i }));
const deps = (issue, { open = 12, out } = {}) => ({
  log: (l) => out.push(l),
  api: (p) => {
    if (p === `issues/${issue.number}`) return { json: issue };
    const m = /^issues\?labels=batch&state=open&per_page=100&page=(\d+)$/.exec(p);
    if (m) return { json: Number(m[1]) === 1 ? [...batches(Math.min(open, 100)), { number: 1, pull_request: {} }].slice(0, 100) : batches(Math.max(0, open - 100)) };
    return { error: `unexpected ${p}` };
  },
  readDoneTip: () => ({ status: "completed", conclusion: "success", head_sha: TIP.sha, id: 1 }),
  readTip: () => null, readHold: () => null, listOpen: () => ({ json: [] }), now: () => NOW,
});

test("m1: spec --planner over a staging issue prints the planner TASK spec", () => {
  const out = [];
  assert.equal(main(["spec", "--planner", "--issue", "10137", "--no-dup"], deps(STAGING(), { out })), 0, out.join("\n"));
  const spec = JSON.parse(out.filter((l) => !l.startsWith("note:")).join("\n"));
  assert.deepEqual(
    { kind: spec.kind, slug: spec.slug, role: spec.role, readOnly: spec.readOnly, owned: spec.owned, env: spec.env, intakeCap: spec.intakeCap, tip: spec.tip },
    { kind: "TASK", slug: "plan-garage-10137", role: "planner", readOnly: true, owned: [], env: "planner", intakeCap: PLANNER_CAP, tip: TIP },
  );
  assert.equal(spec.task, plannerTask({ number: 10137, title: "Hunt staging: garage, career, data", cap: PLANNER_CAP, openBatches: 12 }));
  assert.equal(spec.state, "labels tracking,source:hunt,area:garage,area:ui; 12 open batch issue(s); intake cap 5");
  // render + lint of the result is clean
  assert.deepEqual(specProblems(spec, undefined, { now: NOW }), []);
  const brief = renderBrief(spec);
  assert.deepEqual(lintBrief(splitLaunch(brief).brief, { now: NOW }), []);
  const line = (head) => brief.split("\n").find((l) => l.startsWith(head));
  assert.deepEqual([line("ROLE:"), line("OWNED:"), line("TASK plan-")?.split(" ").slice(0, 2).join(" ")], ["ROLE: planner", "OWNED: none", "TASK plan-garage-10137"]);
  assert.equal(line("  env:"), `  env: planner ("${loadRoles().worker.name}") · permission_mode auto · tags ["apex:task-plan-garage-10137", "apex:cap-5"]`);
});

test("m1: a non-tracking issue, a closed one and a pull request are refused with the reason", () => {
  const out = [];
  assert.equal(main(["spec", "--planner", "--issue", "10137", "--no-dup"], deps(STAGING({ labels: [{ name: "batch" }, { name: "source:hunt" }] }), { out })), 1);
  assert.equal(out.at(-1), "= brief spec-refused — #10137 is not a hunt staging issue: it lacks `tracking` (a planner reads an open `tracking` + `source:hunt` issue; a batch launches with `spec --issue`)");
  assert.equal(plannerSpecFromIssue(STAGING({ state: "closed" }), { openBatches: 1 }).error, "#10137 is closed: a planner reads an open staging issue");
  assert.equal(plannerSpecFromIssue(STAGING({ pull_request: {} }), { openBatches: 1 }).error, "#10137 is a pull request, not a hunt staging issue");
  assert.equal(plannerSpecFromIssue(STAGING(), { openBatches: null }).code, 3, "an unread batch count cannot be judged");
  assert.equal(main(["spec", "--planner", "--batch-member", "m1", "--issue", "10137"], deps(STAGING(), { out: [] })), 2);
});

test("m1: a live planner session on the same staging issue refuses the spec (dup --task)", () => {
  const dir = mkTmpDir("brief-planner-");
  const file = path.join(dir, "sessions.json");
  fs.writeFileSync(file, JSON.stringify([{ id: "session_live1", title: "TASK plan-garage-10137: plan #10137", tags: ["apex:task-plan-garage-10137"], status_bucket: "working" }]));
  const out = [];
  try {
    assert.equal(main(["spec", "--planner", "--issue", "10137", "--sessions", file], deps(STAGING(), { out })), 1, out.join("\n"));
    assert.equal(out.at(-1), "= brief duplicate — TASK plan-garage-10137: 1 already on it; do not launch");
    const ok = [];
    fs.writeFileSync(file, "[]");
    assert.equal(main(["spec", "--planner", "--issue", "10137", "--sessions", file], deps(STAGING(), { out: ok })), 0, ok.join("\n"));
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test("m1: the intake cap reads the live open-batch count: 0 at 30+ (D-059) unless Bryce's admitOverride, else the room under the pause, at most 5", () => {
  assert.equal(intakeCap(INTAKE_PAUSE_AT - 1), 1, "#11896 T3: one slot left is a cap of 1, not 5");
  assert.equal(intakeCap(12), PLANNER_CAP);
  assert.equal(intakeCap(INTAKE_PAUSE_AT), 0);
  assert.equal(intakeCap(58, { words: "plan them", at: "2026-12-10 10:00Z" }), PLANNER_CAP);
  assert.equal(intakeCap(58, { words: "", at: "x" }), 0);
  const out = [];
  assert.equal(main(["spec", "--planner", "--issue", "10137", "--no-dup"], deps(STAGING(), { open: 130, out })), 0, out.join("\n"));
  const spec = JSON.parse(out.filter((l) => !l.startsWith("note:")).join("\n"));
  assert.equal(spec.intakeCap, 0);
  assert.equal(spec.state, "labels tracking,source:hunt,area:garage,area:ui; 130 open batch issue(s); intake cap 0", "pull requests are not counted; page 2 is read");
  assert.equal(spec.task, plannerTask({ number: 10137, title: "Hunt staging: garage, career, data", cap: 0, openBatches: 130 }));
  assert.equal(spec.task.split(" 3. ")[1].slice(0, 42), "Intake cap 0: file no new `batch` issue(s)");
  assert.equal(out.filter((l) => l.startsWith("note: intake cap 0: 130 open `batch` issues")).length, 1);
  const o1 = [];
  assert.equal(main(["spec", "--planner", "--issue", "10137", "--no-dup", "--admit-override", "plan them", "--admit-override-at", "2026-12-10 10:00Z"], deps(STAGING(), { open: 58, out: o1 })), 2, "#13312 D-#13312: an override with no count is refused");
  assert.equal(o1.at(-1), OVERRIDE_UNCOUNTED);
  const o2 = [];
  assert.equal(main(["spec", "--planner", "--issue", "10137", "--no-dup", "--admit-override", "plan them, up to 9 batches", "--admit-override-at", "2026-12-10 10:00Z"], deps(STAGING(), { open: 58, out: o2 })), 0, o2.join("\n"));
  const s2 = JSON.parse(o2.filter((l) => !l.startsWith("note:")).join("\n"));
  assert.deepEqual([s2.intakeCap, s2.admitOverride], [PLANNER_CAP, { words: "plan them, up to 9 batches", at: "2026-12-10 10:00Z" }], "a count over the planner cap keeps the cap");
  const o3 = [];
  assert.equal(main(["spec", "--planner", "--issue", "10137", "--no-dup", "--wave", "2", "--admit-override", "plan them, up to 4 batches", "--admit-override-at", "2026-12-10 10:00Z"], deps(STAGING(), { open: 58, out: o3 })), 0, o3.join("\n"));
  const s3 = JSON.parse(o3.filter((l) => !l.startsWith("note:")).join("\n"));
  assert.equal(s3.intakeCap, 2, "the intake cap honours the count, split across the wave");
  assert.equal(s3.task, plannerTask({ number: 10137, title: "Hunt staging: garage, career, data", cap: 2, openBatches: 58, wave: 2, override: true }));
  assert.equal(s3.state.endsWith("intake cap 2 (Bryce's override: up to 4 batches) (wave of 2)"), true, s3.state);
  assert.equal(main(["spec", "--planner", "--issue", "10137", "--admit-override", "plan them"], deps(STAGING(), { out: [] })), 2, "words without a time");
});

test("m1: the slug comes from the first area:* label; spec --issue on a staging issue points at --planner", () => {
  assert.equal(plannerSlug(10137, ["tracking", "area:ci", "area:ui"]), "plan-ci-10137");
  assert.equal(plannerSlug(10137, ["tracking"]), "plan-10137");
  const out = [];
  assert.equal(main(["spec", "--issue", "10137"], deps(STAGING(), { out })), 1);
  assert.deepEqual(out.slice(-2, -1), ["note: #10137 is a hunt staging issue: brief.mjs spec --planner --issue 10137"]);
});

test("m2: brief.mjs role planner resolves to the worker environment, inherited model", () => {
  const out = [];
  assert.equal(main(["role", "planner"], { log: (l) => out.push(l) }), 0, out.join("\n"));
  assert.equal(out.at(-1).split(" — account ")[0], `= brief role planner — environment "${loadRoles().worker.name}", permission_mode auto, model inherited`);
  const w = [];
  main(["role", "worker"], { log: (l) => w.push(l) });
  assert.equal(out[0], w[0], "the planner runs in the worker environment");
});

test("m3: the planner template carries the test-readers OWNED rule as its step 4", () => {
  const step4 = plannerTask({ number: 1 }).split(" 4. OWNED rule: ")[1].split(". 5. ")[0];
  assert.equal(step4, TEST_READERS_RULE);
  assert.equal(TEST_READERS_RULE.split(", and ")[0], "a batch's `Files (OWNED):` line includes every `tests/` file that reads a name the batch changes or removes (`grep -rlw <name> tests/`)");
});

// #10484 spec rows: an unbackticked OWNED line (#10463) and a Done-when unit test OWNED never named (#10170/#10176).
// P joins stand-in paths so docs-integrity does not read them as stale references.
const P = (...s) => s.join("/");
test("#10484: spec reads an unbackticked two-path OWNED line whole (#10463)", () => {
  const body = "Files (OWNED): js/race/last-out.js, tests/unit/last-out.test.mjs\n"
    + "Done when: a JUMP IN case in `tests/unit/last-out.test.mjs` shows `on()` is false; the watched case and/or prose stay out.";
  const r = specFromIssue({ number: 10463, title: "LAST OUT", state: "open", body }, { tip: TIP });
  assert.deepEqual(r.spec.owned, ["js/race/last-out.js", "tests/unit/last-out.test.mjs"]);
  assert.deepEqual(barePathsIn(`see and/or js/ and \`${P("tools", "x.mjs")}\`, ${P("docs", "A.md")}.`), [P("tools", "x.mjs"), "js/", P("docs", "A.md")]);
});

test("#10484: a Done-when unit with no tests/ path in OWNED adds tests/unit/<stem>.test.mjs and says so (#10170)", () => {
  const body = "Files (OWNED): `js/garage/arrival.js`.\n\n**Done when:** a VM unit with GarageCrewChoreo absent: read→save keeps the stored crew id.";
  const r = specFromIssue({ number: 10170, title: "garage arrival", state: "open", body }, { tip: TIP });
  assert.deepEqual(r.spec.owned, ["js/garage/arrival.js", P("tests/unit", "arrival.test.mjs")]);
  assert.equal(r.notes.filter((n) => n.startsWith("OWNED-TEST-IMPLIED: ") && n.includes(P("tests/unit", "arrival.test.mjs"))).length, 1);
  assert.deepEqual(impliedTests(["a VM unit"], [P("js", "a.js"), P("tests/unit", "a.test.mjs")]), [], "an owned test wins");
  assert.deepEqual(impliedTests(["the menu opens"], [P("js", "a.js")]), [], "no unit asked");
});

// ── #11896 (retro #11889 T3, T4, S2+P1): the wave-shared intake cap, the changed-since-sha re-verify rule, the dup
// line in planner and hunter task text, and gh-post --edit-body. Exact values, no string pins. ──
const step = (task, k) => task.split(` ${k}. `)[1].split(` ${k + 1}. `)[0];
test("#11896 m1: a wave of 4 at 28 open gives each spec a cap, and the four sum to at most 2", () => {
  const caps = [], states = [];
  for (let i = 0; i < 4; i++) {
    const out = [];
    assert.equal(main(["spec", "--planner", "--wave", "4", "--issue", "10137", "--no-dup"], deps(STAGING(), { open: 28, out })), 0, out.join("\n"));
    const spec = JSON.parse(out.filter((l) => !l.startsWith("note:")).join("\n"));
    caps.push(spec.intakeCap);
    states.push(spec.state.split("; ").at(-1));
  }
  assert.equal(caps.reduce((a, b) => a + b, 0) <= 2, true, `caps ${caps}`);
  assert.deepEqual(states, Array(4).fill("intake cap 0 (wave of 4)"));
  for (const [open, k] of [[28, 1], [28, 2], [20, 3], [0, 8], [25, 2]]) assert.equal(k * intakeCap(open, null, k) <= INTAKE_PAUSE_AT - open, true, `${open} open, wave ${k}`);
  assert.deepEqual([intakeCap(28, null, 2), intakeCap(20, null, 2), intakeCap(28, { words: "plan them", at: "2026-12-14 06:00Z" }, 4)], [1, PLANNER_CAP, PLANNER_CAP]);
  assert.equal(step(plannerTask({ number: 1, cap: 1, openBatches: 28, wave: 2 }), 3).split(", ranked ")[0],
    `File at most 1 new \`batch\` issue(s) (28 open now, your share of a wave of 2 planners; D-059 pauses intake at ${INTAKE_PAUSE_AT}); before EACH filing re-read the open count (\`${OPEN_BATCH_SEARCH}\`) and stop filing at ${INTAKE_PAUSE_AT}: other planners file too`);
  assert.equal(step(plannerTask({ number: 1, cap: PLANNER_CAP, openBatches: 58, override: true }), 3).split(", ranked ")[0],
    `File at most ${PLANNER_CAP} new \`batch\` issue(s) (58 open now; D-059 pauses intake at ${INTAKE_PAUSE_AT})`, "Bryce's override lifts the pause: no re-read stop");
  assert.equal(OPEN_BATCH_SEARCH, "gh api -X GET search/issues -f q='repo:brycejmurrin/f1-game is:issue is:open label:batch' --jq .total_count");
  for (const bad of [["--wave", "0"], ["--wave", "x"]]) assert.equal(main(["spec", "--planner", ...bad, "--issue", "10137", "--no-dup"], deps(STAGING(), { out: [] })), 2, bad.join(" "));
  assert.equal(main(["spec", "--wave", "2", "--issue", "10137"], deps(STAGING(), { out: [] })), 2, "--wave goes with --planner");
});

test("#11896 m2: the planner task text re-verifies only rows whose file changed since the hunter's base sha", () => {
  assert.equal(plannerTask({ number: 1 }).split(" 2. ")[0].split("batches. ")[1], `1. ${REVERIFY_RULE}`);
  assert.equal(REVERIFY_RULE.split(": ")[0], "Re-verify only the unticked rows whose file changed since the hunter's base sha (the staging issue's head or tip sha)");
  assert.equal(REVERIFY_RULE.split("`")[1], "git diff --name-only <base sha>..origin/claude/f1-game-project-26h3ng");
});

test("#11896 m3: the planner TASK text and the hunter brief carry the dup line; free search keeps is:issue", () => {
  assert.deepEqual(DUP_SEARCH_RULE.split("`").filter((_, i) => i % 2), [
    "node tools/ci/brief.mjs dup --issue <n>",
    "gh api -X GET search/issues -f q='repo:brycejmurrin/f1-game is:issue is:open \"<file>\"'",
    "is:issue", "is:pr",
  ]);
  assert.equal(step(plannerTask({ number: 1 }), 2), `Owner check: ${DUP_SEARCH_RULE}.`);
  const hunter = { kind: "TASK", slug: "hunt-x", role: "hunter", readOnly: true, owned: [], task: "hunt js/race", scope: "read-only", stopAt: "start+150k", tip: TIP, env: "worker" };
  const lines = splitLaunch(renderBrief(hunter)).brief.split("\n");
  assert.deepEqual(lines.filter((l) => l.startsWith("TASK: ")), [`TASK: hunt js/race Owner check: ${DUP_SEARCH_RULE}.`]);
  assert.equal(splitLaunch(renderBrief({ ...hunter, role: "auditor" })).brief.split(DUP_SEARCH_RULE).length, 1, "only a hunter");
  const planner = splitLaunch(renderBrief({ ...hunter, slug: "plan-x-1", role: "planner", task: plannerTask({ number: 1 }) })).brief;
  assert.equal(planner.split(DUP_SEARCH_RULE).length, 2, "the planner's TASK text carries it once");
});

test("#11896 m3: gh-post --edit-body --dry-run prints one PATCH to /issues/<n>; a live run makes exactly that call", () => {
  const calls = [], out = [];
  const api = (p, o = {}) => { calls.push([o.method || "GET", p]); return { json: { html_url: `u/${p}` } }; };
  const run = (argv) => ghPost(argv, { api, readFile: () => "Staging body\n", log: (l) => out.push(l), root: "/repo" });
  assert.equal(run(["--edit-body", "--issue", "11889", "--body-file", "/abs/body.md", "--dry-run"]), 0, out.join("\n"));
  assert.deepEqual(calls, []);
  assert.deepEqual(out.map((l) => l.split(" body (")[0]).filter((l) => l.startsWith("gh-post")), ["gh-post --dry-run: would PATCH /issues/11889"]);
  assert.equal(run(["--edit-body", "--issue", "11889", "--body-file", "/abs/body.md"]), 0);
  assert.deepEqual([calls, out.at(-1)], [[["PATCH", "issues/11889"]], "u/issues/11889"]);
  assert.equal(run(["--edit-body", "--pr", "5", "--body-file", "/abs/body.md"]), 1, "a PR body goes through gh-body.mjs");
  assert.equal(run(["--edit-body", "--issue", "5"]), 1, "--body-file is required");
});
