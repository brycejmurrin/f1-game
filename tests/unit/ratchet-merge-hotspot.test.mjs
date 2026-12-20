// pin-ignore: js/ css/ index.html (#14051: game paths here are fixture strings, not loads)
// ratchet-merge-hotspot.test.mjs — two PRs that each auto-raise a ratchet
// must merge into the tip, in either order, with no conflict (#2291).
//
// Measured 2026-10-15 21:57Z: #2231, #2242, #2254 and #2289 were DIRTY on
// tests/data/ratchets.json alone. Each PR grew the SAME module as another
// (js/game.js or js/agent/apex.js), and the commit hook's --auto-raise wrote a
// different absolute ceiling onto the same JSON line. Sorting and
// one-entry-per-line (tools/check/merge-hygiene.mjs) cannot fix a same-line
// fight, and GitHub's mergeability check runs no custom .gitattributes merge
// driver (a driver needs `git config merge.<name>.driver`, which never reaches
// the server; union would keep both numbers). So the auto-raise writes a
// per-branch DELTA fragment (tests/data/ratchets.d/<branch>.json) that only
// its own branch ever touches, and the effective ceiling is the base plus
// the sum of every fragment.
//
// End to end: a scratch repo carries a copy of the real tool and a tiny
// ratchets.json. Every branch grows a source file and runs the tool's own
// `--auto-raise`, as the commit hook does, so the test covers the write path
// rather than a hand-made fixture.
import "../helpers/git-fixture-env.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import cp from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { gitIn } from "../helpers/git-fixture-env.mjs";
import { cleanEnv } from "../helpers/clean-env.mjs";
import { ROOT } from "../helpers/root.mjs";

const TOOLS = ["tools/check/ratchets.mjs", "tools/check/merge-hygiene.mjs", "tools/lib/cli-args.mjs"];

const rmTemp = (dir) => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 8, retryDelay: 150 });

function repo() {
  fs.mkdirSync(path.join(ROOT, "artifacts"), { recursive: true });
  const dir = fs.mkdtempSync(path.join(ROOT, "artifacts", "ratchet-hotspot-"));
  const git = gitIn(dir);
  const write = (rel, text) => { fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true }); fs.writeFileSync(path.join(dir, rel), text); };
  // #10949: sync-pr exports APEX_RATCHET_BRANCH (the PR branch) process-wide, and its floor run inherits it,
  // so the fixture's fragments were named after the caller's PR. The fixture's branch is its checkout.
  const env = { ...cleanEnv(), GITHUB_EVENT_NAME: "", GITHUB_ACTIONS: "", APEX_RATCHETS_BASE: "ship" };
  delete env.APEX_RATCHET_BRANCH;
  const tool = (...a) => cp.execFileSync(process.execPath, ["tools/check/ratchets.mjs", ...a],
    { cwd: dir, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], env });
  git("init", "-q", "-b", "ship");
  git("config", "user.email", "t@example.invalid"); git("config", "user.name", "t"); git("config", "commit.gpgsign", "false");
  // No background writer: an auto gc / maintenance child of `git commit` still
  // filling .git/objects/pack made the cleanup's rmSync throw ENOTEMPTY on a
  // passing test (PR #3976's Structural guards D; deploy-tool.test.mjs has the
  // same story). rmTemp's retries cover anything that still outlives the test.
  git("config", "gc.auto", "0"); git("config", "maintenance.auto", "false");
  for (const t of TOOLS) write(t, fs.readFileSync(path.join(ROOT, t), "utf8"));
  // Two modules, 200 lines each; a 4-line block comment at the top keeps
  // lines != codeLines so both metrics move.
  const body = (n) => ["/*", " * fixture", " */", "// x", ...Array.from({ length: n - 4 }, (_, i) => `var a${i} = ${i};`)].join("\n");
  write("js/ui/hud.js", body(200) + "\n");
  write("js/agent/apex.js", body(200) + "\n");
  write("js/car/car3d.js", body(200) + "\n");
  // Start every ceiling AT its value: the tool writes the normalised form.
  write("tests/data/ratchets.json", JSON.stringify({ files: {
    "js/agent/apex.js": { codeLines: 1, lines: 1 }, "js/car/car3d.js": { lines: 1 }, "js/ui/hud.js": { codeLines: 1, lines: 1 } } }));
  tool("--update", "--absolute");
  git("add", "-A"); git("commit", "-qm", "base");
  /** Branch `name` off ship, insert `add` lines into `file` after line `at`
   *  (distinct per PR, so the SOURCE merges clean and only the ratchet can
   *  fight), run the hook's --auto-raise, and commit everything it wrote. */
  const pr = (name, file, add, at, from = "ship") => {
    git("checkout", "-q", "-b", name, from);
    const lines = fs.readFileSync(path.join(dir, file), "utf8").split("\n");
    lines.splice(at, 0, ...Array.from({ length: add }, (_, i) => `var ${name.replace(/\W/g, "_")}${i} = 1;`));
    fs.writeFileSync(path.join(dir, file), lines.join("\n"));
    tool("--auto-raise");
    git("add", "-A"); git("commit", "-qm", name);
    git("checkout", "-q", "ship");
  };
  /** `git merge-tree --write-tree a b`: the conflicted paths ([] = clean). */
  const conflicts = (a, b) => {
    const r = cp.spawnSync("git", ["merge-tree", "--write-tree", "--name-only", "--no-messages", a, b], { cwd: dir, encoding: "utf8" });
    return r.status === 0 ? [] : r.stdout.trim().split("\n").slice(1).filter(Boolean);
  };
  return { dir, git, tool, pr, conflicts };
}

