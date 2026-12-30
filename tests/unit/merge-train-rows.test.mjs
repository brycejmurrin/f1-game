// merge-train throughput rows from the CI and process review (PR #8353, rows 3-6).
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { carVerdict, carRowsOnly, carRefusalsOf, trainDisposition, trainRow, carCiRefusal, outdatedGate, CAR_CI, CAR_GATE_ROWS, FOLD_GUARDS, foldGuardsFor, foldGuards, ownTestsFor, OWN_TESTS_MAX, bothChecks, SHRINK_REGISTRY, bisectAccept, PARALLEL, WAITING } from "../../tools/ci/merge-train.mjs";
import { DEPLOY, REPO } from "../../tools/ci/github-api.mjs";
import { evaluate, rowLines } from "../../tools/ci/merge-gate.mjs";

const sha = (c) => c.repeat(40);
const noWrite = () => {}; // foldGuards writes the fold diff beside the worktree; these fakes have none
const pull = (h, o = {}) => ({ state: "open", head: { sha: h }, base: { ref: DEPLOY, repo: { full_name: REPO } }, labels: [{ name: "land" }], ...o });
const okRows = () => Object.fromEntries(["open", "hold", "plan", "ci", "config", "raise", "memory"].map((k) => [k, { ok: true, evidence: "" }]));

test("row 6: carRowsOnly reads a refusal of the car rows alone", () => {
  assert.deepEqual([...CAR_GATE_ROWS], ["config", "raise", "memory"]);
  const line = (rows) => `= merge-gate refused — ${rows} pr=#9 sha=${sha("a")} tip=${sha("b")}`;
  assert.equal(carRowsOnly(line("open=ok hold=ok plan=ok ci=ok base=ok config=FAIL raise=FAIL memory=FAIL gen=ok ratchets=ok retest=ok")), true);
  assert.equal(carRowsOnly(line("open=ok config=FAIL raise=ok gen=ok")), true);
  assert.equal(carRowsOnly(line("config=FAIL raise=FAIL memory=FAIL ratchets=FAIL")), false, "a fold red is the train's");
  assert.equal(carRowsOnly(line("config=FAIL retest=WAIT")), false);
  assert.equal(carRowsOnly(line("config=ok raise=FAIL memory=FAIL")), false, "raise alone is not the car read");
  assert.equal(carRowsOnly("= merge-gate waiting — config=FAIL"), false);
  assert.equal(carRowsOnly(""), false);
});

test("row 6: one car's own refusal closes the train stale (no bisect); no named car keeps it red", () => {
  const m = { base: sha("a"), cars: [{ pr: 5, head: sha("b") }, { pr: 7, head: sha("c") }] };
  const cars = new Map([[5, pull(sha("b"))], [7, pull(sha("c"))]]);
  const why = "= merge-gate refused — open=ok config=FAIL raise=FAIL memory=FAIL gen=ok ratchets=ok retest=ok pr=#90";
  const d = trainDisposition({ manifest: m, cars, ciConclusion: "success", gate: "failure", gateWhy: why, carRefusals: [{ pr: 7, why: "plan: open item" }] });
  assert.equal(d.close, true);
  assert.equal(d.outcome, "stale");
  assert.deepEqual(d.carRefused, [{ pr: 7, why: "plan: open item" }]);
  assert.equal(d.why, "only the car rows refused: #7 (plan: open item); no bisect, the rest ride the next fold onto the tip and that car waits until its own rows pass");
  assert.equal(trainDisposition({ manifest: m, cars, ciConclusion: "success", gate: "failure", gateWhy: why, carRefusals: [] }).outcome, "red", "a purity refusal no car repeats stays red");
  const fold = "= merge-gate refused — config=FAIL raise=FAIL memory=FAIL ratchets=FAIL";
  assert.equal(trainDisposition({ manifest: m, cars, ciConclusion: "success", gate: "failure", gateWhy: fold, carRefusals: [{ pr: 7, why: "x" }] }).outcome, "red", "a fold row also refused: the train's red");
});

