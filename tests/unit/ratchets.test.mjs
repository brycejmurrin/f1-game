// pin-ignore: js/ css/ index.html (#14051: game paths here are fixture strings, not loads)
// ratchets.test.mjs — the size ratchets in tests/data/ratchets.json, checked
// in-process by tools/check/ratchets.mjs. LOWER a ceiling when you extract
// (`node tools/check/ratchets.mjs --update`); raising one is a deliberate edit of
// the JSON with a reason in the commit. History: docs/notes/CEILING-HISTORY.md.
// Run: node --test tests/unit/ratchets.test.mjs   (npm run test:tooling-fast)
import "../helpers/git-fixture-env.mjs"; // FIRST: scrubs the GIT_DIR & co. a git hook exports (#1807)
import { initRepo, commitAll } from "../helpers/git-fixture-env.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import cp from "node:child_process";
import path from "node:path";
import { mkTmpDir } from "../helpers/tmp-dir.mjs";
import { ROOT } from "../helpers/root.mjs";
import { cleanEnv } from "../helpers/clean-env.mjs";
import { load, measure, relativize, verdict, looseAdvisory, METRICS, TREE_METRICS, SLACK_MIN, looseLine, diffRatchets, compareToBase, loadAt, applyFragments, EXCLUDED_FILES, scopeToBranch, mergeFragment, historyEntry, pacificDate, EXACT_CURE, HISTORY_REL, pinDeltaText, pinIndexOnly, overLine, defaultSlackRule, cureCommand, explain, readFragments, RAISE_CURE, autoRaiseBlockReason, measureKey } from "../../tools/check/ratchets.mjs";

// ONE TREE WALK PER METRIC PER PROCESS (pass-3 T1 / audit4 E1, 2026-10-26). This
// file called measure() three times in full, the TREE_METRICS loop once more, and
// a doctored-ceiling measure() per test: ~6 walks of every tree metric, which made
// it the critical path of the commit hook (68 s CI, 98 s local). No test here
// edits the tree between measurements — the doctored inputs change CEILINGS, never
// the counted files — so each tree metric and each async per-file metric is
// computed once and shared. measure() reads TREE_METRICS[name] at call time, so
// it, verdict() and autoRaise() all see the memo; the module itself is unchanged.
const memo = new Map();
const once = (key, fn) => { if (!memo.has(key)) memo.set(key, fn()); return memo.get(key); };
for (const [name, fn] of Object.entries(TREE_METRICS)) TREE_METRICS[name] = () => once(`tree:${name}`, fn);
for (const name of ["blanketOnlyRoutes", "gMembers"]) {
  const fn = METRICS[name];
  if (fn) METRICS[name] = (rel, text) => once(`file:${name}:${rel}`, () => fn(rel, text));
}

// The pre-commit hook's absorb: `ratchets.mjs --auto-raise` bare = 20 lines (main(); .githooks/pre-commit). Read from
// the source so the floor and the hook cannot drift apart; exporting it from ratchets.mjs is #11895's PROTECTED half.
const HOOK_ABSORB = Number(/auto\.includes\("="\) \? raiseArg\(auto\) : (\d+)/.exec(
  fs.readFileSync(path.join(ROOT, "tools/check/ratchets.mjs"), "utf8"))?.[1]);
/** #11895 m2: the floor's split of the over rows. A per-file line raise the commit hook would absorb is NOT red here:
 *  autoRaiseBlockReason, the hook's own budget function, decides both (5 of 10 first floors went red on "+5 lines").
 *  Tree rows stay red: their absorb needs ownGrowth, which only the hook's autoRaise measures. PURE. */
function floorOver(over, absorb = HOOK_ABSORB) {
  const absorbed = over.filter((r) => !r.tree && autoRaiseBlockReason(r, absorb) === null);
  return { absorbed, red: over.filter((r) => !absorbed.includes(r)) };
}

test("the floor reads the hook's absorb from ratchets.mjs (#11895 m2)", () => {
  assert.ok(Number.isInteger(HOOK_ABSORB) && HOOK_ABSORB > 0, `HOOK_ABSORB unreadable (${HOOK_ABSORB}) — ratchets.mjs main() changed its bare --auto-raise form`);
});

test("#11895 m2: a +5 line raise passes the floor as absorbed-at-commit and still raises at commit; +absorb+1 is red", () => {
  const row = (over) => ({ file: "js/core/log.js", metric: "lines", value: 1000 + over, ceiling: 1000, over, slack: -over, slackMax: 60 });
  const five = row(5);
  assert.deepEqual(floorOver([five]), { absorbed: [five], red: [] });
  assert.equal(autoRaiseBlockReason(five, HOOK_ABSORB), null, "the commit hook still raises it (and stages the fragment)");
  const big = row(HOOK_ABSORB + 1);
  assert.deepEqual(floorOver([big]), { absorbed: [], red: [big] });
  const exact = { ...row(1), slackMax: 0 };
  assert.deepEqual(floorOver([exact]).red, [exact], "a slack-0 entry is never absorbed");
  const tree = { file: "(tree)", metric: "bareCatches", value: 45, ceiling: 44, over: 1, slack: -1, slackMax: 2, tree: true };
  assert.deepEqual(floorOver([tree]).red, [tree], "a tree metric is never absorbed by the floor");
});

test("every ratcheted metric is at or under its ceiling", async (t) => {
  // relativize: a pin counter's overage the base already carries is not this change's (ratchetMode).
  const all = verdict(await relativize(await measure()));
  const { absorbed, red } = floorOver(all.over);
  for (const r of absorbed) t.diagnostic(`absorbed at commit: ${overLine(r)} — the pre-commit hook raises it (within its ${HOOK_ABSORB}-line absorb)`);
  const v = { ...all, over: red };
  // Put the over list in the assertion message (and on the not-ok line via
  // assert.equal) so tooling-fast's TAP filter cannot strip the metric name —
  // deepEqual's `actual: / 0: …` rows were dropped from CI logs until
  // tapFailureDetail kept them (Structural guards, 2026-10-04).
  // Each row names its ONE cure, the same command `--explain` prints (#10550).
  const overs = v.over.map((r) => `${overLine(r)} — run: ${cureCommand(r)}`);
  assert.equal(overs.length, 0,
    overs.length
      ? `a file grew past its ceiling — ${overs.join("; ")} — or extract something (node tools/check/ratchets.mjs --explain names the owning fragment)`
      : "a file grew past its ceiling — extract something, or raise the number in tests/data/ratchets.json deliberately and say why in the commit");
  const missing = v.rows.filter((r) => r.missing).map((r) => r.file);
  assert.equal(missing.length, 0,
    missing.length ? `a ratcheted file is gone — ${missing.join("; ")}` : "a ratcheted file is gone — drop its entry or fix the path");
});

test("--explain names, per red metric, old -> new, the owning fragment and ONE command (#10550)", () => {
  // A fixture ratchets.d tree: this branch's fragment and a sibling's that also moved the same tree metric.
  const dir = mkTmpDir("ratchets-explain-");
  fs.writeFileSync(path.join(dir, "claude--mine-1.json"), JSON.stringify({ tree: { bareCatches: 3 } }));
  fs.writeFileSync(path.join(dir, "claude--sibling-2.json"), JSON.stringify({ tree: { bareCatches: 1 }, files: { "js/agent/apex.js": { lines: 5 } } }));
  const frags = readFragments(dir);
  const over = { file: "(tree)", metric: "bareCatches", value: 47, ceiling: 44, over: 3, slack: -3, slackMax: 2, tree: true };
  const pin = { file: "(tree)", metric: "assertPins", value: 10, ceiling: 10, over: 2, unbooked: 2, absorb: 5, slack: 0, slackMax: 2, tree: true };
  const loose = { file: "js/agent/apex.js", metric: "lines", value: 100, ceiling: 300, over: 0, slack: 200, slackMax: 60 };
  const ok = { file: "js/core/log.js", metric: "lines", value: 10, ceiling: 10, over: 0, slack: 0, slackMax: 60 };
  const own = `owner ${path.posix.join("tests/data/ratchets.d", "claude--mine-1.json")}`;
  assert.deepEqual(explain(verdict([over, pin, loose, ok]), { branch: "claude/mine-1", frags }), [
    `OVER  (tree) bareCatches: ceiling 44 -> measured 47 (+3) · ${own} (also moved by claude--sibling-2.json) · run: ${RAISE_CURE}`,
    `OVER  (tree) assertPins: ceiling 10 -> measured 10 (+2 unbooked) · ${own} · run: node tools/check/ratchets.mjs --auto-raise`,
    `LOOSE js/agent/apex.js lines: ceiling 300 -> measured 100 (-200) · ${own} (also moved by claude--sibling-2.json) · run: node tools/check/ratchets.mjs --update --lower-only`,
  ], "one line per red row (none for the OK row); unbooked pins inside the absorb are the hook's booking");
  // The deploy branch owns ratchets.json itself; an advisory LOOSE row is not red; a green verdict says so.
  assert.equal(explain(verdict([over]), { branch: "claude/f1-game-project-26h3ng" })[0].split(" · ")[1], `owner ${path.posix.join("tests/data", "ratchets.json")}`);
  assert.equal(explain(verdict([loose], { looseAdvisory: true })).join(), "ratchets --explain: nothing over budget");
  // The real-tree test's failure message carries the same command (one cure, two surfaces).
  assert.equal(cureCommand(over), RAISE_CURE);
  assert.equal(cureCommand({ ...pin, unbooked: 9 }), RAISE_CURE, "past the absorb it is a deliberate raise");
});