test("two PRs auto-raising the SAME module's ceiling merge clean, in either order", (t) => {
  const r = repo();
  t.after(() => rmTemp(r.dir));
  r.pr("cursor/a-1111", "js/ui/hud.js", 7, 50);
  r.pr("cursor/b-2222", "js/ui/hud.js", 12, 150);
  assert.deepEqual(r.conflicts("cursor/a-1111", "cursor/b-2222"), [], "A and B both raised js/ui/hud.js — the measured #2231/#2242 shape (two PRs growing game.js)");
  // Land A on the tip, then B must still merge (the sync treadmill case).
  r.git("merge", "-q", "--no-ff", "-m", "land A", "cursor/a-1111");
  assert.deepEqual(r.conflicts("ship", "cursor/b-2222"), [], "B against a tip that already carries A");
  r.git("merge", "-q", "--no-ff", "-m", "land B", "cursor/b-2222");
  // The merged tree is under every effective ceiling, and not loose.
  const v = JSON.parse(r.tool("--json"));
  assert.equal(v.ok, true, `merged tip red: ${JSON.stringify(v.over.concat(v.loose))}`);
  const game = v.rows.filter((x) => x.file === "js/ui/hud.js");
  for (const x of game) assert.equal(x.ceiling, x.value, `${x.metric}: ceiling ${x.ceiling} tracks the merged value ${x.value} exactly`);
});

// #10949: a caller's APEX_RATCHET_BRANCH (sync-pr's floor run) must not name the fixture's fragment.
test("a caller's APEX_RATCHET_BRANCH never names the fixture's fragment", (t) => {
  const saved = process.env.APEX_RATCHET_BRANCH;
  process.env.APEX_RATCHET_BRANCH = "cursor/caller-pr-0000";
  t.after(() => { if (saved === undefined) delete process.env.APEX_RATCHET_BRANCH; else process.env.APEX_RATCHET_BRANCH = saved; });
  const r = repo();
  t.after(() => rmTemp(r.dir));
  r.pr("cursor/own-1234", "js/ui/hud.js", 7, 50);
  const frags = r.git("ls-tree", "-r", "--name-only", "cursor/own-1234", "tests/data/ratchets.d").split("\n").filter(Boolean);
  assert.deepEqual(frags.map((f) => path.basename(f)), ["cursor--own-1234.json"], "the fixture branch books its own fragment");
});