test("row 6: carRefusalsOf names only cars whose own rows refuse at the train's head", () => {
  const m = { base: sha("a"), cars: [{ pr: 5, head: sha("b") }, { pr: 7, head: sha("c") }, { pr: 8, head: sha("d") }, { pr: 9, head: sha("e") }] };
  const cars = new Map([[5, pull(sha("b"))], [7, pull(sha("c"))], [8, pull(sha("f"))], [9, pull(sha("e"))]]);
  const asked = [];
  const gateOf = (pr, head) => {
    asked.push(pr);
    if (pr === 9) return { error: "HTTP 502" };
    const rows = okRows();
    if (pr === 7) rows.plan = { ok: false, evidence: "open item: watch train #8313" };
    return { head, rows };
  };
  assert.deepEqual(carRefusalsOf({ manifest: m, cars, gateOf }), [{ pr: 7, why: "plan: open item: watch train #8313" }]);
  assert.deepEqual(asked, [5, 7, 9], "a moved car (#8) is not read; an unreadable verdict (#9) names no car");
});

// #15090 (train #15087, 2026-12-25): the gate line one car's unfinished CI read printed on a clean 8-car train.
const NO_RUN = "no CI check-run from ci.yml on the head yet";
const GATE_LINE = `gate config: FAIL car rows: #14950 ci: ${NO_RUN}`;
const CARS = { base: sha("a"), cars: [{ pr: 5, head: sha("b") }, { pr: 14950, head: sha("c") }] };
const carPulls = () => new Map([[5, pull(sha("b"))], [14950, pull(sha("c"))]]);
/** trainRow over CARS, each car's own rows changed by `edit(rows, pr)`. */
const carsRow = (edit = () => {}, o = {}) => trainRow({ manifest: CARS, head: sha("f"), headRef: "train/x", tip: sha("a"), verify: () => ({ ok: true, why: "pure" }),
  carPull: (n) => ({ json: carPulls().get(n) }), carGate: (n, h) => { const rows = okRows(); edit(rows, n); return { head: h, rows }; }, ...o });
/** The train's gate (trusted rows) with those car rows: the verdict and its posted, 140-character summary line. */
const trainVerdict = (t, ci = "completed") => {
  const run = { id: 9, name: "CI", app: { slug: "github-actions" }, status: ci, conclusion: ci === "completed" ? "success" : null, html_url: "" };
  const v = evaluate({ pr: 90, trusted: true, trainCheck: () => t, credit: () => ({ none: "x" }), tipCheck: () => ({ ok: true, evidence: "" }), request: (p) => {
    if (p === "pulls/90") return { json: { ...pull(sha("f")), draft: false, head: { sha: sha("f"), ref: "train/x", repo: { full_name: REPO } }, body: "## Plan\n\n- [x] a\n", user: { login: "x" } } };
    if (p.includes("/check-runs")) return { json: { total_count: 1, check_runs: [run] } };
    if (p.includes("/runs")) return { json: { workflow_runs: [] } };
    return p.startsWith("branches/") ? { json: { commit: { sha: sha("a") } } } : { json: [] };
  } });
  assert.equal(v.error, undefined, v.error);
  return { v, line: rowLines(v).at(-1).slice(0, 140), rows: rowLines(v) };
};
const CAR_KEYS = ["config", "raise", "memory"];