test("no ceiling is left far above the value it guards (one slack rule)", async (t) => {
  // ADVISORY OFF A PULL REQUEST (R3-CI-HEALTH-1 follow-up): two green PRs that
  // each remove one item from a slack-0 metric merge to a tip below its
  // ceiling, and this turned the deploy tip red on an improvement. On a push /
  // schedule / Pages run the rows are printed as warnings and pass; a PR run
  // and a local run (no GITHUB_EVENT_NAME) still fail. OVER is the test above.
  const advisory = looseAdvisory();
  const v = verdict(await measure(), { looseAdvisory: advisory });
  const loose = v.loose.map(looseLine);
  if (advisory) {
    for (const l of loose) t.diagnostic(`LOOSE (advisory on ${process.env.GITHUB_EVENT_NAME}) ${l} — lower it with node tools/check/ratchets.mjs --update --lower-only`);
    assert.equal(v.ok, v.over.length === 0, "advisory: a LOOSE row never decides the verdict, an OVER row still does");
    return;
  }
  assert.deepEqual(loose, [],
    "a ceiling drifted above its file and stopped ratcheting — node tools/check/ratchets.mjs --update");
});

test("a LOOSE line names the rule the entry is held to: its own slack, or the default", async () => {
  // A `slack: 0` entry (rawColor, …) one under its ceiling used to print
  // "slack 1 > max(60, 4%)" — the default rule, which it is NOT held to.
  const v0 = (await measure({ files: {}, tree: { bareCatches: 1 } }))[0].value;
  const exact = verdict(await measure({ files: {}, tree: { bareCatches: { ceiling: v0 + 1, slack: 0 } } }));
  assert.equal(exact.loose.length, 1, "a slack-0 entry one above its value is LOOSE");
  assert.equal(looseLine(exact.loose[0]), `(tree) bareCatches: ${v0} but ceiling ${v0 + 1} (slack 1 > the entry's own slack 0 (exact))`);
  const dflt = verdict(await measure({ files: {}, tree: { bareCatches: v0 + 500 } }));
  assert.equal(looseLine(dflt.loose[0]), `(tree) bareCatches: ${v0} but ceiling ${v0 + 500} (slack 500 > ${defaultSlackRule(v0 + 500)})`);
});

test("LOOSE is advisory on push / schedule / Pages events and fatal on a PR or locally; OVER is fatal everywhere", async () => {
  assert.equal(looseAdvisory({}), false, "a local run keeps today's behaviour");
  assert.equal(looseAdvisory({ GITHUB_EVENT_NAME: "" }), false);
  assert.equal(looseAdvisory({ GITHUB_EVENT_NAME: "pull_request" }), false, "the PR run is where the author can --update");
  for (const ev of ["push", "schedule", "workflow_dispatch", "workflow_call"]) assert.equal(looseAdvisory({ GITHUB_EVENT_NAME: ev }), true, ev);
  // The real measurement, doctored: one row below its exact ceiling (the
  // 2026-10-10 rawColor 336/337 shape) and, separately, one row over.
  const value = (await measure({ files: {}, tree: { cssClasses: { ceiling: 1e9, slack: SLACK_MIN } } }))[0].value;
  const below = await measure({ files: {}, tree: { cssClasses: { ceiling: value + 1, slack: 0 } } });
  assert.equal(verdict(below).ok, false, "below an exact ceiling is LOOSE by default");
  assert.equal(verdict(below, { looseAdvisory: false }).ok, false);
  const adv = verdict(below, { looseAdvisory: true });
  assert.equal(adv.ok, true, "…and advisory off a PR: an improvement must not red the tip");
  assert.equal(adv.loose.length, 1, "the row is still REPORTED, not hidden");
  const over = await measure({ files: {}, tree: { cssClasses: { ceiling: value - 1, slack: 0 } } });
  assert.equal(verdict(over, { looseAdvisory: true }).ok, false, "OVER stays fatal under the advisory");
  assert.equal(verdict(over, { looseAdvisory: false }).ok, false);
});

test("the data names only known metrics, and game.js carries the carve metrics", () => {
  const data = load();
  for (const [file, metrics] of Object.entries(data.files))
    for (const m of Object.keys(metrics)) assert.ok(METRICS[m], `${file}: unknown metric ${m}`);
  assert.deepEqual(Object.keys(data.files["js/game.js"]).sort(), ["codeLines", "gMembers", "lines", "topLets"],
    "js/game.js is ratcheted on lines, non-comment lines, G members and column-0 lets — the four numbers a carve must move");
});

test("every declared tree metric actually resolves", async () => {
  // The defect this exists for: `subFloorFontSize` was wired into TREE_METRICS
  // on 2026-09-03 pointing at a tools/check/tree-counts.mjs export that was
  // never written. measure() only calls the metrics NAMED IN ratchets.json, so
  // a dangling entry sits green until the day someone ratchets it — and then
  // throws "is not a function" from inside the fast gate, at the exact moment
  // they are trying to lock a win in. A registry is only as good as the promise
  // that every name in it points at something.
  for (const [metric, fn] of Object.entries(TREE_METRICS)) {
    const v = await fn();
    assert.equal(typeof v, "number", `TREE_METRICS.${metric} did not return a number`);
    assert.ok(Number.isFinite(v) && v >= 0, `TREE_METRICS.${metric} returned ${v}`);
  }
  for (const metric of Object.keys(METRICS)) assert.equal(typeof METRICS[metric], "function", `METRICS.${metric}`);
});

test("the ratchet bites, in both directions", async () => {
  // Anti-vacuity. A ratchet that cannot fail is a comment. Both halves are
  // exercised against the REAL measurement with a doctored ceiling, so this
  // stays true however the metrics are implemented.
  const real = load();
  const shrunk = { files: {}, tree: { cssClasses: { ceiling: 1, slack: 0 } } };
  const over = verdict(await measure(shrunk));
  assert.equal(over.ok, false, "a ceiling of 1 on the CSS class count must fail");
  assert.equal(over.over[0].metric, "cssClasses");

  const loose = { files: {}, tree: { cssClasses: real.tree.cssClasses.ceiling + 500 } };
  const v = verdict(await measure(loose));
  assert.equal(v.ok, false, "a ceiling 500 above the value has stopped ratcheting and must be reported LOOSE");
  assert.equal(v.loose[0].metric, "cssClasses");
});

test("an entry may tighten the slack rule, never widen it", async () => {
  // Folding five mechanisms into one must not quietly widen any of them: the
  // four CSS token-adoption counts asserted EXACT equality before the fold and
  // carry slack 0 after it. A slack above the computed default is refused.
  await assert.rejects(
    () => measure({ files: {}, tree: { cssClasses: { ceiling: 535, slack: 9999 } } }),
    /looser than max\(60, 4%\)/);
});

test("the commit hook's auto-raise absorbs small growth and blocks big growth", async () => {
  // The bound is the whole contract: ≤ maxRaise lines over → raised (and the
  // raise is in the diff the hook stages); more → blocked, exactly as before.
  const { autoRaise } = await import("../../tools/check/ratchets.mjs");
  // Synthetic data throughout: a real file whose line ceiling is set relative to its measured count. The live
  // tree's own ceilings are "every ratcheted metric is at or under its ceiling" (above); reading them here made
  // this test red whenever any branch grew a tree metric it had not booked yet.
  const file = "tools/check/ratchets.mjs";
  const lines = (await measure({ files: { [file]: { lines: 1 } }, tree: {} }))[0].value;
  // On a green tree nothing moves.
  // dryRun: this test must NOT write tests/data/ratchets.json. Without it the
  // suite raised a ceiling as a side effect — red on the first run, green on
  // the second, and a raise nobody reviewed riding into the next commit.
  const quiet = await autoRaise({ maxRaise: 40, dryRun: true, data: { files: { [file]: { lines } }, tree: {} } });
  assert.equal(quiet.ok, true);
  assert.deepEqual(quiet.blocked, []);
  assert.deepEqual(quiet.raised, [], "a green tree is not raised");
  // A ceiling that is over by more than the bound is refused, never written:
  // the same file with its line ceiling 1 below its measured count.
  const data = { files: { [file]: { lines: lines - 1 } }, tree: {} };
  const tight = await autoRaise({ maxRaise: 0, dryRun: true, data });
  assert.equal(tight.ok, false, "1 line over a 0-line bound is refused");
  assert.deepEqual(tight.blocked.map((r) => r.metric), ["lines"]);
  assert.match(tight.blocked[0].reason, /past the 0-line/);
  assert.deepEqual(tight.raised, [], "a refusal raises nothing");
  const roomy = await autoRaise({ maxRaise: 1, dryRun: true, data });
  assert.equal(roomy.ok, true, "the same growth inside the bound is absorbed");
  assert.deepEqual(roomy.raised.map((r) => r.metric), ["lines"]);
});

