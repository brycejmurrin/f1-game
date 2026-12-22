// BOOK-OWN (#6819) end to end on a real git fixture (#6850): pinVerdict judges a change that adds a pin, bookPins
// turns the verdict into the fragment {tree:{assertPins:1}}, and the booked fragment turns the verdict green; two
// such fragments fold in either merge order and the merged tip still judges green. The module resolves its ROOT from
// its own location, so the fixture carries a copy of it and a runner, and runs them as a child process.
import "../helpers/git-fixture-env.mjs"; // FIRST: scrubs the GIT_DIR & co. a git hook exports (#1807)
import { test } from "node:test";
import assert from "node:assert/strict";
import cp from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { parse as parseYAML } from "yaml";
import { mkTmpDir } from "../helpers/tmp-dir.mjs";
import { cleanEnv } from "../helpers/clean-env.mjs";
import { ROOT } from "../helpers/root.mjs";
import { TRAIN_PREFIX, trainBody } from "../../tools/ci/merge-train.mjs";

const PIN = "assert." + "match(x, /y/);\n"; // split so this file is no pin itself
const UNIT = ["tests", "unit"].join("/"), BASE_FILE = UNIT + "/base-pins.mjs"; // fixture paths, built so they are no repo-path reference

const RUNNER = `
import fs from "node:fs";
import { pinVerdict, bookPins, mergeFragment, fold, load } from "./tools/check/ratchets.mjs";
const [op, arg] = process.argv.slice(2);
if (op === "verdict") {
  const v = await pinVerdict("assertPins");
  console.log(JSON.stringify({ ok: v.ok, growth: v.growth, booked: v.booked, unbooked: v.unbooked, ceiling: v.ceiling, value: v.value }));
} else if (op === "book") {
  const v = await pinVerdict("assertPins");
  const rows = bookPins([{ tree: true, metric: "assertPins", value: v.value, ceiling: v.ceiling, absorb: 5 }], [v]);
  const frag = mergeFragment({}, rows);
  fs.mkdirSync("tests/data/ratchets.d", { recursive: true });
  fs.writeFileSync("tests/data/ratchets.d/" + arg, JSON.stringify(frag));
  console.log(JSON.stringify(frag));
} else if (op === "fold") {
  console.log(JSON.stringify({ n: await fold(), ceiling: load().tree.assertPins.ceiling }));
}
`;

function fixture(t) {
  const dir = mkTmpDir("apex-bookown-");
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const git = (...a) => cp.execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", "-c", "commit.gpgsign=false", ...a], { cwd: dir, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
  const put = (rel, text, mode = "w") => { fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true }); (mode === "a" ? fs.appendFileSync : fs.writeFileSync)(path.join(dir, rel), text); };
  const commit = (msg) => { git("add", "-A"); git("commit", "-q", "--no-verify", "-m", msg); };
  const run = (op, arg = "", env = {}) => JSON.parse(cp.execFileSync("node", ["run.mjs", op, arg], { cwd: dir, encoding: "utf8", env: { ...cleanEnv(), APEX_RATCHET_BASE_REF: "base", APEX_RATCHET_ABSOLUTE: "", ...env } }));
  git("init", "-q", "-b", "main");
  for (const f of ["ratchets.mjs", "merge-hygiene.mjs"]) put(`tools/check/${f}`, fs.readFileSync(path.join(ROOT, "tools/check", f), "utf8"));
  put("tools/lib/cli-args.mjs", fs.readFileSync(path.join(ROOT, "tools/lib/cli-args.mjs"), "utf8"));
  put("run.mjs", RUNNER);
  // The tip has ONE pin of headroom: two pins counted, ceiling 3.
  put("tests/data/ratchets.json", JSON.stringify({ files: {}, tree: { assertPins: { ceiling: 3, slack: 20, absorb: 5 } } }, null, 1));
  put(BASE_FILE, PIN + PIN);
  commit("base");
  git("tag", "base");
  return { dir, git, put, commit, run };
}

test("BOOK-OWN e2e: pinVerdict red -> bookPins -> fragment {tree:{assertPins:1}} -> pinVerdict green", (t) => {
  const { git, put, commit, run } = fixture(t);
  git("checkout", "-q", "-b", "topic");
  put(BASE_FILE, PIN, "a");
  commit("adds a pin into the base's headroom");
  const red = run("verdict");
  assert.deepEqual([red.ok, red.growth, red.booked, red.unbooked], [false, 1, 0, 1], "headroom booked nothing: red at once");
  assert.deepEqual(run("book", "topic.json"), { tree: { assertPins: 1 } });
  const green = run("verdict");
  assert.deepEqual([green.ok, green.growth, green.booked, green.unbooked, green.ceiling], [true, 1, 1, 0, 4]);
});

test("BOOK-OWN e2e: two real fragments fold under any merge order and the merged tip judges green", (t) => {
  for (const order of [["a", "b"], ["b", "a"]]) {
    const { git, put, commit, run } = fixture(t);
    for (const n of ["a", "b"]) {
      git("checkout", "-q", "-b", n, "base");
      put(`${UNIT}/${n}-pin.test.mjs`, PIN);
      commit(`${n} adds a pin`);
      assert.deepEqual(run("book", `${n}.json`), { tree: { assertPins: 1 } }, `${n} books its own pin`);
      commit(`${n} fragment`);
    }
    git("checkout", "-q", "main");
    for (const n of order) git("merge", "-q", "--no-ff", "-m", `merge ${n}`, n);
    const merged = run("verdict");
    assert.deepEqual([merged.ok, merged.growth, merged.booked, merged.unbooked, merged.ceiling], [true, 2, 2, 0, 5], order.join(","));
    assert.deepEqual(run("fold"), { n: 2, ceiling: 5 }, "folding moves the number, never the ceiling");
    const folded = run("verdict");
    assert.deepEqual([folded.ok, folded.booked, folded.ceiling], [true, 2, 5], "ratchets.json now carries the sum");
  }
});