test("#15090: a car whose only failing row is a pending CI read makes the train's car rows WAIT, never pass or FAIL", () => {
  const t = carsRow((rows, n) => { if (n === 14950) rows.ci = { ok: false, pending: true, evidence: NO_RUN }; });
  assert.equal(t.ok, false, "waiting is not passing");
  const { v, rows } = trainVerdict(t);
  assert.deepEqual(CAR_KEYS.map((k) => [v.rows[k].ok, v.rows[k].pending]), CAR_KEYS.map(() => [false, true]));
  assert.equal(rows.find((l) => l.startsWith("= gate config: ")), `= ${GATE_LINE.replace("FAIL", "WAIT")}`);
  assert.equal(v.ok, false);
  // Any other refusal beside the pending read keeps the FAIL: on that car, on another car, or a moved car.
  const pend = { ok: false, pending: true, evidence: NO_RUN };
  for (const edit of [
    (rows, n) => { if (n === 14950) { rows.ci = pend; rows.plan = { ok: false, evidence: "open item" }; } },
    (rows, n) => { if (n === 14950) rows.ci = pend; else rows.hold = { ok: false, evidence: "hold" }; },
    (rows, n) => { if (n === 14950) rows.plan = { ok: false, pending: true, evidence: "unread" }; },
  ]) assert.deepEqual([carsRow(edit).pending, carsRow(edit).carCi], [undefined, undefined]);
  assert.equal(carsRow((rows) => { rows.ci = pend; }, { carPull: (n) => ({ json: n === 5 ? pull(sha("9")) : carPulls().get(n) }) }).pending, undefined);
});

test("#15090: a posted refusal of a car's ci row alone, passing now, is re-gated or closed stale, never red", () => {
  const red = { ok: false, evidence: "CI failed on the head" };
  const t = carsRow((rows, n) => { if (n === 14950) rows.ci = red; });
  const { v, line } = trainVerdict(t);
  assert.deepEqual(CAR_KEYS.map((k) => [v.rows[k].ok, v.rows[k].pending]), CAR_KEYS.map(() => [false, undefined]), "a finished red car CI still FAILs the train");
  const posted = `= merge-gate refused — open=ok hold=ok plan=ok ci=ok base=WAIT config=FAIL raise=FAIL memory=FAIL gen=ok ratchets=ok retest=WAIT ${CAR_CI}`;
  assert.ok(posted.length <= 140, "the word survives land.yml's 140-character status description");
  assert.equal(carCiRefusal(line), true, line);
  const at = (o) => trainDisposition({ manifest: CARS, cars: carPulls(), ciConclusion: "success", gate: "failure", gateWhy: line, carRefusals: [], ...o });
  const closed = at({});
  assert.deepEqual([closed.close, closed.outcome], [true, "stale"], "posted after the train's CI: the sweep reads it as current");
  assert.equal(at({ ciConclusion: "" }).close, false, "the train's CI still runs: its end re-gates the head");
  assert.equal(at({ ciConclusion: "failure" }).outcome, "red", "the train's own red CI stays red");
  assert.equal(at({ carRefusals: [{ pr: 14950, why: "ci: red" }] }).outcome, "stale", "a car that still refuses is named, as before");
  // Posted before the train's CI finished: outdated, so the sweep's re-gate comes first.
  assert.equal(outdatedGate({ why: line, gateAt: 1, ciAt: 2 }), true);
  assert.equal(outdatedGate({ why: line, gateAt: 2, ciAt: 1 }), false);
  assert.equal(at({ pending: { armed: false, gate: "failure", gateAt: 1, now: 2 } }).close, false);
  // A fold row that refused as well is the train's own red.
  assert.equal(at({ gateWhy: posted.replace("gen=ok", "gen=FAIL") }).outcome, "red");
});

test("#15090: a purity refusal carries no car-ci word and still closes red", () => {
  const t = carsRow((rows, n) => { if (n === 14950) rows.ci = { ok: false, pending: true, evidence: NO_RUN }; }, { verify: () => ({ ok: false, why: "extra file" }) });
  assert.deepEqual(t, { ok: false, evidence: "train is not a pure merge of its cars: extra file" });
  const { line } = trainVerdict(t);
  assert.deepEqual(line.split(" ").filter((w) => w.endsWith("=FAIL") || w === CAR_CI), CAR_KEYS.map((k) => `${k}=FAIL`));
  const d = (o) => trainDisposition({ manifest: CARS, cars: carPulls(), ciConclusion: "success", gate: "failure", gateWhy: line, carRefusals: [], ...o });
  assert.equal(d().outcome, "red");
  assert.equal(d({ ciConclusion: "" }).outcome, "red");
  assert.equal(outdatedGate({ why: line, gateAt: 1, ciAt: 2 }), false);
});

