// conflict-cure.test.mjs — deploy.mjs's / sync-pr.mjs's cure of a conflicted
// index.html and package.json keeps BOTH sides' hand edits (ledger L13, 2026-10-09).
//
// The cure used to `checkout --theirs index.html` and `--ours package.json`,
// which threw the other side's non-conflicting hand edits away (a DOM element, a
// dependency) and then regenerated only the generated parts. The pure halves
// live in tools/lib/conflict-cure.mjs; the real-git test below builds an actual
// conflicted merge and feeds the resolvers what git hands them.
//
// Run: node --test tests/unit/conflict-cure.test.mjs   (npm run test:tooling-fast)
import "../helpers/git-fixture-env.mjs"; // FIRST: scrubs the GIT_DIR & co. a git hook exports (#1807)
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { resolveGenBlocks, mergeJson3, mergePackageJson, pathListsFromSource, planTipCures, mergeGroupsJson, mergeStringList3 } from "../../tools/lib/conflict-cure.mjs";
import * as generatedPaths from "../../tools/lib/generated-paths.mjs";
import { mkTmpDir } from "../helpers/tmp-dir.mjs";

const SHELL = (scripts, extra = "", after = "") => `<head>
<!-- @gen-shell:scripts -->
${scripts}
<!-- /@gen-shell:scripts -->
</head>
<body>
${extra}<p>hand</p>
<p>keep</p>
<p>keep</p>
<p>keep</p>
${after}
</body>
`;

test("resolveGenBlocks collapses a hunk inside a @gen-shell span and keeps everything else", () => {
  const text = SHELL("<<<<<<< HEAD\n<script src=a.js></script>\n=======\n<script src=b.js></script>\n>>>>>>> origin/ship");
  const r = resolveGenBlocks(text);
  assert.deepEqual(r.unresolved, []);
  assert.equal(r.text, SHELL("<script src=a.js></script>"));
  assert.doesNotMatch(r.text, /<<<<<<<|>>>>>>>/);
});

test("a hunk in hand-written markup, or one that touches a span marker, is NOT resolved", () => {
  const outside = SHELL("<script src=a.js></script>").replace("<p>hand</p>", "<<<<<<< HEAD\n<p>ours</p>\n=======\n<p>theirs</p>\n>>>>>>> origin/ship");
  const r = resolveGenBlocks(outside);
  assert.equal(r.unresolved.length, 1, "hand-written DOM conflicts stop the cure");
  assert.match(r.text, /<<<<<<< HEAD/, "the markers stay for a human");
  const atEdge = "<!-- @gen-shell:css -->\n<<<<<<< HEAD\nx\n<!-- /@gen-shell:css -->\n=======\ny\n>>>>>>> t\n";
  assert.equal(resolveGenBlocks(atEdge).unresolved.length, 1, "a hunk spanning a close marker is not inside the block");
  // the title-art block uses the `@gen-shell:/name` spelling for its close
  const art = "<!-- @gen-shell:title-art -->\n<<<<<<< HEAD\na\n=======\nb\n>>>>>>> t\n<!-- @gen-shell:/title-art -->\n<<<<<<< HEAD\nq\n=======\nr\n>>>>>>> t\n";
  const ra = resolveGenBlocks(art);
  assert.deepEqual(ra.unresolved, [8], "the title-art block resolves, the hunk after its close does not");
  assert.match(ra.text, /^<!-- @gen-shell:title-art -->\na\n<!-- @gen-shell:\/title-art -->\n/);
});

test("mergeJson3 keeps a dependency one side added, a deletion the other left alone, and flags a real clash", () => {
  const base = { scripts: { start: "a", "test:x": "1" }, devDependencies: { a: "1", c: "1" } };
  const ours = { scripts: { start: "a", "test:x": "2", build: "b" }, devDependencies: { a: "1", c: "1" } };
  const theirs = { scripts: { start: "a", "test:x": "3" }, devDependencies: { a: "1", b: "1", c: "1" }, engines: { node: ">=22" } };
  const r = mergeJson3(base, ours, theirs);
  assert.deepEqual(r.conflicts, [], "a test script differing on both sides is the generator's to rewrite");
  assert.equal(r.merged.scripts.build, "b", "our script survives");
  assert.deepEqual(Object.keys(r.merged.devDependencies), ["a", "b", "c"], "their dependency joins, still sorted");
  assert.deepEqual(r.merged.engines, { node: ">=22" });
  assert.equal(r.merged.scripts["test:x"], "2", "ours kept for the generator to overwrite");
  const gone = mergeJson3({ x: 1, y: 2 }, { x: 1 }, { x: 1, y: 2, z: 3 });
  assert.deepEqual(gone.merged, { x: 1, z: 3 }, "deleted by one side, untouched by the other: stays deleted");
  const clash = mergeJson3({ dependencies: { a: "1" }, name: "n" }, { dependencies: { a: "2" }, name: "n" }, { dependencies: { a: "3" }, name: "n" });
  assert.deepEqual(clash.conflicts, ["dependencies.a"]);
  assert.deepEqual(mergeJson3({}, { k: 1 }, { k: 2 }).conflicts, ["k"], "add/add of different values");
});