test("auto-raise absorbs only a per-file LINE count; a tree metric, slack 0 or another metric blocks with its reason", async () => {
  /* 2026-10-04 review: autoRaise raised every row over by <= 40, so one new
     zero-reference module raised zeroRefModules 0 -> 1 (or implicitAsserts,
     rawColor…) and the hook staged it; CI's --base only warns below 40. */
  const { autoRaise, autoRaiseBlockReason, AUTO_RAISE_METRICS } = await import("../../tools/check/ratchets.mjs");
  assert.deepEqual([...AUTO_RAISE_METRICS].sort(), ["codeLines", "lines"]);
  const row = (o) => ({ file: "f.js", metric: "lines", value: 101, ceiling: 100, over: 1, slackMax: 60, ...o });
  assert.equal(autoRaiseBlockReason(row()), null, "one line over a per-file line ceiling is absorbed");
  assert.equal(autoRaiseBlockReason(row({ metric: "codeLines" })), null);
  assert.match(autoRaiseBlockReason(row({ file: "(tree)", metric: "zeroRefModules", tree: true, ceiling: 0, value: 1 })), /tree-wide/);
  assert.match(autoRaiseBlockReason(row({ slackMax: 0 })), /slack 0/);
  assert.match(autoRaiseBlockReason(row({ metric: "gMembers" })), /not a line count/);
  assert.match(autoRaiseBlockReason(row({ over: 41 })), /past the 40-line/);
  assert.match(autoRaiseBlockReason(row({ missing: true })), /missing/);
  // End to end on synthetic data (dryRun: never writes): a real file one line
  // over is raisable, and a slack-0 tree metric one over blocks the lot.
  const file = "tools/check/ratchets.mjs";
  const lines = (await measure({ files: { [file]: { lines: 1 } }, tree: {} }))[0].value;
  const okRun = await autoRaise({ dryRun: true, data: { files: { [file]: { lines: lines - 1 } }, tree: {} } });
  assert.equal(okRun.ok, true);
  assert.deepEqual(okRun.raised.map((r) => r.metric), ["lines"]);
  const bc = (await measure({ files: {}, tree: { bareCatches: 1 } }))[0].value;
  const blocked = await autoRaise({ dryRun: true, data: {
    files: { [file]: { lines: lines - 1 } }, tree: { bareCatches: { ceiling: bc - 1, slack: 0 } } } });
  assert.equal(blocked.ok, false, "a slack-0 tree metric over its ceiling must block, not raise");
  assert.deepEqual(blocked.blocked.map((r) => r.metric), ["bareCatches"]);
  assert.match(blocked.blocked[0].reason, /tree-wide/);
});