test("row 5: the fold guards are scoped by the paths a car adds; unknown paths run them all", () => {
  for (const g of FOLD_GUARDS) assert.ok(fs.existsSync(g.test), g.test);
  const names = (c) => foldGuardsFor(c).map((g) => g.test.split("/").pop());
  assert.deepEqual(names(null), FOLD_GUARDS.map((g) => g.test.split("/").pop()));
  assert.deepEqual(names(["js/core/log.js"]), ["transition-direct-calls.test.mjs", "dom-ownership.test.mjs", "frozen-globals.test.mjs", "storage-key-prefix.test.mjs"]);
  assert.deepEqual(names(["tests/unit/merge-train.test.mjs", ".claude/skills/steward/SKILL.md"]), ["wait-polling.test.mjs", "skill-progressive.test.mjs", "test-helper-ratchets.test.mjs", "tmpdir-ratchet.test.mjs", "root-const-count.test.mjs", "agent-config.test.mjs"]);
  // train #10778: #10762's diff (a tool and its unit test) reaches the whole-tree tests/unit count guards
  assert.deepEqual(names(["tests/unit/evaluate-scope-lint.test.mjs", "tools/check/evaluate-scope-lint.mjs"]), ["wait-polling.test.mjs", "test-helper-ratchets.test.mjs", "tmpdir-ratchet.test.mjs", "root-const-count.test.mjs"]);
  // #9340 row F: each red train's lone red car touched its guard's scope (#9182's learn-drill-refs.json included)
  assert.deepEqual(names(["tests/data/learn-drill-refs.json"]), ["wait-polling.test.mjs", "test-helper-ratchets.test.mjs"]);
  assert.deepEqual(names(["css/hud.css"]), ["dom-ownership.test.mjs"]);
  assert.deepEqual(names(["index.html"]), ["dom-ownership.test.mjs"]);
  assert.deepEqual(names(["tools/manifest.cjs"]), ["wait-polling.test.mjs", "frozen-globals.test.mjs"]);
  assert.deepEqual(names(["docs/VERIFICATION.md"]), []);
  assert.deepEqual(names([".claude/agents/worker.md"]), ["skill-progressive.test.mjs", "agent-config.test.mjs"], "skill-progressive also walks .claude/agents");
  // #13182 R1: the shared byte caps two cars overflow together (AGENTS.md / Codex chain, RAW_CEILING)
  assert.deepEqual(names(["AGENTS.md"]), ["agent-config.test.mjs"]);
  assert.deepEqual(names(["js/track/CLAUDE.md"]), ["transition-direct-calls.test.mjs", "dom-ownership.test.mjs", "frozen-globals.test.mjs", "agent-config.test.mjs", "storage-key-prefix.test.mjs"], "a nested AGENTS.md is a symlink to its CLAUDE.md");
  assert.deepEqual(names(["tests/data/agent-config-budgets.json"]), ["wait-polling.test.mjs", "agent-config.test.mjs"]);
  assert.deepEqual(names([["js", "x.js"].join("/")]), ["transition-direct-calls.test.mjs", "dom-ownership.test.mjs", "frozen-globals.test.mjs", "storage-key-prefix.test.mjs"]);
  // every must-shrink baseline the fold re-derives is also screened (its test is a never-grow count)
  const reg = JSON.parse(fs.readFileSync(SHRINK_REGISTRY, "utf8")).baselines.map((b) => b.test);
  for (const t of reg) assert.ok(FOLD_GUARDS.some((g) => g.test === t), `${t} is a FOLD_GUARDS row`);
});