test("PRs raising different modules, and a tip that LOWERED one, never share a hunk", (t) => {
  const r = repo();
  t.after(() => rmTemp(r.dir));
  r.pr("cursor/c-3333", "js/agent/apex.js", 3, 180);
  r.pr("cursor/d-4444", "js/car/car3d.js", 5, 100);
  // The #2254/#2289 shape: the tip extracted lines out of apex.js (a lowered
  // ceiling) while an open PR grew it.
  r.git("checkout", "-q", "-b", "cursor/extract-5555", "ship");
  const apex = path.join(r.dir, "js/agent/apex.js");
  const kept = fs.readFileSync(apex, "utf8").split("\n");
  kept.splice(20, 100); // past the 60-line slack, so the hook LOWERS the ceiling
  fs.writeFileSync(apex, kept.join("\n"));
  r.tool("--auto-raise");
  r.git("add", "-A"); r.git("commit", "-qm", "extract");
  r.git("checkout", "-q", "ship");
  r.git("merge", "-q", "--no-ff", "-m", "land extract", "cursor/extract-5555");
  for (const [a, b] of [["cursor/c-3333", "cursor/d-4444"], ["ship", "cursor/c-3333"], ["ship", "cursor/d-4444"]])
    assert.deepEqual(r.conflicts(a, b), [], `${a} x ${b}`);
});

test("--fold sums the fragments into ratchets.json and deletes them, ceilings unchanged", (t) => {
  const r = repo();
  t.after(() => rmTemp(r.dir));
  r.pr("cursor/e-6666", "js/ui/hud.js", 4, 100);
  r.git("merge", "-q", "--no-ff", "-m", "land E", "cursor/e-6666");
  const before = JSON.parse(r.tool("--json")).rows.map((x) => `${x.file} ${x.metric} ${x.ceiling}`);
  assert.ok(fs.readdirSync(path.join(r.dir, "tests/data/ratchets.d")).some((f) => f.endsWith(".json")), "the raise went to a fragment");
  r.tool("--fold");
  const left = fs.existsSync(path.join(r.dir, "tests/data/ratchets.d"))
    ? fs.readdirSync(path.join(r.dir, "tests/data/ratchets.d")).filter((f) => f.endsWith(".json")) : [];
  assert.deepEqual(left, [], "fold deletes every fragment");
  assert.deepEqual(JSON.parse(r.tool("--json")).rows.map((x) => `${x.file} ${x.metric} ${x.ceiling}`), before);
});

// #2449 P2 (2026-10-16): the commit hook's raise was already a delta, but the
// DELIBERATE form (`--update`, after an extraction or a reasoned raise) still
// rewrote absolutes into ratchets.json, so 28 of 71 conflicted syncs that day
// fought on that file ("ratchets re-snapped once"). On a topic branch it now
// writes the branch's own fragment, whichever way the number moves.
const slim = (r, name, file, drop, from = "ship", at = 20) => {
  r.git("checkout", "-q", "-b", name, from);
  const f = path.join(r.dir, file);
  const lines = fs.readFileSync(f, "utf8").split("\n");
  lines.splice(at, drop);
  fs.writeFileSync(f, lines.join("\n"));
};
const commitAll = (r, msg) => { r.git("add", "-A"); r.git("commit", "-qm", msg); r.git("checkout", "-q", "ship"); };