test("--base names every ceiling that moved, and only a raise past the hook's absorb fails", () => {
  // The CI step (ci.yml guards: "Ratchet ceilings vs the base") exists because
  // the commit hook's auto-raise rides into the diff as one changed number
  // that nothing names. The diff is pure; the CLI wraps it with git show.
  const base = { files: { "fixture-a": { lines: 100, codeLines: { ceiling: 50, slack: 5 } }, "fixture-gone": { lines: 1 } },
                 tree: { bareCatches: { ceiling: 40, slack: 15 }, cssClasses: 500 } };
  const now  = { files: { "fixture-a": { lines: 130, codeLines: { ceiling: 45, slack: 5 }, topLets: 3 }, "fixture-new": { lines: 9 } },
                 tree: { bareCatches: { ceiling: 41, slack: 15 }, cssClasses: 500 } };
  const rows = diffRatchets(base, now);
  const by = (f, m) => rows.find((r) => r.file === f && r.metric === m);
  assert.deepEqual(by("fixture-a", "lines"), { file: "fixture-a", metric: "lines", base: 100, now: 130, delta: 30, kind: "raise" });
  assert.equal(by("fixture-a", "codeLines").kind, "lower");
  assert.equal(by("fixture-a", "topLets").kind, "new");
  assert.equal(by("fixture-new", "lines").kind, "new");
  assert.equal(by("fixture-gone", "lines").kind, "gone");
  assert.deepEqual(by("(tree)", "bareCatches"), { file: "(tree)", metric: "bareCatches", base: 40, now: 41, delta: 1, kind: "raise" });
  assert.equal(by("(tree)", "cssClasses"), undefined, "an unchanged ceiling is not a row");
  assert.equal(rows.length, 6);

  // HEAD's committed file against itself: nothing moved, exit 0. The current
  // side is pinned to HEAD's copy, not the working tree's: this test runs from
  // the commit hook, where a staged auto-raise or a merge of the deploy tip
  // legitimately leaves the tree's ratchets.json ahead of HEAD.
  // Pin historyReasoned:false so a dirty CEILING-HISTORY in the worktree cannot
  // soft-pass the absorb cases below.
  const head = loadAt("HEAD");
  const lines = [];
  assert.equal(compareToBase("HEAD", { current: head, print: (l) => lines.push(l), historyReasoned: false }), 0);
  assert.match(lines.at(-1), /0 ceiling\(s\) moved/);
  // A raise within the absorb is reported, not fatal. Past it: fatal only when
  // the SOURCE file's metric also grew past absorb (injectable sourceGrowthFn).
  // A ceiling-only bump with no source growth is catch-up — warning, exit 0 —
  // so a re-measure after other PRs landed lines (#1437 / ship HUD) can clear
  // Structural guards without an admin merge.
  const raised = (n) => ({ ...head, files: { ...head.files, "js/game.js": { ...head.files["js/game.js"], lines: head.files["js/game.js"].lines + n } } });
  const out = [];
  assert.equal(compareToBase("HEAD", { current: raised(40), print: (l) => out.push(l), historyReasoned: false }), 0);
  assert.ok(out.some((l) => /RAISE  js\/game\.js lines: \d+ -> \d+ \(\+40\)/.test(l)), out.join("\n"));
  const catchUp = [];
  assert.equal(compareToBase("HEAD", {
    current: raised(41), print: (l) => catchUp.push(l), sourceGrowthFn: () => 0,
  }), 0, "ceiling catch-up with no source growth must not fail");
  assert.ok(catchUp.some((l) => /catch-up \(source lines grew 0 ≤ 40/.test(l)), catchUp.join("\n"));
  const big = [];
  assert.equal(compareToBase("HEAD", {
    current: raised(41), print: (l) => big.push(l), sourceGrowthFn: () => 41, historyReasoned: false,
  }), 1, "real source growth past absorb still fails");
  assert.ok(big.some((l) => /past the 40-line commit-hook absorb/.test(l)));
  // #5845: the refusal names the history file and the exact entry shape, so the red explains its own cure.
  // On Actions the line carries a `::error …::` prefix: find it anywhere.
  const gRaise = big.find((l) => l.includes("RAISE  js/game.js lines:")), g = Number(/: (\d+) -> /.exec(gRaise)[1]);
  assert.equal(gRaise.slice(gRaise.indexOf(" — add")), ` — add an entry to docs/notes/CEILING-HISTORY.md in the same push, shaped: ## ${pacificDate()} — PR #<n> (<branch>): <why>`
    + ` ⏎ \`js/game.js lines\` ${g} → **${g + 41}** (+41). Deliberate raise past the absorb: <what grew and why>.`);
  // ADVISORY (a push run): the same real-growth raise is still named, and still
  // says it needs a reason, but the exit is 0 — a push has no PR body to carry
  // the reason, so failing there is a red that no push can clear. The PR run
  // for the same commits calls without --advisory and blocks as above.
  const adv = [];
  assert.equal(compareToBase("HEAD", {
    current: raised(41), print: (l) => adv.push(l), advisory: true, sourceGrowthFn: () => 41, historyReasoned: false,
  }), 0);
  assert.ok(adv.some((l) => /past the 40-line commit-hook absorb.*advisory on a push/.test(l)), adv.join("\n"));
  assert.match(adv.at(-1), /1 past the 40-line absorb \(advisory\)/);
  // CEILING-HISTORY reason (deliberate remesaure): same raise past absorb is
  // named and annotated, exit 0 — the written why is the gate, not a red that
  // no remesaure PR can clear (#1437 / stacked HUD merges on ship). Pin real
  // source growth so catch-up does not soft-pass before the history gate runs.
  const hist = [];
  assert.equal(compareToBase("HEAD", {
    current: raised(41), print: (l) => hist.push(l), sourceGrowthFn: () => 41, historyReasoned: true,
  }), 0);
  assert.ok(hist.some((l) => /reason recorded in docs\/notes\/CEILING-HISTORY\.md/.test(l)), hist.join("\n"));
  // An unreachable ref is a distinct exit, not a crash and not a pass.
  const nope = [];
  assert.equal(compareToBase("0000000000000000000000000000000000000000", { print: (l) => nope.push(l) }), 2);
  assert.match(nope[0], /cannot read tests\/data\/ratchets\.json at 0{40}/);
});

test("D-037: a tree absorb widened passes --base only with a CEILING-HISTORY line naming that metric", () => {
  // From the commit hook during a sync merge, HEAD is still the branch's own pre-merge commit, which can predate the
  // first absorb entry (#5975); the merged working tree is then the file being committed, so the cases run on it,
  // compared against itself (`base`), exactly as they run on HEAD otherwise.
  const hasAbsorb = (r) => Object.values(r.tree).some((v) => typeof v === "object" && Number(v.absorb) > 0);
  const atHead = loadAt("HEAD");
  const head = hasAbsorb(atHead) ? atHead : load();
  const [metric, raw] = Object.entries(head.tree).find(([, v]) => typeof v === "object" && Number(v.absorb) > 0) || [];
  assert.ok(metric, "ratchets.json carries at least one tree entry with an absorb");
  const wider = { ...head, tree: { ...head.tree, [metric]: { ...raw, absorb: raw.absorb + 1 } } };
  const named = [];
  assert.equal(compareToBase("HEAD", { base: head, current: wider, print: (l) => named.push(l), historyNamesFn: (_ref, m) => m === metric }), 0, named.join("\n"));
  assert.ok(named.some((l) => l.includes(`LOOSEN (tree) ${metric}: absorb`) && /reason recorded/.test(l)), named.join("\n"));
  const unnamed = [];
  assert.equal(compareToBase("HEAD", { base: head, current: wider, print: (l) => unnamed.push(l), historyNamesFn: () => false }), 1, "no history line: fatal");
  assert.ok(unnamed.some((l) => new RegExp(`add a .*CEILING-HISTORY.* line naming \\(tree\\) ${metric}`).test(l)), unnamed.join("\n"));
  // A line naming another metric does not cover this one.
  assert.equal(compareToBase("HEAD", { base: head, current: wider, print: () => {}, historyNamesFn: (_ref, m) => m !== metric }), 1);
  // A slack loosen stays fatal even when the history names the metric.
  const exact = Object.entries(head.tree).find(([, v]) => typeof v === "object" && v.slack === 0)?.[0];
  const slackLoose = { ...head, tree: { ...head.tree, [exact]: head.tree[exact].ceiling } };
  assert.equal(compareToBase("HEAD", { base: head, current: slackLoose, print: () => {}, historyNamesFn: () => true }), 1, "slack loosen is never recorded away");
});

test("15-F10: --base blocks a loosened slack and a deleted entry whose file still exists", () => {
  const head = loadAt("HEAD");
  const exact = Object.entries(head.tree).find(([, v]) => typeof v === "object" && v.slack === 0)?.[0];
  assert.ok(exact, "ratchets.json carries at least one exact-equality (slack 0) tree entry to loosen");
  const loosened = { ...head, tree: { ...head.tree, [exact]: head.tree[exact].ceiling } };   // {ceiling, slack:0} -> bare number
  const out = [];
  assert.equal(compareToBase("HEAD", { current: loosened, print: (l) => out.push(l) }), 1);
  assert.ok(out.some((l) => new RegExp(`LOOSEN \\(tree\\) ${exact}: slack 0 -> default`).test(l)), out.join("\n"));
  const adv = [];
  assert.equal(compareToBase("HEAD", { current: loosened, print: (l) => adv.push(l), advisory: true }), 0, "advisory on a push");
  // A tightened slack, or a ceiling lowered with it, is not a loosening.
  const tighter = { ...head, tree: { ...head.tree, bareCatches: { ...head.tree.bareCatches, slack: 0 } } };
  assert.equal(compareToBase("HEAD", { current: tighter, print: () => {} }), 0);
  // Deleting the entry of a file that still exists removes a guard; of a file that is gone does not.
  const { "js/game.js": _game, ...rest } = head.files;
  const dropped = [];
  assert.equal(compareToBase("HEAD", { current: { ...head, files: rest }, print: (l) => dropped.push(l) }), 1);
  assert.ok(dropped.some((l) => /GONE   js\/game\.js lines: was \d+ — .*the file still exists/.test(l)), dropped.join("\n"));
  const rows = diffRatchets({ files: { "fixture-gone": { lines: 1 } } }, { files: {} });
  assert.equal(rows.length, 1);
  assert.equal(rows[0].kind, "gone");
});

test("baked data files are excluded from the size ratchet (#1659)", () => {
  assert.ok(EXCLUDED_FILES.has("js/lighting/presets.js"));
  const base = { files: { "js/lighting/presets.js": { lines: 7339 }, "js/net/lobby.js": { lines: 2407 } }, tree: {} };
  const frag = { name: "x.json", data: { files: { "js/lighting/presets.js": { lines: 50 }, "js/net/lobby.js": { lines: 10 } } } };
  const out = applyFragments(base, [frag]);
  assert.equal(out.files["js/lighting/presets.js"], undefined, "an excluded row is dropped, with or without a fragment delta");
  assert.equal(out.files["js/net/lobby.js"].lines, 2417, "other rows still take their deltas");
  assert.equal(load().files["js/lighting/presets.js"], undefined, "the live ceilings carry no row for it");
});

// Hunt-2 D-rows that rg proved have no caller (#1673). A reintroduction fails
// here before a browser run. Kept rows (game.js destructures, alongAdx,
// deleteMark, doneByInto, getBoostFlame, CamTune, beginUi/afterPaint,
// streetLamp/gridshellCanopy/underpassPortal) still have callers or sit in a
// forbidden file; they are not in this list.
test("hunt-2 zero-ref exports stay deleted (#1673)", () => {
  const gone = [
    ["js/perf/metrics-overlay.js", /\bPANEL_STYLE\b/],
    ["js/track/core/mesh.js", /\bbuildPitGarages\b/],
    ["js/data/real-race-tab.js", /\blapEvents\b/],
    ["js/input/haptics.js", /\btriggerHapticsEnabled\b/],
    ["js/input/input.js", /\btriggerHapticsEnabled\b/],
    ["index.html", /\bid="tc-edge"/],
    ["index.html", /\bid="tc-ink"/],
  ];
  const still = gone.filter(([file, re]) => re.test(fs.readFileSync(file, "utf8")));
  assert.deepEqual(still.map(([file, re]) => `${file} ${re}`), [],
    "a hunt-2 zero-ref export is back");
});

test("terrain-over-road does not treat a missing gap as a pass (#1674)", () => {
  const src = fs.readFileSync("tests/specs/terrain-over-road.spec.js", "utf8");
  assert.equal(/gap === null/.test(src), false,
    "gap === null must not be an accepted success; sample where terrain exists and require a number");
});

test("ratchet data is validated: own keys only, finite numbers, a clear error", async () => {
  const file = Object.keys(load().files)[0];
  // Inherited names are not metrics (`METRICS.constructor` is a function).
  await assert.rejects(measure({ files: { [file]: { constructor: 1 } } }), /unknown metric "constructor"/);
  await assert.rejects(measure({ files: {}, tree: { toString: 1 } }), /tree: unknown metric "toString"/);
  const metric = Object.keys(load().files[file])[0];
  for (const bad of [NaN, Infinity, -Infinity]) {
    await assert.rejects(measure({ files: { [file]: { [metric]: bad } } }), /not a finite number/);
    await assert.rejects(measure({ files: { [file]: { [metric]: { ceiling: 5, slack: bad } } } }), /slack .* finite number/);
  }
  await assert.rejects(measure({ files: { [file]: { [metric]: { ceiling: 5, slack: -1 } } } }), /slack -1/);
  await assert.rejects(measure({ files: { [file]: { [metric]: null } } }), /no ceiling/);
});

test("applyFragments: a delta is matched on own keys and must be a finite number", () => {
  const base = { files: { "a.js": { lines: 10 } }, tree: { rawColor: 5 } };
  // Inherited keys are ignored like any entry the base no longer carries...
  const ok = applyFragments(base, [{ name: "x.json", data: { files: { constructor: { lines: 1 }, "a.js": { toString: 1, lines: 2 } }, tree: { constructor: 1 } } }]);
  assert.deepEqual(ok, { files: { "a.js": { lines: 12 } }, tree: { rawColor: 5 } });
  // ...but a bad number for a real entry is an error that names it, not a silent no-op.
  assert.throws(() => applyFragments(base, [{ name: "x.json", data: { files: { "a.js": { lines: "3" } } } }]), /a\.js lines must be a finite number/);
  assert.throws(() => applyFragments(base, [{ name: "x.json", data: { tree: { rawColor: null } } }]), /tree rawColor must be a finite number/);
});

test("pin counters: APEX_RATCHET_ABSOLUTE judges the tree alone, a named base judges this change's growth (2026-10-26)", async () => {
  const { ratchetMode, pinVerdict } = await import("../../tools/check/ratchets.mjs");
  assert.equal(ratchetMode({ APEX_RATCHET_ABSOLUTE: "1", APEX_RATCHET_BASE_REF: "HEAD" }).mode, "absolute");
  const named = ratchetMode({ APEX_RATCHET_BASE_REF: "HEAD" });
  assert.equal(named.mode, "relative");
  assert.equal(named.base.length, 40, "the base is resolved to a full sha");
  assert.equal(ratchetMode({ APEX_RATCHET_BASE_REF: "refs/heads/no-such-ref-xyz" }).mode, "absolute", "an unreachable base falls back to absolute, never to a pass");
  // Against a synthetic ceiling 5 below the count: absolute is over; relative to HEAD with an equally
  // over base (the same ceiling at HEAD) is an inherited overage, green unless this tree grew past HEAD.
  const data = load();
  const value = (await pinVerdict("rawGameReads", { env: { APEX_RATCHET_ABSOLUTE: "1" }, data })).value;
  const tight = { ...data, tree: { ...data.tree, rawGameReads: value - 5 } };
  const abs = await pinVerdict("rawGameReads", { env: { APEX_RATCHET_ABSOLUTE: "1" }, data: tight });
  assert.equal(abs.ok, false);
  assert.equal(abs.over, 5);
});

test("assertPinsAll counts every source-pin SHAPE, loop arrays element by element (audit4 E1)", async () => {
  const { countPinsAll, loopRegexPins, PIN_METRICS, pinPatterns, seedTreeMetric } = await import("../../tools/check/ratchets.mjs");
  // Fixtures are built from `${A}` so this file's own pin counts do not grow with them.
  const A = "assert";
  const one = {
    [`${A}.match(src, /x/)`]: 1, [`${A}.ok(src.includes("x"))`]: 1, [`${A}.doesNotMatch(src, /x/)`]: 1,
    [`${A}.ok(/x\\(/.test(src))`]: 1, [`${A}.ok(!RE.test(src))`]: 1, [`${A}.ok(src.indexOf("x") >= 0)`]: 1,
    [`${A}.equal(src.includes("x"), false)`]: 1, [`${A}.equal((src.match(/x/g) || []).length, 2)`]: 1,
    [`${A}.ok(src.startsWith("#!"))`]: 1, [`${A}.ok(!src.endsWith("z"))`]: 1,
    [`${A}.equal(f(1), 2)`]: 0, [`${A}.deepEqual(rows, [])`]: 0,
  };
  for (const [line, n] of Object.entries(one)) assert.equal(countPinsAll(line), n, line);
  // A loop over N patterns is N pins, inline or through the const it names; `]` in a
  // string or a character class does not close the array early.
  assert.equal(loopRegexPins('for (const re of [/a\\]b/, "x]", [/c[\\]]/, 1], /d/g]) check(s, re);'), 3);
  assert.equal(loopRegexPins("const PINS = [/a/, /b/];\nfor (const re of PINS) check(s, re);"), 2);
  assert.equal(loopRegexPins("for (const x of [1, 2]) check(x, x);"), 0);
  // A lone `'` in a // or /* */ comment opens no string (#9356): the count matches the
  // comment-free array and nothing after its `]` leaks in.
  // `${F}` keeps these fixtures out of this file's own loop-pin count. A regex in call
  // position is skipped whole too, so its `"` or `'` opens no string either.
  const F = "for", tail = "\nconst x = 'y'; f([/z/]);";
  const bare = loopRegexPins(`${F} (const re of [/a/, /b/]) check(s, re);${tail}`);
  assert.equal(bare, 2);
  assert.equal(loopRegexPins(`${F} (const re of [\n  // the guard's marker\n  /a/, /b/]) check(s, re);${tail}`), bare);
  assert.equal(loopRegexPins(`${F} (const re of [/a/, /* it's */ /b/]) check(s, re);${tail}`), bare);
  assert.equal(loopRegexPins(`${F} (const re of [/a\\/*b/, /c/]) check(s, re);${tail}`), 2);
  assert.equal(loopRegexPins(`${F} (const s of [t.match(/["']/), "q"]) check(s);${tail}`), 0);
  // assertPins is untouched: the new metric is a superset, not a redefinition.
  assert.equal(PIN_METRICS.assertPins.count(`${A}.doesNotMatch(s, /x/)`), 0);
  assert.equal(pinPatterns.ASSERT_PIN.source, /assert\.match\b|assert\.ok\(\s*!?\s*[\w$.]+\.includes\(/.source);
  // The ceiling exists and was SEEDED by the tool; a second seed is refused (it would be a raise).
  assert.ok(load().tree.assertPinsAll, "tests/data/ratchets.json must carry tree.assertPinsAll (node tools/check/ratchets.mjs --seed=assertPinsAll)");
  await assert.rejects(seedTreeMetric("assertPinsAll", { dryRun: true }), /already has a ceiling/);
  await assert.rejects(seedTreeMetric("noSuchMetric", { dryRun: true }), /unknown tree metric/);
});

test("assertPinsAll counts a pin split over two statements: a bool from includes()/test() that an assert reads (item 9)", async () => {
  const { countPinsAll, PIN_METRICS } = await import("../../tools/check/ratchets.mjs");
  // Built from `${A}`/`${C}` (see above) so this file books none of its own fixtures.
  const A = "assert", C = "const";
  const n = (s) => countPinsAll(s);
  // The evasive shapes: each is ONE pin, exactly like `ok(src.includes("x"))`.
  assert.equal(n(`${C} hasQq = src.includes("x");\n${A}.equal(hasQq, true);`), 1);
  assert.equal(n(`${C} hasQq = source("a.js").includes("x");\n${A}.ok(hasQq);`), 1);
  assert.equal(n(`${C} voidQq = /\\bvoid\\s+f\\b/.test(src);\n${A}.equal(voidQq, false, "msg");`), 1);
  assert.equal(n(`${C} viaQq = IDIOM.test(src);\n${A}(viaQq);`), 1);
  assert.equal(n(`${C} atQq = src.indexOf("x") >= 0;\n${A}.ok(!atQq);`), 1);
  assert.equal(n(`${C} aQq = src.includes("x")${","} bQq = src.includes("y");\n${A}.deepEqual([aQq, bQq], [true, true]);`), 2);
  // One pin per variable, however many asserts read it.
  assert.equal(n(`${C} hasQq = src.includes("x");\n${A}.ok(hasQq);\n${A}.equal(hasQq, true);`), 1);
  // Not pins: never asserted, asserted BEFORE it exists, only a member/call of the name,
  // or an indexOf position that is not compared against -1/0.
  assert.equal(n(`${C} hasQq = src.includes("x");\nif (hasQq) run();`), 0);
  assert.equal(n(`${A}.ok(hasQq);\n${C} hasQq = src.includes("x");`), 0);
  assert.equal(n(`${C} hasQq = src.includes("x");\n${A}.ok(hasQq.length);`), 0);
  assert.equal(n(`${C} posQq = rows.indexOf("x");\n${A}.equal(posQq, 2);`), 0);
  // assertPins keeps its definition; the indirect shape is an assertPinsAll term only.
  assert.equal(PIN_METRICS.assertPins.count(`${C} hasQq = src.includes("x");\n${A}.equal(hasQq, true);`), 0);
});

test("scopeToBranch: a topic fragment never lowers a loose tree-wide ceiling, but keeps a deliberate tree raise", () => {
  const rows = [
    { tree: true, metric: "assertPins", value: 8119, ceiling: 8173 },        // loose: the deploy branch lowers it, not a topic
    { tree: true, metric: "shellNodes", value: 2236, ceiling: 2229 },        // over: a deliberate --update --fragment raise
    { file: "js/race/pit-lane.js", metric: "lines", value: 101, ceiling: 100 },       // over
    { file: "js/agent/apex.js", metric: "lines", value: 90, ceiling: 100 },  // loose, touched by the branch
    { file: "js/race/wind.js", metric: "lines", value: 90, ceiling: 100 },   // loose, untouched (#2583)
  ];
  const keys = (rs) => rs.map((r) => r.file || r.metric);
  assert.deepEqual(keys(scopeToBranch(rows, new Set(["js/agent/apex.js"]))), ["shellNodes", "js/race/pit-lane.js", "js/agent/apex.js"]);
  assert.deepEqual(keys(scopeToBranch(rows, null)), ["shellNodes", "js/race/pit-lane.js", "js/agent/apex.js", "js/race/wind.js"],
    "no merge-base: every file row as before, still no loose tree row");
});


test("mergeFragment: a re-snap drops a stale negative tree delta instead of pinning it at zero slack", () => {
  const frag = { files: { "js/agent/apex.js": { lines: 5 } }, tree: { assertPins: -50, assertPinsAll: -52, shellNodes: 3 } };
  const out = mergeFragment(frag, [
    { tree: true, metric: "assertPins", value: 8178, ceiling: 8174 },       // over by 4 on the merge result
    { tree: true, metric: "assertPinsAll", value: 10288, ceiling: 10283 },
    { tree: true, metric: "shellNodes", value: 2236, ceiling: 2229 },        // a real raise stays
    { tree: false, file: "js/agent/apex.js", metric: "lines", value: 90, ceiling: 93 },   // a file lowering stays
  ]);
  assert.deepEqual(out, { files: { "js/agent/apex.js": { lines: 2 } }, tree: { shellNodes: 10 } });
});

test("#4257: a topic branch lowers a tree ceiling by its OWN reduction (merge-base delta), never further", async () => {
  const { attributeTree, autoRaiseBlockReason } = await import("../../tools/check/ratchets.mjs");
  const at = { rawColor: () => 334, rawColorDistinct: () => 180 };
  const rows = [
    { tree: true, metric: "rawColor", value: 321, ceiling: 334, slack: 13, slackMax: 0 },             // the branch removed 13
    { tree: true, metric: "rawColorDistinct", value: 178, ceiling: 182, slack: 4, slackMax: 0 },      // base already loose by 2
    { tree: true, metric: "shellNodes", value: 2100, ceiling: 2189, slack: 89, slackMax: 25 },        // no AT_REF form: old rule
  ];
  const got = await attributeTree(rows, { name: "no-such-branch.json", base: "BASE", at });
  assert.deepEqual(got.map((r) => r.ownMin), [-13, -2, undefined]);
  assert.deepEqual(await attributeTree(rows, { name: "no-such-branch.json", base: null, at }), rows, "no merge-base: rows unchanged");
  assert.deepEqual(await attributeTree(rows, { name: null, base: "BASE", at }), rows, "the deploy branch: rows unchanged");
  assert.deepEqual(scopeToBranch(got, new Set()).map((r) => r.metric), ["rawColor", "rawColorDistinct"]);
  // The fragment carries the branch's own share: −13, and −2 (not −4: the base's own looseness is not this branch's).
  assert.deepEqual(mergeFragment({}, scopeToBranch(got, new Set())), { tree: { rawColor: -13, rawColorDistinct: -2 } });
  // A re-snap after re-adding one colour gives back 1 of the branch's −13 (a raise inside its own lowering).
  const back = { tree: true, metric: "rawColor", value: 322, ceiling: 321, over: 1, slack: -1, slackMax: 0, ownMin: -12, ownFrag: -13 };
  assert.equal(autoRaiseBlockReason(back), null, "giving back the branch's own lowering is not a raise");
  assert.equal(autoRaiseBlockReason({ ...back, value: 335, over: 14 }), "a tree-wide metric is shrink-only — never auto-raised", "past the branch's own lowering it is a raise again");
  assert.deepEqual(mergeFragment({ tree: { rawColor: -13 } }, [back]), { tree: { rawColor: -12 } });
  // Every colour re-added: the delta nets to zero and goes; a stale negative with no ownMin still drops (#3996).
  assert.deepEqual(mergeFragment({ tree: { rawColor: -13 } }, [{ ...back, value: 334, over: 13, ownMin: 0 }]), { tree: {} });
  assert.deepEqual(mergeFragment({}, [{ tree: true, metric: "rawColor", value: 321, ceiling: 334 }]), { tree: {} });
});

test("#6032: a topic branch lowers its OWN positive tree fragment (down to 0), with no AT_REF form needed", async () => {
  const { attributeTree } = await import("../../tools/check/ratchets.mjs");
  // The branch's fragment raised eagerCodeBytes +933; removing a dead line left the row 35 B under its ceiling.
  const row = { tree: true, metric: "eagerCodeBytes", value: 3994456, ceiling: 3994491, slack: 35, slackMax: 0 };
  const got = await attributeTree([row], { name: "x.json", base: "BASE", at: {}, own: { eagerCodeBytes: 933 } });
  assert.equal(got[0].ownFrag, 933);
  assert.deepEqual(scopeToBranch(got, new Set()).map((r) => r.metric), ["eagerCodeBytes"], "the branch's own raise is its to lower");
  assert.deepEqual(mergeFragment({ tree: { eagerCodeBytes: 933 } }, scopeToBranch(got, new Set())), { tree: { eagerCodeBytes: 898 } });
  // A shrink past the branch's own raise stops at 0: the rest is the deploy branch's to lower.
  const big = { ...got[0], value: 3993000 };
  assert.deepEqual(mergeFragment({ tree: { eagerCodeBytes: 933 } }, [big]), { tree: {} });
  // No own raise: the loose row still drops (#3996).
  const none = await attributeTree([row], { name: "x.json", base: "BASE", at: {}, own: {} });
  assert.deepEqual(scopeToBranch(none, new Set()), []);
});

test("#6023: a pin counter lowers by the branch's OWN pin delta (pinDelta), never by the tip's looseness", async () => {
  const { attributeTree } = await import("../../tools/check/ratchets.mjs");
  const row = { tree: true, metric: "assertPins", value: 8158, ceiling: 8193, slack: 35, slackMax: 200 };
  const loose = row;                                          // inside slackMax: a pin row is still measured
  const got = await attributeTree([loose], { name: "x.json", base: "BASE", at: {}, own: {}, pinGrowth: async () => -32 });
  assert.equal(got[0].ownMin, -32);
  assert.deepEqual(mergeFragment({}, scopeToBranch(got, new Set())), { tree: { assertPins: -32 } }, "−32, not −35");
  const grew = await attributeTree([loose], { name: "x.json", base: "BASE", at: {}, own: {}, pinGrowth: async () => 3 });
  assert.deepEqual(scopeToBranch(grew, new Set()), [], "a branch that added pins lowers nothing");
});

test("#4257: own tree lowerings add under a merge, so siblings stay at ceiling == value (no #3996 sibling-OVER)", () => {
  const base = { files: {}, tree: { rawColor: { ceiling: 334, slack: 0 } } };
  const lowering = (value, ownMin) => mergeFragment({}, [{ tree: true, metric: "rawColor", value, ceiling: 334, ownMin }]);
  const a = lowering(321, -13), b = lowering(332, -2), c = {};   // c touches no CSS
  const merged = applyFragments(base, [{ name: "a", data: a }, { name: "b", data: b }, { name: "c", data: c }]);
  assert.equal(merged.tree.rawColor.ceiling, 334 - 13 - 2, "the merged tip measures 319 and its ceiling is 319");
});

test("#4257: AT_REF counts css/ at a git ref the same way the live scan counts the working tree", async (t) => {
  const { AT_REF } = await import("../../tools/check/tree-counts.mjs");
  const { wallAt } = await import("../../tools/check/boot-wall.mjs");
  // Each metric is comparable only while every path it reads matches HEAD: css/ for the sheet scans,
  // index.html plus HEAD's eager scripts for the boot wall (a staged eager-js edit made the pre-commit run red).
  // Plus the sources of the BUILT_PATHS on the wall (js/roster.js from tools/manifest.cjs, circuit-meta.js from
  // js/circuits/, both by tools/gen/): since #10391 wallAt builds them at the ref, and a gitignored output is never dirty.
  const wallPaths = ["index.html", "tools/manifest.cjs", "tools/gen/", "js/circuits/", ...new Set(wallAt("HEAD").files)];
  const dirty = (paths) => cp.execFileSync("git", ["status", "--porcelain", "--", ...paths], { encoding: "utf8" }).trim();
  const reads = (metric) => (metric.startsWith("eager") ? wallPaths : metric === "typeofGuards" ? ["js/"]   // typeofGuards scans js/, not css/ (a staged js edit made the pre-commit run red)
    : metric === "gWrites" ? ["js/", "tools/check/g-owners.json"]   // gWrites: js/ writes and the owner map (#9281 m2)
    : ["sourceSliceTests", "implicitAsserts", "pureScanFiles", "jsSourcePins"].includes(metric) ? ["tests/", "tools/"]   // per-file test counters (friction r2 row 1); pureScanFiles follows imports into tools/ (#13547)   // the per-file test counters read tests/ (friction r2 row 1)
    : metric === "shellNodes" ? ["index.html"] : ["css/"]);   // shellNodes counts index.html alone (a staged shell node made pre-commit red, #13203)
  // The live side reads measure()'s tree-keyed cache (#13688) where ratchets.json names the metric: the same scan.
  const live = new Map((await measure()).filter((r) => r.tree).map((r) => [r.metric, r.value]));
  let compared = 0;
  for (const [metric, fn] of Object.entries(AT_REF)) {
    if (dirty(reads(metric))) continue;
    assert.equal(await fn("HEAD"), live.has(metric) ? live.get(metric) : await TREE_METRICS[metric](), metric);   // gWrites and the per-file counters measure async
    compared++;
  }
  if (!compared) t.skip("every path AT_REF reads differs from HEAD in this checkout");
});

test("historyEntry: the CEILING-HISTORY.md entry --update --fragment prints and --base asks for (#5845)", () => {
  assert.equal(HISTORY_REL, "docs/notes/CEILING-HISTORY.md");
  assert.equal(historyEntry({ date: "2026-11-19", pr: 5851, branch: "claude/x", reason: "credits page",
    rows: [{ file: "(tree)", metric: "shellNodes", base: 2256, now: 2322 }], fragment: ["tests/data/ratchets.d", "claude--x.json"].join("/") }),   // joined: a bare fixture path reads as a dead link
  "## 2026-11-19 — PR #5851 (claude/x): credits page\n\n"
    + "`(tree) shellNodes` 2256 → **2322** (+66). Deliberate raise past the absorb: <what grew and why>.\n"
    + "Fragment: `" + ["ratchets.d", "claude--x.json"].join("/") + "`.");
  assert.equal(historyEntry({ date: "2026-11-19" }), "## 2026-11-19 — PR #<n> (<branch>): <why>\n", "placeholders when nothing is known");
  assert.equal(pacificDate(new Date("2026-11-20T06:30:00Z")), "2026-11-19", "Pacific, not UTC");
  // the exact-ceiling cure (tonight's #5617/#5629/#5023): the tip, then a lower-only absolute snap
  assert.equal(EXACT_CURE, "exact ceiling (slack 0): measure against the TIP (sync-pr when behind), not the merge base; "
    + "a count that fell: node tools/check/ratchets.mjs --update --lower-only --absolute");
});

// #6944: the three U0 counters are registered tree ratchets (measure() throws on an unknown tree key).
for (const m of ["sourceSliceTests", "typeofGuards", "gWrites", "pureScanFiles", "jsSourcePins"]) {
  test(`#6944: ${m} is a measurable tree ratchet`, async () => {
    const { measure } = await import("../../tools/check/ratchets.mjs");
    const rows = await measure({ files: {}, tree: { [m]: { ceiling: 0, slack: 0 } } });
    assert.equal(rows.length, 1);
    assert.equal(rows[0].metric, m);
    assert.ok(rows[0].over > 0, `${m} measured ${rows[0].value}`);
  });
}

test("--failing / --only triage: only the moved row, with its --update --fragment cure (#8056 P5)", async () => {
  const { triage, verdict, RAISE_CURE } = await import("../../tools/check/ratchets.mjs");
  const row = (file, metric, value, ceiling) => ({ file, metric, value, ceiling, over: Math.max(0, value - ceiling), slack: Math.max(0, ceiling - value), slackMax: 60 });
  const v = verdict([row("fileA", "lines", 120, 100), row("fileB", "lines", 50, 60), row("fileC", "bytes", 10, 20)]);
  const t = triage(v, { failing: true });
  assert.equal(t.ok, false);
  assert.deepEqual(t.lines, [`OVER   fileA lines: 120 > ceiling 100 (+20) — extract, or over budget: add \`needs-decision\` + one comment before the push, then raise it deliberately: ${RAISE_CURE}`]);
  assert.equal(RAISE_CURE, 'node tools/check/ratchets.mjs --update --fragment --reason="<why>"');
  assert.equal(triage(v, { failing: true, only: "bytes" }).ok, true, "the moved row is filtered out");
  assert.deepEqual(triage(v, { only: "fileB" }).lines, ["OK     fileB lines: 50 / ceiling 60"]);
  assert.deepEqual(triage(v, { only: "nomatch" }).lines, ["ratchets: no row matches /nomatch/"]);
});

test("OVER and RAISED lines name the needs-decision ask and the --update --fragment --reason route (#10709 rank 8)", async () => {
  const { OVER_BUDGET_ASK, RAISE_CURE, raisedLine, triage, verdict } = await import("../../tools/check/ratchets.mjs");
  assert.equal(OVER_BUDGET_ASK, `over budget: add \`needs-decision\` + one comment before the push, then raise it deliberately: ${RAISE_CURE}`);
  assert.equal(RAISE_CURE, 'node tools/check/ratchets.mjs --update --fragment --reason="<why>"');
  const v = verdict([{ file: "fileA", metric: "lines", value: 120, ceiling: 100, over: 20, slack: 0, slackMax: 60 }]);
  assert.ok(triage(v, { failing: true }).lines[0].endsWith(OVER_BUDGET_ASK), "the triage OVER line");
  assert.equal(raisedLine({ file: "js/core/log.js", metric: "lines", ceiling: 100, value: 112 }, 20, "tests/data/ratchets.json"),
    `RAISED js/core/log.js lines: 100 -> 112 (+12, within the 20-line auto-raise; it is in this commit's diff: tests/data/ratchets.json) — past the 20-line absorb it is ${OVER_BUDGET_ASK}`);
});

// #8473: a pin verdict reads its value and its growth from ONE snapshot, and under CI that snapshot is the index
// (committed + staged: merge-gate's `merge --no-commit` stages the change it judges), so a file a test writes under a pin dir while the shard runs can never move the verdict (#8464's phantom +5
// in run 47197412761). The failure message names the files behind the delta. Real git fixture: the module resolves
// its ROOT from its own location, so the fixture carries a copy of it and a runner (as ratchet-book-own-e2e does).
const SNAP_PIN = "assert." + "match(x, /y/);\n"; // split so this file is no pin itself
const SNAP_UNIT = ["tests", "unit"].join("/");

const SNAP_RUNNER = `
import { pinVerdict, relativize } from "./tools/check/ratchets.mjs";
const v = await pinVerdict("assertPins");
const [row] = await relativize([{ tree: true, metric: "assertPins", value: v.value, ceiling: v.ceiling, slack: v.slack, slackMax: v.slackMax, over: v.over, absorb: 5 }]);
console.log(JSON.stringify({ ok: v.ok, value: v.value, growth: v.growth, base: v.base.value, indexOnly: v.indexOnly, deltaFiles: v.deltaFiles, grew: row.grew || "" }));
`;

function snapFixture(t) {
  const dir = mkTmpDir("apex-pinsnap-");
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const put = (rel, text) => { fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true }); fs.writeFileSync(path.join(dir, rel), text); };
  const commit = (msg) => commitAll(dir, msg);
  const run = (ci) => JSON.parse(cp.execFileSync("node", ["run.mjs"], { cwd: dir, encoding: "utf8",
    env: { ...cleanEnv(), APEX_RATCHET_BASE_REF: "base", APEX_RATCHET_ABSOLUTE: "", GITHUB_ACTIONS: ci ? "true" : "", CI: "" } }));
  const git = initRepo(dir, { branch: "main" });
  for (const f of ["ratchets.mjs", "merge-hygiene.mjs"]) put(`tools/check/${f}`, fs.readFileSync(path.join(ROOT, "tools/check", f), "utf8"));
  put("tools/lib/cli-args.mjs", fs.readFileSync(path.join(ROOT, "tools/lib/cli-args.mjs"), "utf8"));
  put("run.mjs", SNAP_RUNNER);
  put("tests/data/ratchets.json", JSON.stringify({ files: {}, tree: { assertPins: { ceiling: 2, slack: 20, absorb: 5 } } }, null, 1));
  put(`${SNAP_UNIT}/base-pins.test.mjs`, SNAP_PIN + SNAP_PIN);
  commit("base");
  git("tag", "base");
  return { put, commit, run, git, dir };
}

test("pinIndexOnly: GITHUB_ACTIONS or CI means the index (committed + staged); nothing set means the working tree", () => {
  assert.equal(pinIndexOnly({ GITHUB_ACTIONS: "true" }), true);
  assert.equal(pinIndexOnly({ CI: "true" }), true);
  assert.equal(pinIndexOnly({}), false);
});

test("pinDeltaText names each file behind a delta with its sign", () => {
  assert.equal(pinDeltaText([["a.test.mjs", 5], ["b.test.mjs", -1]]), "a.test.mjs +5, b.test.mjs -1");
  assert.equal(pinDeltaText([]), "no file differs from the base");
});

test("#8473: an untracked or modified file under a pin dir does not change the CI verdict", (t) => {
  const { put, commit, run } = snapFixture(t);
  put(`${SNAP_UNIT}/other.test.mjs`, "// no pins\n");
  commit("a change that adds no pin");
  put(`${SNAP_UNIT}/scratch-written-by-a-test.test.mjs`, SNAP_PIN.repeat(5));   // untracked, as a test writing mid-shard
  put(`${SNAP_UNIT}/other.test.mjs`, SNAP_PIN);                                  // a tracked file modified on disk
  const ci = run(true);
  assert.deepEqual([ci.indexOnly, ci.ok, ci.value, ci.growth, ci.base], [true, true, 2, 0, 2], JSON.stringify(ci));
  assert.deepEqual(ci.deltaFiles, []);
  // The same tree judged locally counts the working tree, and its value and growth agree (one snapshot): base 2.
  const local = run(false);
  assert.deepEqual([local.indexOnly, local.ok, local.value, local.growth, local.base], [false, false, 8, 6, 2], JSON.stringify(local));
});

test("#8473: the failure message lists the files behind the delta", (t) => {
  const { put, commit, run } = snapFixture(t);
  put(`${SNAP_UNIT}/adds.test.mjs`, SNAP_PIN.repeat(3));
  put(`${SNAP_UNIT}/base-pins.test.mjs`, SNAP_PIN);
  commit("adds three pins, drops one");
  const ci = run(true);
  assert.equal(ci.ok, false);
  assert.equal(ci.growth, 2);
  assert.deepEqual(ci.deltaFiles, [[`${SNAP_UNIT}/adds.test.mjs`, 3], [`${SNAP_UNIT}/base-pins.test.mjs`, -1]]);
  assert.equal(ci.grew.split("; files: ")[1], `${SNAP_UNIT}/adds.test.mjs +3, ${SNAP_UNIT}/base-pins.test.mjs -1`, ci.grew);
});

test("#8473: under CI a STAGED pin counts (merge-gate judges a `merge --no-commit` index), an unstaged one does not", (t) => {
  const { put, run, git } = snapFixture(t);
  put(`${SNAP_UNIT}/staged.test.mjs`, SNAP_PIN.repeat(2));
  git("add", `${SNAP_UNIT}/staged.test.mjs`);
  put(`${SNAP_UNIT}/staged.test.mjs`, SNAP_PIN.repeat(4));                       // unstaged on top of the staged 2
  const ci = run(true);
  assert.deepEqual([ci.indexOnly, ci.value, ci.growth, ci.base], [true, 4, 2, 2], JSON.stringify(ci));
  assert.deepEqual(ci.deltaFiles, [[`${SNAP_UNIT}/staged.test.mjs`, 2]]);
});

// #10431: during a sync merge (`merge --no-commit`, as the pre-commit hook sees it) HEAD is still the branch's OLD
// head, so a base of `merge-base <deploy> HEAD` charged the tip's own pin growth to the branch. ratchetMode takes
// the base the merge commit will have (HEAD + MERGE_HEAD), as mergeBase() does; the branch's own growth still counts.
function syncFixture(t, ownPins) {
  const { put, commit, git, dir } = snapFixture(t);
  const deploy = "claude/f1-game-project-26h3ng";
  git("branch", deploy);
  put(`${SNAP_UNIT}/own.test.mjs`, SNAP_PIN.repeat(ownPins) || "// no pins\n");
  commit("the branch's own change");
  git("checkout", "-q", deploy);
  put(`${SNAP_UNIT}/tip.test.mjs`, SNAP_PIN.repeat(3));
  const tip = commit("the tip grows three pins");
  git("checkout", "-q", "main");
  git("merge", "--no-commit", "--no-ff", "-q", deploy);
  const runner = `import { ratchetMode, pinVerdict } from "./tools/check/ratchets.mjs";
const v = await pinVerdict("assertPins");
console.log(JSON.stringify({ base: ratchetMode().base, ok: v.ok, growth: v.growth, deltaFiles: v.deltaFiles }));`;
  put("mode.mjs", runner);
  const env = { ...cleanEnv(), APEX_RATCHET_BASE_REF: "", APEX_RATCHET_ABSOLUTE: "", GITHUB_EVENT_NAME: "", GITHUB_ACTIONS: "", CI: "" };
  return { tip, out: JSON.parse(cp.execFileSync("node", ["mode.mjs"], { cwd: dir, encoding: "utf8", env })) };
}

test("#10431: a sync merge's tip-only pin growth is not charged to the branch (no env override)", (t) => {
  const { tip, out } = syncFixture(t, 0);
  assert.equal(out.base, tip, `the base is the merge commit's own (the tip), not the old base: ${JSON.stringify(out)}`);
  assert.deepEqual([out.ok, out.growth, out.deltaFiles], [true, 0, []], JSON.stringify(out));
});

test("#10431: the branch's own pin growth during a sync is still caught", (t) => {
  const { out } = syncFixture(t, 2);
  assert.deepEqual([out.ok, out.growth], [false, 2], JSON.stringify(out));
  assert.deepEqual(out.deltaFiles, [[`${SNAP_UNIT}/own.test.mjs`, 2]]);
});

test("#11486 P3: --max-raise=0 / --auto-raise=0 keep 0; a non-number falls back to 40", async () => {
  const { raiseArg } = await import("../../tools/check/ratchets.mjs");
  assert.equal(raiseArg("--max-raise=0"), 0);
  assert.equal(raiseArg("--auto-raise=0"), 0);
  assert.equal(raiseArg("--max-raise=25"), 25);
  assert.equal(raiseArg("--max-raise=abc"), 40);
  assert.equal(raiseArg("--max-raise="), 40);
});

test("#13688: measureKey keys the working tree — an unchanged tree hits; a staged, unstaged, ratchets.json, tools/check or ignored built-file edit misses", (t) => {
  const dir = mkTmpDir("apex-mkey-");
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const put = (rel, text) => { fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true }); fs.writeFileSync(path.join(dir, rel), text); };
  const git = initRepo(dir, { branch: "main" });
  put(".gitignore", "/js/built.js\n/artifacts/\n");
  put("js/a.js", "var A = 1;\n");
  put("js/built.js", "var B = 1;\n");
  put("tests/data/ratchets.json", "{\"files\":{},\"tree\":{}}\n");
  put("tools/check/m.mjs", "export const x = 1;\n");
  commitAll(dir, "base");
  const env = { ...cleanEnv(), GITHUB_ACTIONS: "", CI: "" };
  const key = () => measureKey({ env, root: dir, dir: path.join(dir, "artifacts/ratchets-measure") });
  const k0 = key();
  assert.equal(typeof k0 === "string" && k0.length, 40, "a 40-hex key");
  assert.equal(key(), k0, "an unchanged tree keys the same");
  assert.equal(git("status", "--porcelain").trim(), "", "the key never touches the real index");
  const seen = new Set([k0]);
  const fresh = (what) => { const k = key(); assert.ok(!seen.has(k), `${what} must miss the key`); seen.add(k); };
  put("js/a.js", "var A = 2;\n"); fresh("an unstaged edit");
  git("add", "js/a.js"); assert.equal(key(), [...seen].pop(), "staging the same bytes keys the same tree");
  put("js/a.js", "var A = 3;\n"); git("add", "js/a.js"); fresh("a staged edit");
  put("tests/data/ratchets.json", "{\"files\":{},\"tree\":{\"bareCatches\":1}}\n"); fresh("a ratchets.json edit");
  put("tests/data/ratchets.d/x.json", "{}\n"); fresh("a new ratchets.d fragment");
  put("tools/check/m.mjs", "export const x = 2;\n"); fresh("a tools/check edit");
  put("js/built.js", "var B = 2;\n"); fresh("an ignored built js file the metrics' walks read");
  const ci = measureKey({ env: { ...env, CI: "true" }, root: dir, dir: path.join(dir, "artifacts/ratchets-measure") });
  assert.ok(!seen.has(ci), "the CI (index-only pin) form keys apart from the local one");
  put("artifacts/log.txt", "noise\n"); assert.equal(key(), [...seen].pop(), "an ignored log outside the scanned roots never misses");
});