test("row 5: foldGuards runs ratchets.mjs --base HEAD and the scoped guards, scrubbed of a parent test context", () => {
  const calls = [];
  const run = (exe, argv, o) => { calls.push({ argv, env: o.env, cwd: o.cwd }); return argv.includes("--base") ? { status: 1, stdout: "eagerCodeBytes: raised past its absorb\nratchets: 1 raise refused\n" } : { status: 0, stdout: "" }; };
  const v = foldGuards({ write: noWrite, cwd: "/wt", changed: ["js/core/log.js"], env: { NODE_TEST_CONTEXT: "child", APEX_RATCHET_ABSOLUTE: "1", KEEP: "y" }, run });
  assert.deepEqual(calls.map((c) => c.argv), [["tools/check/ratchets.mjs", "--base", "HEAD"], ["diff", "--cached", "-U0", "--no-color", "HEAD", "--", "tests", "js", "css", "index.html", "sw.js", "tools"], ["tools/check/tolerance-diff.mjs", "--diff-file", "/wt.tolerance.diff"], ["--test", "tests/unit/transition-direct-calls.test.mjs"], ["--test", "tests/unit/dom-ownership.test.mjs"], ["--test", "tests/unit/frozen-globals.test.mjs"], ["--test", "tests/unit/storage-key-prefix.test.mjs"]]);
  for (const c of calls.filter((x) => x.argv[0] !== "diff")) { assert.equal(c.cwd, "/wt"); assert.deepEqual(c.env, { KEEP: "y" }); }
  assert.deepEqual(v, { ok: false, evidence: "red on the fold: ratchets.mjs --base: eagerCodeBytes: raised past its absorb | ratchets: 1 raise refused" });
  assert.deepEqual(foldGuards({ write: noWrite, cwd: "/wt", changed: [], run: () => ({ status: 0 }) }), { ok: true, evidence: "ratchets.mjs --base hold on the fold" }, "no tolerance-diff for a car outside its paths");
  // #15746: a car that only touches tools/ can delete a tolerance's subject, so it is diffed too
  const tool = [];
  foldGuards({ write: noWrite, cwd: "/wt", changed: ["tools/manifest.cjs"], run: (exe, argv) => { tool.push(argv[0]); return { status: 0, stdout: "" }; } });
  assert.ok(tool.includes("tools/check/tolerance-diff.mjs"), "tools/ is in tolerance-diff's scope");
});

test("train #10776: the fold also runs the car's own changed unit tests; a new test red on the fold is the car's", () => {
  assert.deepEqual(ownTestsFor(null), []);
  const fake = (...p) => p.join("/"); // paths that need not exist (docs-integrity reads literal paths)
  assert.deepEqual(ownTestsFor([fake("js", "x.js"), "tests/unit/tracks-preview-cache.test.mjs", fake("tests/unit/fixtures", "x.test.mjs"), fake("tests/specs", "a.spec.mjs"), "tests/unit/tmpdir-ratchet.test.mjs"]),
    ["tests/unit/tracks-preview-cache.test.mjs"], "unit test files only, top level, a FOLD_GUARDS row once");
  const many = Array.from({ length: OWN_TESTS_MAX + 3 }, (_, i) => `tests/unit/t${i}.test.mjs`);
  assert.deepEqual(ownTestsFor(many), many.slice(0, OWN_TESTS_MAX));
  // #10751 replayed: its own modified test red on the fold, green on the tip -> the car is refused
  let atTip = false;
  const run = (exe, argv) => (exe === "git" ? { status: 0, stdout: "tip1\n" }
    : { status: !atTip && argv.at(-1).includes("tracks-preview-cache") ? 1 : 0, stdout: "not ok 6 - preview cache\n" });
  const tip = () => ({ reds: new Map(), reset: () => { atTip = true; } });
  const changed = [fake("js", "x.js"), "tests/unit/tracks-preview-cache.test.mjs", fake("tests/unit", "gone.test.mjs")];
  const exists = (p) => !p.endsWith("gone.test.mjs");
  const v = foldGuards({ write: noWrite, cwd: "/wt", changed, run, tip: tip(), exists });
  assert.deepEqual(v, { ok: false, evidence: "red on the fold: own tracks-preview-cache: not ok 6 - preview cache" });
  // a test file the car adds (absent on the tip) is never excused as the tip's red, even when the tip run fails
  atTip = false;
  const run2 = (exe, argv) => (exe === "git" ? { status: 0, stdout: "tip1\n" } : { status: argv.at(-1).includes("brand-new") ? 1 : 0, stdout: "" });
  let onTip = false;
  const t2 = { reds: new Map(), reset: () => { onTip = true; } };
  const v2 = foldGuards({ write: noWrite, cwd: "/wt", changed: [fake("tests/unit", "brand-new.test.mjs")], run: run2, tip: t2, exists: () => !onTip });
  assert.deepEqual(v2, { ok: false, evidence: "red on the fold: own brand-new: exit 1" }, "no 'red on the tip too' note");
});