test("--update on a topic branch writes a ratchets.d delta and leaves ratchets.json alone", (t) => {
  const r = repo();
  t.after(() => rmTemp(r.dir));
  const base = fs.readFileSync(path.join(r.dir, "tests/data/ratchets.json"), "utf8");
  slim(r, "cursor/lower-7777", "js/ui/hud.js", 30);
  const out = r.tool("--update");
  assert.equal(fs.readFileSync(path.join(r.dir, "tests/data/ratchets.json"), "utf8"), base, "ratchets.json untouched");
  const frag = JSON.parse(fs.readFileSync(path.join(r.dir, "tests/data", "ratchets.d", "cursor--lower-7777.json"), "utf8"));
  assert.equal(frag.files["js/ui/hud.js"].lines, -30, "the lowering is a negative delta");
  assert.match(out, /cursor--lower-7777\.json/, "the receipt names the fragment");
  const v = JSON.parse(r.tool("--json"));
  assert.equal(v.ok, true);
  for (const x of v.rows.filter((x) => x.file === "js/ui/hud.js")) assert.equal(x.ceiling, x.value);
});

test("two branches that each --update the SAME ceiling merge clean and sum", (t) => {
  const r = repo();
  t.after(() => rmTemp(r.dir));
  slim(r, "cursor/x-8888", "js/ui/hud.js", 30); r.tool("--update"); commitAll(r, "x");
  slim(r, "cursor/y-9999", "js/ui/hud.js", 40, "ship", 120); r.tool("--update"); commitAll(r, "y");
  assert.deepEqual(r.conflicts("cursor/x-8888", "cursor/y-9999"), [], "old behaviour: both rewrote the same absolute line");
  assert.deepEqual(r.conflicts("ship", "cursor/y-9999"), []);
});

test("--update --absolute snaps ratchets.json in place; a detached HEAD does too", (t) => {
  const r = repo();
  t.after(() => rmTemp(r.dir));
  const lines = () => JSON.parse(r.tool("--json")).rows.find((x) => x.file === "js/ui/hud.js" && x.metric === "lines");
  slim(r, "cursor/abs-aaaa", "js/ui/hud.js", 30);
  r.tool("--update", "--absolute");
  assert.equal(JSON.parse(fs.readFileSync(path.join(r.dir, "tests/data/ratchets.json"), "utf8")).files["js/ui/hud.js"].lines, 171);
  assert.equal(fs.existsSync(path.join(r.dir, "tests/data/ratchets.d")), false, "no fragment");
  r.git("add", "-A"); r.git("commit", "-qm", "abs");
  r.git("checkout", "-q", "--detach");
  fs.writeFileSync(path.join(r.dir, "js/ui/hud.js"), fs.readFileSync(path.join(r.dir, "js/ui/hud.js"), "utf8").split("\n").slice(0, 140).join("\n"));
  r.tool("--update");
  assert.equal(JSON.parse(fs.readFileSync(path.join(r.dir, "tests/data/ratchets.json"), "utf8")).files["js/ui/hud.js"].lines, 140);
  assert.equal(lines().ceiling, 140);
});