test("#13688: measureKey re-hashes a racy entry — a same-size edit that keeps the indexed mtime still misses", (t) => {
  const dir = mkTmpDir("apex-mkey-racy-");
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const git = initRepo(dir, { branch: "main" });
  // A coarse-stat box (whole-second mtime, no ctime): what made the CI runner differ from a local one.
  git("config", "core.checkStat", "minimal");
  git("config", "core.trustctime", "false");
  fs.writeFileSync(path.join(dir, ".gitignore"), "/artifacts/\n");
  fs.mkdirSync(path.join(dir, "js"));
  const file = path.join(dir, "js/a.js");
  fs.writeFileSync(file, "var A = 1;\n");
  commitAll(dir, "base");
  // The racy case git guards: the index was written no later than the file it stats (same second, or a clock step).
  const st = fs.statSync(file);
  fs.utimesSync(path.join(dir, ".git/index"), st.atime, new Date(st.mtimeMs - 5000));
  const key = () => measureKey({ env: { ...cleanEnv(), GITHUB_ACTIONS: "", CI: "" }, root: dir, dir: path.join(dir, "artifacts/m") });
  const k0 = key();
  fs.writeFileSync(file, "var A = 2;\n");   // same size ...
  fs.utimesSync(file, st.atime, st.mtime);   // ... same mtime: only the bytes say it changed
  assert.notEqual(key(), k0, "the edit misses the key although its stat matches the index entry");
});

