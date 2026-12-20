// pin-ignore: js/ css/ index.html (#14051: game paths here are fixture strings, not loads)
// #10386 m2 + m3: two ratchet gates made narrower.
// m2: a raise past the absorb clears the PR run only with a CEILING-HISTORY.md line that names THAT file and
//     metric. The real ceilingHistoryReasoned runs in a scratch git repo: an unrelated added line is refused.
// m3: the default slack is proportional on a small ceiling (a flat 60 was half of topLets' 114) and unchanged
//     from a ceiling of 300 up. Pure, < 1 s.
import "../helpers/git-fixture-env.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { mkTmpDir } from "../helpers/tmp-dir.mjs";
import { initRepo, commitAll } from "../helpers/git-fixture-env.mjs";
import {
  ceilingHistoryReasoned, compareToBase, defaultSlack, defaultSlackRule, entry, HISTORY_REL, historyEntry,
  SLACK_MIN, SLACK_PCT,
} from "../../tools/check/ratchets.mjs";

function historyRepo() {
  const dir = mkTmpDir("apex-ceiling-history-");
  initRepo(dir);
  fs.mkdirSync(path.join(dir, path.dirname(HISTORY_REL)), { recursive: true });
  fs.writeFileSync(path.join(dir, HISTORY_REL), "# Ceiling history\n\n`js/track/tracks.js topLets` 100 → **110** (+10). Old.\n");
  commitAll(dir, "base");
  const append = (text) => fs.appendFileSync(path.join(dir, HISTORY_REL), text);
  return { dir, append, reasoned: (file, metric) => ceilingHistoryReasoned("HEAD", file, metric, { cwd: dir }) };
}

test("m2: an unrelated CEILING-HISTORY edit is no reason for a raise", () => {
  const h = historyRepo();
  assert.equal(h.reasoned("js/track/tracks.js", "lines"), false, "an unchanged history file is no reason");
  h.append("\n## 2026-12-10 — PR #1 (b): typo fixes in an older entry\n\nReworded the 2026-11 note.\n");
  assert.equal(h.reasoned("js/track/tracks.js", "lines"), false, "a changed file whose added lines name no raise is refused");
  h.append("`js/track/tracks.js topLets` 110 → **120** (+10). Other metric.\n");
  assert.equal(h.reasoned("js/track/tracks.js", "lines"), false, "the same file with another metric is refused");
  h.append("`js/ui/hud.js lines` 1263 → **1320** (+57). Other file.\n");
  assert.equal(h.reasoned("js/track/tracks.js", "lines"), false, "the same metric on another file is refused");
  assert.equal(h.reasoned("js/ui/hud.js", "lines"), true);
  assert.equal(h.reasoned("js/track/tracks.js", "topLets"), true, "an ADDED line counts; the base's own line did not");
});

test("m2: the line historyEntry writes is accepted, and so is a (tree) line", () => {
  const h = historyRepo();
  h.append("\n" + historyEntry({ pr: 2, branch: "b", reason: "split", rows: [{ file: "js/track/tracks.js", metric: "lines", base: 8000, now: 8060 }] }) + "\n");
  assert.equal(h.reasoned("js/track/tracks.js", "lines"), true);
  assert.equal(h.reasoned("js/track/tracks", "lines"), false, "a path prefix is not the file");
  assert.equal(h.reasoned("js/track/tracks.js", "line"), false, "a metric prefix is not the metric");
  h.append("(tree) assertPins 8615 → 8700: new spec family.\n");
  assert.equal(h.reasoned("(tree)", "assertPins"), true);
  assert.equal(h.reasoned("(tree)", "assertPinsAsync"), false);
  assert.equal(h.reasoned("js/track/tracks.js", undefined), false, "no metric, no reason");
  assert.equal(ceilingHistoryReasoned("0000000000000000000000000000000000000000", "js/track/tracks.js", "lines", { cwd: h.dir }), false, "an unreachable ref is no reason");
});

test("m2: compareToBase asks per row, so one reasoned raise does not clear another", () => {
  const base = { files: { "a.js": { lines: 100 }, "b.js": { lines: 100 } }, tree: {} };
  const current = { files: { "a.js": { lines: 200 }, "b.js": { lines: 200 } }, tree: {} };
  const run = (historyReasoned) => {
    const out = [];
    const code = compareToBase("HEAD", { base, current, print: (l) => out.push(l), sourceGrowthFn: () => 100, historyReasoned });
    return { code, out };
  };
  const lines = (res, re) => res.out.filter((l) => re.test(l)).length;
  const onlyA = run((r) => r.file === "a.js");
  assert.equal(onlyA.code, 1, onlyA.out.join("\n"));
  assert.equal(lines(onlyA, /a\.js lines.*reason recorded/), 1, onlyA.out.join("\n"));
  assert.equal(lines(onlyA, /b\.js lines.*add an entry/), 1, onlyA.out.join("\n"));
  assert.equal(lines(onlyA, /history-reasoned/), 0, "the summary does not call a half-reasoned set reasoned");
  const both = run((r) => r.file === "a.js" || r.file === "b.js");
  assert.equal(both.code, 0, both.out.join("\n"));
  assert.equal(lines(both, /\(history-reasoned\)$/), 1, both.out.join("\n"));
});

test("m3: a small ceiling gets a proportional slack; a large one keeps max(60, 4%)", () => {
  assert.equal(defaultSlack(114), 23, "topLets 114: 20%, not a flat 60");
  assert.equal(defaultSlack(254), 51, "gMembers 254");
  assert.equal(defaultSlack(2), 1, "a count of 2 gets the floor, never 0: slack 0 means exact, which only an entry declares");
  assert.equal(defaultSlack(0), 1);
  for (const c of [300, 625, 1452, 1500, 2173, 8615, 40000]) {
    assert.equal(defaultSlack(c), Math.max(SLACK_MIN, Math.round(c * SLACK_PCT)), `ceiling ${c} keeps today's rule`);
  }
  for (let c = 1; c < 2000; c++) assert.ok(defaultSlack(c) <= Math.max(SLACK_MIN, Math.round(c * SLACK_PCT)), `${c}: never looser than before`);
  assert.equal(defaultSlackRule(114), "max(min(60, 20%), 4%, 1) = 23");
  const e = entry(114, "js/track/tracks.js topLets");
  assert.equal(e.slackMax, 23);
  assert.equal(e.slackRule, "max(min(60, 20%), 4%, 1) = 23");
});

test("m3: entries reviewed under the old bound keep their own slack; none may pass it", () => {
  assert.equal(entry({ ceiling: 39, slack: 39 }, "waitNoPolling").slackMax, 39, "an explicit slack under max(60, 4%) stays valid");
  assert.equal(entry({ ceiling: 28, slack: 15 }, "bareCatches").slackMax, 15);
  assert.throws(() => entry({ ceiling: 39, slack: 61 }, "x"), /looser than max\(60, 4%\) = 60/);
});