// #2337: a deliberate tree-metric raise (`--update --fragment --reason`) lands as the branch's own
// delta, so two PRs that both add bare catches (the cssClasses shape) never share a ratchets.json hunk.
test("two PRs raising the same TREE metric as fragments merge clean in either order, leaving ratchets.json alone", (t) => {
  const r = repo();
  t.after(() => rmTemp(r.dir));
  const write = (rel, text) => { fs.mkdirSync(path.dirname(path.join(r.dir, rel)), { recursive: true }); fs.writeFileSync(path.join(r.dir, rel), text); };
  for (const rel of ["tools/check/tree-counts.mjs", "tools/check/boot-wall.mjs", "tools/lib/cli-args.mjs", "tools/lib/generated-paths.mjs", "tools/lib/js-strip.mjs", "tools/lib/is-main.mjs", "tools/lib/walk-source.mjs", "tools/lib/css-source.mjs"]) write(rel, fs.readFileSync(path.join(ROOT, rel), "utf8"));
  const cur = JSON.parse(fs.readFileSync(path.join(r.dir, "tests/data/ratchets.json"), "utf8"));
  write("tests/data/ratchets.json", JSON.stringify({ ...cur, tree: { bareCatches: 0 } }));
  r.tool("--update", "--absolute");
  r.git("add", "-A"); r.git("commit", "-qm", "tree metric");
  const prTree = (name, file, at, n) => {
    r.git("checkout", "-q", "-b", name, "ship");
    const lines = fs.readFileSync(path.join(r.dir, file), "utf8").split("\n");
    lines.splice(at, 0, ...Array.from({ length: n }, (_, i) => `try { x(); } catch (e) {} // ${name}${i}`.replace("catch (e) {} //", "catch (e) {}\n//")));
    fs.writeFileSync(path.join(r.dir, file), lines.join("\n"));
    assert.throws(() => r.tool("--auto-raise"),
      (e) => /OVER\s+\(tree\) bareCatches/.test(String(e.stdout)) && /tree-wide metric is shrink-only/.test(String(e.stdout)),
      "the auto path never raises a tree metric, and names why");
    assert.throws(() => r.tool("--update", "--fragment"), /reason/, "a deliberate raise names its reason");
    r.tool("--update", "--fragment", "--reason=fixture: adds bare catches");
    r.git("add", "-A"); r.git("commit", "-qm", name);
    const touched = r.git("diff", "--name-only", "ship", name).split("\n");
    assert.ok(!touched.includes("tests/data/ratchets.json"), `ratchets.json untouched: ${touched}`);
    assert.ok(touched.some((f) => f.startsWith("tests/data/ratchets.d/")), "the delta lands as a fragment");
    r.git("checkout", "-q", "ship");
  };
  prTree("cursor/t-1111", "js/ui/hud.js", 50, 2);
  prTree("cursor/t-2222", "js/car/car3d.js", 60, 3);
  assert.deepEqual(r.conflicts("cursor/t-1111", "cursor/t-2222"), []);
  r.git("merge", "-q", "--no-ff", "-m", "land 1", "cursor/t-1111");
  assert.deepEqual(r.conflicts("ship", "cursor/t-2222"), []);
  r.git("merge", "-q", "--no-ff", "-m", "land 2", "cursor/t-2222");
  const v = JSON.parse(r.tool("--json"));
  assert.equal(v.ok, true, JSON.stringify(v.over));
  const row = v.rows.find((x) => x.tree && x.metric === "bareCatches");
  assert.equal(row.value, 5);
  assert.equal(row.ceiling, 5, "the merged tip's effective tree ceiling is the sum of both deltas");
  r.tool("--fold");
  assert.equal(JSON.parse(r.tool("--json")).rows.find((x) => x.tree && x.metric === "bareCatches").ceiling, 5, "fold keeps the tree ceiling");
});

// #2583: a delta lowered every ratcheted file, touched or not, so sibling PRs
// double-lowered shared ceilings. Only files the branch changed may be lowered.
test("--update on a topic branch lowers only files the branch changed", (t) => {
  const r = repo();
  t.after(() => rmTemp(r.dir));
  // Headroom the branch did not create: the tip shrank apex.js past its ceiling.
  const apex = path.join(r.dir, "js/agent/apex.js");
  fs.writeFileSync(apex, fs.readFileSync(apex, "utf8").split("\n").slice(0, 150).join("\n") + "\n");
  r.git("add", "-A"); r.git("commit", "-qm", "tip shrinks apex");
  r.git("checkout", "-q", "-b", "cursor/sib-1111");
  const f = path.join(r.dir, "js/ui/hud.js");
  fs.writeFileSync(f, fs.readFileSync(f, "utf8").split("\n").slice(0, 170).join("\n") + "\n");
  r.tool("--update");
  const frag = JSON.parse(fs.readFileSync(path.join(r.dir, "tests/data", "ratchets.d", "cursor--sib-1111.json"), "utf8"));
  assert.ok(frag.files["js/ui/hud.js"], "the touched file is lowered");
  assert.equal(frag.files["js/agent/apex.js"], undefined, "an untouched file is not");
});