test("a real conflicted merge: hand edits on both sides survive the cure", () => {
  const dir = mkTmpDir("apex-cure-");
  const g = (...a) => execFileSync("git", a, { cwd: dir, encoding: "utf8", stdio: "pipe" });
  const write = (f, s) => fs.writeFileSync(path.join(dir, f), s);
  const pkg = (o) => JSON.stringify(o, null, 2) + "\n";
  try {
    g("init", "-q", "-b", "base"); g("config", "user.email", "t@t"); g("config", "user.name", "t");
    write("index.html", SHELL("<script src=base.js></script>\n<script src=z.js></script>"));
    write("package.json", pkg({ name: "x", scripts: { "test:x": "node --test", start: "s" }, devDependencies: { a: "1" } }));
    g("add", "-A"); g("commit", "-qm", "base");
    // THEIRS (the deploy tip): a new script tag in the block, a DOM element, a dependency, a test script.
    g("checkout", "-q", "-b", "tip");
    write("index.html", SHELL("<script src=base.js></script>\n<script src=tip.js></script>\n<script src=z.js></script>", "", "<div id=tip-panel></div>\n"));
    write("package.json", pkg({ name: "x", scripts: { "test:x": "node --test tip", start: "s" }, devDependencies: { a: "1", tip: "1" } }));
    g("commit", "-qam", "tip");
    // OURS (the PR): its own script tag at the same place, its own DOM element, a script, a dependency.
    g("checkout", "-q", "-b", "ours", "base");
    write("index.html", SHELL("<script src=base.js></script>\n<script src=ours.js></script>\n<script src=z.js></script>", "<div id=ours-panel></div>\n"));
    write("package.json", pkg({ name: "x", scripts: { "test:x": "node --test ours", start: "s", lint: "l" }, devDependencies: { a: "1", ours: "1" } }));
    g("commit", "-qam", "ours");
    assert.throws(() => g("merge", "--no-edit", "tip"), "the merge conflicts");
    g("checkout", "--merge", "--", "index.html");
    const shell = resolveGenBlocks(fs.readFileSync(path.join(dir, "index.html"), "utf8"));
    assert.deepEqual(shell.unresolved, [], "the only conflict is in the generated block");
    assert.match(shell.text, /ours-panel/, "OUR hand-written element survives");
    assert.match(shell.text, /tip-panel/, "THEIR hand-written element survives (the old --theirs kept only this one)");
    assert.doesNotMatch(shell.text, /<<<<<<<|>>>>>>>/);
    const stage = (n) => { try { return g("show", `:${n}:package.json`); } catch { return ""; } };
    const m = mergePackageJson(stage(1), stage(2), stage(3));
    assert.deepEqual(m.conflicts, []);
    const merged = JSON.parse(m.text);
    assert.equal(merged.scripts.lint, "l", "OUR non-test script survives (the old --ours kept only this side)");
    assert.deepEqual(Object.keys(merged.devDependencies), ["a", "ours", "tip"], "THEIR dependency is not dropped");
    assert.ok(m.text.endsWith("}\n"));
    // What the replaced cure did, on this same conflict: each wholesale side lost the other's edit.
    g("checkout", "--theirs", "--", "index.html");
    assert.doesNotMatch(fs.readFileSync(path.join(dir, "index.html"), "utf8"), /ours-panel/, "--theirs dropped our element");
    g("checkout", "--ours", "--", "package.json");
    assert.doesNotMatch(fs.readFileSync(path.join(dir, "package.json"), "utf8"), /"tip"/, "--ours dropped their dependency");
  } finally {
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
});

test("pathListsFromSource reads generated-paths.mjs's four lists from its source text, as the module exports them", () => {
  const text = fs.readFileSync(new URL("../../tools/lib/generated-paths.mjs", import.meta.url), "utf8");
  const got = pathListsFromSource(text);
  for (const name of ["GENERATED_PATHS", "BUILT_PATHS", "ON_DEMAND_PATHS", "RETIRED_PATHS"])
    assert.deepEqual(got[name], [...generatedPaths[name]], name);
  assert.deepEqual(pathListsFromSource("nothing here").BUILT_PATHS, [], "a list it cannot find is empty");
});

test("planTipCures: the tip's new BUILT deletion and GENERATED copy; nothing the branch already cures or authors", () => {
  const roster = ["js", "roster.js"].join("/"), gen = ["docs", "new-index.json"].join("/"), hand = ["js", "car", "parts.js"].join("/");
  const tip = { BUILT_PATHS: [roster], RETIRED_PATHS: ["old.md"], GENERATED_PATHS: [gen, "package.json", "tools/README.md"] };
  const local = { BUILT_PATHS: [], RETIRED_PATHS: ["old.md"], GENERATED_PATHS: ["package.json", "tools/README.md"] };
  const tracks = new Set([gen, "package.json", "tools/README.md", hand]);
  const r = planTipCures({ conflicted: [roster, gen, "old.md", "package.json", "tools/README.md", hand], tip, local, tipTracks: (f) => tracks.has(f) });
  assert.deepEqual(r.remove, [roster], "the deletion the branch's own list does not know yet; old.md the branch already cures");
  assert.deepEqual(r.takeTip, [gen], "package.json is partly authored and tools/README.md is already cured locally");
  assert.deepEqual(planTipCures({ conflicted: [roster], tip, local, tipTracks: () => true }).remove, [],
    "a path the tip still tracks is not a deletion to take");
  assert.deepEqual(planTipCures({ conflicted: [hand], tip, local, tipTracks: () => true }), { remove: [], takeTip: [] }, "an authored file is never cured");
});

// tests/groups.json by key (#9590, from #9570 row 8): two PRs each adding a member to one group, one also adding a
// group, conflicted on adjacent lines and were cured by hand 5 times.
const GROUPS = (groups, extra = {}) => JSON.stringify({ "//": ["note"], toolingFast: ["a.test.mjs"], groups, ...extra }, null, 2) + "\n";
const G_BASE = GROUPS({ "test:a": { kind: "node", files: ["a1.spec", "a3.spec"] }, "test:b": { kind: "node", files: ["b.spec"] } });
const G_OURS = GROUPS({ "test:a": { kind: "node", files: ["a1.spec", "a2.spec", "a3.spec"] }, "test:b": { kind: "node", files: ["b.spec"] } });
const G_THEIRS = GROUPS({ "test:a": { kind: "node", files: ["a1.spec", "a3.spec", "a4.spec"] }, "test:b": { kind: "node", files: ["b.spec"] }, "test:c": { kind: "node", files: ["c.spec"] } });

test("mergeGroupsJson: both sides' members of one group, and the group one side added, in the file's format", () => {
  const m = mergeGroupsJson(G_BASE, G_OURS, G_THEIRS);
  assert.equal(m.error, undefined);
  assert.deepEqual(m.conflicts, []);
  assert.equal(m.text, GROUPS({
    "test:a": { kind: "node", files: ["a1.spec", "a2.spec", "a3.spec", "a4.spec"] },
    "test:b": { kind: "node", files: ["b.spec"] },
    "test:c": { kind: "node", files: ["c.spec"] },
  }));
  assert.equal(mergeGroupsJson(G_BASE, G_THEIRS, G_OURS).text, m.text, "the same union whichever side is ours");
});

test("mergeGroupsJson stops on a malformed side and on a field edited differently on both sides", () => {
  const bad = [
    [G_BASE, G_OURS, G_THEIRS.replace("test:c", "test:c\","), "theirs"],          // a stray quote: does not parse
    [G_BASE, "<<<<<<< HEAD\n", G_THEIRS, "ours"],                                  // conflict markers left in
    [G_BASE, JSON.stringify({ toolingFast: [] }), G_THEIRS, "ours"],                // parses, but no groups object
  ];
  for (const [b, o, t, side] of bad) {
    const r = mergeGroupsJson(b, o, t);
    assert.equal(r.side, side);
    assert.equal(r.text, undefined, "no merged text to write");
  }
  const kind = (k) => G_BASE.replace('"kind": "node",\n      "files": [\n        "b.spec', `"kind": "${k}",\n      "files": [\n        "b.spec`);
  assert.deepEqual(mergeGroupsJson(G_BASE, kind("browser"), kind("vm")).conflicts, ["groups.test:b.kind"]);
});

test("mergeStringList3: removals from either side go, additions keep their place, sorted lists stay sorted", () => {
  assert.deepEqual(mergeStringList3(["a", "b", "c"], ["a", "c"], ["a", "b", "c", "d"]), ["a", "c", "d"]);
  assert.deepEqual(mergeStringList3(["z", "a"], ["z", "o", "a"], ["z", "a", "t"]), ["z", "o", "a", "t"], "unsorted: theirs lands after its predecessor");
  assert.deepEqual(mergeStringList3([], ["x"], ["w"]), ["w", "x"]);
});