test("#13688: measure() serves a metric from the tree-keyed cache, applies the CALLER's ceilings, and { cache: false } measures live", async (t) => {
  const cacheDir = mkTmpDir("apex-mcache-");
  t.after(() => fs.rmSync(cacheDir, { recursive: true, force: true }));
  const real = TREE_METRICS.bareCatches;
  let calls = 0;
  TREE_METRICS.bareCatches = async () => { calls++; return real(); };
  t.after(() => { TREE_METRICS.bareCatches = real; });
  const a = (await measure({ files: {}, tree: { bareCatches: 1 } }, { cacheDir }))[0];
  assert.equal(calls, 1, "the first run measures");
  assert.ok(fs.readdirSync(cacheDir).some((f) => /^[0-9a-f]{40}\.json$/.test(f)), "and writes the key file");
  const b = (await measure({ files: {}, tree: { bareCatches: { ceiling: a.value + 1, slack: 0 } } }, { cacheDir }))[0];
  assert.equal(calls, 1, "the second run on the same tree reads the cache");
  assert.deepEqual([b.value, b.ceiling, b.over, b.slack, b.slackMax], [a.value, a.value + 1, 0, 1, 0], "ceilings come from the caller's data");
  await measure({ files: {}, tree: { bareCatches: 1 } }, { cacheDir, cache: false });
  assert.equal(calls, 2, "{ cache: false } measures live");
});

test("withMeasureCache: one read per path, a write drops it, fs restored after (#13689)", async () => {
  const { withMeasureCache } = await import("../../tools/check/ratchets.mjs");
  const dir = mkTmpDir("ratchet-session-");
  const f = path.join(dir, "a.txt");
  fs.writeFileSync(f, "one");
  const { readFileSync, writeFileSync } = fs;
  const seen = await withMeasureCache(async () => {
    const first = fs.readFileSync(f, "utf8");
    writeFileSync.call(fs, f, "two"); // behind the session's back: the cache still answers
    const cached = fs.readFileSync(f, "utf8");
    const buf = fs.readFileSync(f).toString(); // a Buffer read is never cached
    fs.writeFileSync(f, "three"); // a write through fs drops the cache
    return [first, cached, buf, fs.readFileSync(f, { encoding: "utf8" })];
  });
  assert.deepEqual(seen, ["one", "one", "two", "three"]);
  assert.equal(fs.readFileSync, readFileSync);
  assert.equal(fs.writeFileSync, writeFileSync);
  assert.equal(fs.readFileSync(f, "utf8"), "three");
});