// #14351 (train #14350 on #14349): the shard that runs ratchets.test.mjs judged a stacked train against the merge
// ref's first parent, so the parent train's booked pins met the fold car's signed ratchets.json drop and read as
// unbooked. Every shard now takes its base from the "Ratchet base of a stacked train" step; this runs that step.
test("a stacked train carrying a ratchets fold is judged against its fold base by every tooling-fast shard", (t) => {
  const jobs = parseYAML(fs.readFileSync(path.join(ROOT, ".github/workflows/ci.yml"), "utf8")).jobs;
  const picks = ["guards-a", "guards-b", "guards-c", "guards-d"].map((id) => {
    const steps = jobs[id].steps, at = steps.findIndex((s) => s.id === "trainbase");
    const shards = steps.filter((s) => /tooling-fast\.mjs.*--shard=/.test(s.run || ""));
    assert.ok(at >= 0 && shards.length > 0, `${id} has the pick and a shard`);
    for (const s of shards) {
      assert.ok(steps.indexOf(s) > at, `${id}: the base is known before "${s.name}"`);
      assert.equal(s.env.APEX_RATCHET_BASE_REF, "${{ steps.trainbase.outputs.base }}", `${id}: "${s.name}" takes it`);
    }
    return steps[at];
  });
  for (const p of picks) assert.deepEqual([p.run, p.env, p.if], [picks[0].run, picks[0].env, picks[0].if], "one pick, four copies");

  const { dir, git, put, commit, run } = fixture(t);
  const ceiling = (n) => put("tests/data/ratchets.json", JSON.stringify({ files: {}, tree: { assertPins: { ceiling: n, slack: 20, absorb: 5 } } }, null, 1));
  ceiling(10);
  commit("the deploy tip: 2 pins under a ceiling of 10");
  const tip = git("rev-parse", "HEAD");
  // The parent train adds two pins and books them; the stacked train's one car is the lower-only ratchets fold.
  git("checkout", "-q", "-b", "parent");
  put(`${UNIT}/car-pin.test.mjs`, PIN + PIN);
  put(["tests/data/ratchets.d", "car.json"].join("/"), JSON.stringify({ tree: { assertPins: 2 } }));
  commit("parent train");
  const parent = git("rev-parse", "HEAD");
  git("checkout", "-q", "-b", "fold", tip);
  ceiling(3);
  commit("ratchets fold: lower-only snap");
  const car = git("rev-parse", "HEAD");
  git("checkout", "-q", "-b", "stacked", parent);
  git("merge", "-q", "--no-ff", "-m", "board the fold", "fold");
  // refs/pull/<n>/merge: the stacked head merged into the tip, which lacks the parent train.
  git("checkout", "-q", "--detach", tip);
  git("merge", "-q", "--no-ff", "-m", "Merge into tip", "stacked");

  // The step's own commands, run on the fixture: the real merge-train.mjs main() with the fixture as its cwd.
  put("tools/ci/ci-pr-base.sh", fs.readFileSync(path.join(ROOT, "tools/ci/ci-pr-base.sh"), "utf8"));
  put("tools/ci/merge-train.mjs", `import { main } from ${JSON.stringify(pathToFileURL(path.join(ROOT, "tools/ci/merge-train.mjs")).href)};
process.exitCode = await main(process.argv.slice(2), { cwd: process.cwd() });\n`);
  const shard = (base) => run("verdict", "", { GITHUB_EVENT_NAME: "pull_request", APEX_RATCHET_BASE_REF: base });
  const pick = (ref, foldBase) => {
    const out = path.join(dir, ".git", "step-output");
    fs.writeFileSync(out, "");
    cp.execFileSync("bash", ["-e", "-c", picks[0].run], { cwd: dir, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], env: { ...cleanEnv(),
      GITHUB_OUTPUT: out, PR_BASE: tip, TRAIN_REF: ref, TRAIN_BODY: trainBody({ base: foldBase, cars: [{ pr: 14278, head: car, ref: "fold" }] }) } });
    return fs.readFileSync(out, "utf8").trim().replace(/^base=/, "");
  };
  const red = shard("");
  assert.deepEqual([red.ok, red.growth, red.booked, red.unbooked], [false, 2, 0, 2], "the red of #14350 reproduces on the merge ref's first parent");
  const ref = `${TRAIN_PREFIX}20261221T2300-14278-on14349`;
  assert.equal(pick(ref, parent), parent, "the step picks the parent train's head");
  const green = shard(parent);
  assert.deepEqual([green.ok, green.growth, green.unbooked], [true, 0, 0], "only the stacked train's own car is judged");
  assert.equal(pick(ref, tip), "", "a plain train keeps the default base");
  // The pick hides nothing of the stacked train's own: a car's unbooked pin is still red.
  put(BASE_FILE, PIN, "a");
  git("add", BASE_FILE); // on CI the pins are counted from the index (pinIndexOnly)
  const own = shard(parent);
  assert.deepEqual([own.ok, own.unbooked], [false, 1]);
});