test("#9340 row F: a car red alone on a count guard is refused; a guard red on the tip too refuses no car (pre-check, once per tip)", () => {
  const isGuard = (argv, t) => argv[0] === "--test" && argv[1].includes(t);
  let atTip = false;
  const resets = [];
  const runs = [];
  const run = (exe, argv, o) => {
    if (exe === "git") return { status: 0, stdout: "tip1\n" };
    runs.push(`${atTip ? "tip" : "fold"}:${argv.at(-1).split("/").pop()}`);
    if (isGuard(argv, "dom-ownership")) return { status: 1, stdout: "not ok 1 - grown: #hud ← js/core/log.js\n" };
    if (isGuard(argv, "frozen-globals")) return { status: 1, stdout: "not ok 1 - frozen global grew\n" };
    return { status: 0, stdout: "" };
  };
  const tip = { reds: new Map(), reset: (c) => { resets.push(c); atTip = true; } };
  // tip green on dom-ownership, red on frozen-globals: the car is refused for dom-ownership alone
  tip.reds.set("tip1:tests/unit/dom-ownership.test.mjs", false);
  const v = foldGuards({ write: noWrite, cwd: "/wt", changed: ["js/core/log.js"], run, tip });
  assert.equal(v.ok, false);
  assert.match(v.evidence, /^red on the fold: dom-ownership: not ok 1 - grown/);
  assert.match(v.evidence, /red on the tip too, not the car's: frozen-globals\)$/);
  assert.doesNotMatch(v.evidence, /fold: .*frozen-globals: not ok/);
  assert.deepEqual(resets, ["/wt"], "the worktree goes back to the tip once, after every fold run");
  assert.deepEqual(runs.filter((r) => r.startsWith("tip:")), ["tip:frozen-globals.test.mjs"], "only the red guard re-runs on the tip");
  // the next car on the same tip reuses the memo: frozen-globals red alone refuses nothing, no tip re-run
  atTip = false; runs.length = 0;
  const run2 = (exe, argv, o) => (exe === "git" ? { status: 0, stdout: "tip1\n" } : (runs.push(argv.at(-1)), { status: isGuard(argv, "frozen-globals") ? 1 : 0, stdout: "" }));
  const v2 = foldGuards({ write: noWrite, cwd: "/wt", changed: ["tools/manifest.cjs"], run: run2, tip });
  assert.equal(v2.ok, true);
  assert.match(v2.evidence, /hold on the fold \(red on the tip too, not the car's: frozen-globals\)$/);
  assert.equal(runs.filter((r) => r.includes("frozen-globals")).length, 1);
  // without the pre-check (no tip) a guard red is the car's
  assert.equal(foldGuards({ write: noWrite, cwd: "/wt", changed: ["tests/data/learn-drill-refs.json"], run: (e, a) => ({ status: isGuard(a, "test-helper-ratchets") ? 1 : 0, stdout: "not ok 1 - drill refs\n" }) }).ok, false);
});

test("row 5: bothChecks needs both; the first refusal is the verdict", () => {
  const seen = [];
  const a = (ok) => (o) => { seen.push(o.k); return { ok, evidence: ok ? "a ok" : "a red" }; };
  assert.deepEqual(bothChecks(a(true), () => ({ ok: true, evidence: "b ok" }))({ k: 1 }), { ok: true, evidence: "b ok" });
  assert.deepEqual(bothChecks(a(false), () => assert.fail("not run"))({ k: 2 }), { ok: false, evidence: "a red" });
  assert.deepEqual(bothChecks(a(true), () => ({ ok: false, evidence: "b red" }))({ k: 3 }), { ok: false, evidence: "b red" });
  assert.deepEqual(seen, [1, 2, 3]);
});

test("row 4: split bisect — the bisect train takes only suspects, the train stacked on it only the others", () => {
  const sus = new Set([1, 2, 3, 4]);
  const prs = [1, 5, 2, 6, 3, 7, 4];
  const run = (acc) => prs.map((pr) => [pr, acc({ car: { pr } })]);
  const bis = run(bisectAccept({ suspects: sus, cap: 2, mode: "suspects" }));
  assert.deepEqual(bis.filter(([, a]) => a.ok).map(([p]) => p), [1, 2], "two of the four suspects, nothing else");
  assert.equal(bis.find(([p]) => p === 5)[1].why, `${PARALLEL}: the train stacked on this one once it runs, else the next train (it did not ride the red train; the bisect train carries only its suspects)`);
  assert.equal(bis.find(([p]) => p === 3)[1].why.startsWith(`${WAITING}: `), true);
  const oth = run(bisectAccept({ suspects: sus, cap: 2, mode: "others", under: 8400 }));
  assert.deepEqual(oth.filter(([, a]) => a.ok).map(([p]) => p), [5, 6, 7], "every other car, at full size");
  assert.equal(oth.find(([p]) => p === 1)[1].why, `${WAITING}: the next train (it rode the red train; train #8400 under this one carries the bisect half)`);
  const mixed = run(bisectAccept({ suspects: sus, cap: 2 }));
  assert.deepEqual(mixed.filter(([, a]) => a.ok).map(([p]) => p), [1, 5, 2, 6, 7], "the default is the old mixed train");
  assert.equal(bisectAccept({ suspects: new Set(), cap: 2, mode: "suspects" }), null, "no bisect: no wrapper");
});

// D-061 hotfix: the train builder's default car gate reads every car AS a train car (forTrainCar), so a car whose CI
// deferred its browser legs to the train boards instead of being refused as "lands as a train car, not alone".
test("D-061: every merge-gate evaluate call in merge-train passes forTrainCar: true", () => {
  const src = fs.readFileSync(new URL("../../tools/ci/merge-train.mjs", import.meta.url), "utf8");
  const calls = src.match(/evaluate\(\{ pr, sha, request[^}]*\}\)/g) || [];
  assert.ok(calls.length >= 3, `found ${calls.length} evaluate calls`);
  for (const c of calls) assert.match(c, /forTrainCar: true/, `car gate without forTrainCar: ${c}`);
});

test("D-061: a deferred car is a candidate only when its gate read it as a train car", () => {
  const head = sha("a");
  const alone = { head, rows: { ...okRows(), ci: { ok: false, pending: true, deferred: true, evidence: "ci run 1 deferred its selected browser legs to the merge train (D-061)" } } };
  assert.equal(carVerdict(alone, head).ok, false, "the alone read refuses the car");
  assert.deepEqual(carVerdict({ head, rows: okRows() }, head), { ok: true, why: "" }, "the train-car read boards it");
});

// #12055 fix 4 (train #12012, 2026-12-14): car #11974 pushed while the train was red and waiting on its base run.
test("fix 4: a moved car drops only that car — a red train keeps its red, a gate-only or running train closes stale", () => {
  const m = { base: sha("a"), cars: [{ pr: 5, head: sha("b") }, { pr: 7, head: sha("c") }] };
  const moved = new Map([[5, pull(sha("d"))], [7, pull(sha("c"))]]);
  const early = trainDisposition({ manifest: m, cars: moved, ciConclusion: "", ciRun: { id: 9, status: "in_progress" }, early: { name: "leg", conclusion: "failure", why: "x" }, gate: "" });
  assert.equal(early.outcome, "red", "a fail-fast red stands");
  assert.deepEqual(early.moved, [5]);
  const cancelled = trainDisposition({ manifest: m, cars: moved, ciConclusion: "cancelled", ciRun: { id: 9, status: "completed", conclusion: "cancelled", attempt: 1 }, cancellation: { jobs: [{ name: "leg", conclusion: "failure" }] }, gate: "" });
  assert.equal(cancelled.outcome, "red", "a cancelled run with a failed job is red");
  assert.equal(trainDisposition({ manifest: m, cars: moved, ciConclusion: "success", gate: "failure" }).outcome, "stale", "a gate-only red re-reads the moved car: stale");
  const lost = new Map([[5, pull(sha("b"), { labels: [] })], [7, pull(sha("c"))]]);
  assert.equal(trainDisposition({ manifest: m, cars: lost, ciConclusion: "failure", gate: "" }).outcome, "red", "lost land after a red: the red stands");
  assert.equal(trainDisposition({ manifest: m, cars: new Map([[7, pull(sha("c"))]]), ciConclusion: "failure", gate: "" }).outcome, "stale", "an unknown car pull never reads as red");
  assert.equal(trainDisposition({ manifest: m, cars: new Map([[5, pull(sha("b"))], [7, pull(sha("c"))]]), ciConclusion: "failure", gate: "" }).moved, undefined, "no car moved: no moved list");
});

test("#13182 R1 O1b COMBINE replayed: two cars each under the AGENTS.md cap alone overflow it on the cumulative fold; the second is refused", () => {
  // Each car grows AGENTS.md: alone each fits agentsMdBytes, folded together the file is over it. agent-config runs on
  // every cumulative fold whose car touches AGENTS.md, so the overflowing car is dropped before the train boards.
  let size = 9300; const CAP = 9400, GROW = 80;
  let atTip = false;
  const run = (exe, argv) => {
    if (exe === "git") return { status: 0, stdout: "tip1\n" };
    if (argv[0] === "--test" && argv[1].endsWith("agent-config.test.mjs")) {
      const n = atTip ? 9300 : size;
      return n <= CAP ? { status: 0, stdout: "" } : { status: 1, stdout: `not ok 1 - AGENTS.md is ${n} B (cap ${CAP})\n` };
    }
    return { status: 0, stdout: "" };
  };
  const tip = { reds: new Map(), reset: () => { atTip = true; } };
  const fold = () => { atTip = false; return foldGuards({ write: noWrite, cwd: "/wt", changed: ["AGENTS.md"], run, tip }); };
  size += GROW; // car A on the tip: 9380 B
  assert.deepEqual(fold(), { ok: true, evidence: "ratchets.mjs --base, agent-config hold on the fold" }, "car A alone fits");
  size += GROW; // car B folded onto A: 9460 B, though B alone on the tip is 9380 B
  const v = fold();
  assert.equal(v.ok, false);
  assert.match(v.evidence, /^red on the fold: agent-config: not ok 1 - AGENTS\.md is 9460 B \(cap 9400\)/);
});
