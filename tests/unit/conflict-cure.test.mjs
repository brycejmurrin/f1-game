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
import { parseConflicts, unionHunk, cureConflictText, renumberDecisions, rewriteCitations, resolveText, planConflictCures, cureReport, issueOfBranch, LAST_NUMBERED } from "../../tools/ci/lib/conflict-hunks.mjs";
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

// ── tools/ci/lib/conflict-hunks.mjs: sync-pr's hand-file cures (retro #13082 C-R10), one test per shape ──

// Fixture paths and D-ids are built from parts: the docs-integrity and knowledge-retention guards read literals as
// real paths and real ledger citations.
const at = (...parts) => parts.join("/");
const D = (n) => `D-${n}`;
// An issue-keyed id, built so the ledger test does not read a fixture id as a real citation.
const K = (n) => `D-${"#"}${n}`;
const D3 = (ours, base, theirs) => ["<<<<<<< HEAD", ...ours, "||||||| base", ...base, "=======", ...theirs, ">>>>>>> origin/tip"].join("\n");

test("parseConflicts reads diff3 hunks and refuses an unterminated one", () => {
  const p = parseConflicts(`a\n${D3(["o"], ["b"], ["t"])}\nz\n`);
  assert.equal(p.parts.length, 3);
  assert.deepEqual(p.parts[1], { line: 2, ours: ["o"], base: ["b"], theirs: ["t"] });
  assert.equal(parseConflicts("<<<<<<< HEAD\nx\n=======\n").error, "unterminated conflict at line 1");
});

test("union: an appended test list keeps the tip's entry then the branch's, with list commas fixed (JSON tail)", () => {
  const text = `{\n  "files": [\n${D3(['    "a.test.mjs",', '    "mine.test.mjs"'], ['    "a.test.mjs"'], ['    "a.test.mjs",', '    "tip.test.mjs"'])}\n  ]\n}\n`;
  const r = cureConflictText(at("tests", "data", "list.json"), text);
  assert.deepEqual(r.hand, []);
  assert.deepEqual(JSON.parse(r.text).files, ["a.test.mjs", "tip.test.mjs", "mine.test.mjs"]);
  assert.deepEqual(r.cures.map((c) => c.shape), ["union"]);
  // A JS array with trailing commas: pure insertions, nothing to re-comma.
  const js = cureConflictText(at("tools", "x.mjs"), `const L = [\n${D3(['  "b",'], [], ['  "c",'])}\n];\n`);
  assert.equal(js.text, 'const L = [\n  "c",\n  "b",\n];\n');
});

// #13850: two PRs each append a test at the end of one file. The cure wrote `});,` and dropped the branch's `});`.
const block = (title, n) => ["", `test("${title}", () => {`, `  const x = [${n}, 2];`, "  assert.deepEqual(x, [", `    ${n},`, "    2,", "  ]);", "});"];
const HEAD_LINE = "const test = (n, f) => f(), assert = { deepEqual() {} };";
const parses = (text) => assert.doesNotThrow(() => new Function(text), `does not parse:\n${text}`);

test("union: test blocks both sides appended at the end of a file stay whole, with no added comma (#13850)", () => {
  const f = at("tests", "unit", "x.test.mjs");
  const want = [HEAD_LINE, ...block("tip", 1), ...block("mine", 3), ""].join("\n");
  const r = cureConflictText(f, `${HEAD_LINE}\n${D3(block("mine", 3), [], block("tip", 1))}\n`);
  assert.deepEqual(r.hand, []);
  assert.equal(r.text, want, "both blocks byte-identical (so no `;,`), the tip's first");
  parses(r.text);
  // One-line statements beside a comma-ended line are no list either.
  const flat = cureConflictText(f, D3(["const a = 1;", "const b = 2;"], [], ["f(1,", "2);"]));
  assert.equal(flat.text, "f(1,\n2);\nconst a = 1;\nconst b = 2;");
  const once = cureConflictText(f, D3(block("same", 1), [], block("same", 1)));
  assert.equal(once.text, block("same", 1).join("\n"), "identical blocks once");
});

test("resolveText union fallback: appended blocks stay whole without a diff3 base (#13850)", () => {
  const text = [HEAD_LINE, "<<<<<<< HEAD", ...block("mine", 3), "=======", ...block("tip", 1), ">>>>>>> tip", ""].join("\n");
  const r = resolveText(text, "union", at("tests", "unit", "x.test.mjs"));
  assert.equal(r.text, [HEAD_LINE, ...block("tip", 1), ...block("mine", 3), ""].join("\n"));
  parses(r.text);
});

test("union refuses two blocks with the same opening line, in the cure and in the fallback (#13850)", () => {
  const f = at("tests", "unit", "x.test.mjs");
  const text = D3([...block("own", 9), ...block("same", 3)], [], block("same", 1));
  const r = cureConflictText(f, text);
  assert.equal(r.hand[0].why, 'both sides added a block opening with "test("same", () => {"');
  assert.equal(r.text, text, "the markers stay for the hand merge");
  assert.equal(resolveText(text, "union", f).error, 'line 1: both sides added a block opening with "test("same", () => {": a hand merge');
  assert.equal(resolveText(text.replace(/\|{7} base\n/, ""), "union", f).text, undefined, "no base section: refused too");
});

test("union: multi-line list items keep their inner lines and get only the comma between them (#13850)", () => {
  const item = (n, end = "") => ["  {", `    n: ${n}`, `  }${end}`];
  const r = cureConflictText(at("tools", "x.mjs"), `return [\n${D3([...item(0, ","), ...item(2)], item(0), [...item(0, ","), ...item(1)])}\n];\n`);
  // Both items open with `{`, so this is a hand merge, not a guess.
  assert.equal(r.hand[0].why, 'both sides added a block opening with "{"');
  const named = (n, end = "") => [`  f(${n}, {`, `    n: ${n}`, `  })${end}`];
  const k = cureConflictText(at("tools", "x.mjs"), `const f = (n) => n;\nreturn [\n${D3([...named(0, ","), ...named(2)], named(0), [...named(0, ","), ...named(1)])}\n];\n`);
  assert.deepEqual(k.hand, []);
  assert.deepEqual(new Function(k.text)(), [0, 1, 2]);
});

test("union: docs and changelog lines appended by both sides keep both; a line both added once", () => {
  const r = cureConflictText(at("docs", "notes", "X.md"), `# h\n${D3(["- shared", "- mine"], [], ["- shared", "- tip, with a comma,"])}\n`);
  assert.equal(r.text, "# h\n- shared\n- tip, with a comma,\n- mine\n", "prose commas untouched, the shared line once");
});

test("union refuses: a side edited a base line, no diff3 base, the same key added twice, product code", () => {
  assert.equal(unionHunk({ ours: ["x2"], base: ["x"], theirs: ["x", "y"] }).why, "the branch edited or removed lines here, not only added");
  assert.equal(unionHunk({ ours: ["a"], base: null, theirs: ["b"] }).why, "no diff3 base section (merge with -c merge.conflictStyle=diff3)");
  assert.equal(unionHunk({ ours: ['  "k": 1,'], base: [], theirs: ['  "k": 2,'] }, { list: true }).why, 'both sides added "k" with different text');
  assert.equal(unionHunk({ ours: ["| x | mine |"], base: [], theirs: ["| x | tip |"] }, { md: true }).why, 'both sides added "x" with different text');
  const js = cureConflictText(at("js", "x.js"), D3(["a();"], [], ["b();"]));
  assert.equal(js.hand[0].why, "product code (js/, css/, index.html, sw.js): a hand merge");
  assert.equal(js.text, D3(["a();"], [], ["b();"]), "a hand file keeps its markers");
  const bad = cureConflictText(at("tests", "data", "x.json"), `{\n${D3(['  "a": 1'], [], ['  "b": 2'])}\n}\n`);
  assert.equal(bad.hand[0].why.split(" (")[0], "the union is not valid JSON", "two keys with no comma between them is caught by the parse check");
});

test("decision (E1, #13426): past the last numbered id a clashing row takes D-#<issue>; issue-keyed rows union", () => {
  assert.equal(LAST_NUMBERED, 92);
  const head = `| id | date |\n|---|---|\n| ${D("091")} | old |`;
  // The tip landed the last numbered id and the branch also wrote that id (+ a second row) before the rule.
  const text = `${head}\n${D3([`| ${D("092")} | mine | see ${D("092")} |`, `| ${D("093")} | mine 2 |`], [], [`| ${D("092")} | tip |`, `| ${K("13300")} | tip keyed |`])}\n`;
  const r = cureConflictText("docs/DECISIONS.md", text, { issue: 13328 });
  assert.deepEqual(r.hand, []);
  assert.equal(r.text, `${head}\n| ${D("092")} | tip |\n| ${K("13300")} | tip keyed |\n| ${K("13328")} | mine | see ${K("13328")} |\n| ${K("13328b")} | mine 2 |\n`);
  assert.deepEqual(r.renumbered, [{ from: D("092"), to: K("13328") }, { from: D("093"), to: K("13328b") }]);
  const taken = cureConflictText("docs/DECISIONS.md", `${head}\n${D3([`| ${D("092")} | mine |`], [], [`| ${D("092")} | tip |`, `| ${K("13328")} | tip took it |`])}\n`, { issue: 13328 });
  assert.deepEqual(taken.renumbered, [{ from: D("092"), to: K("13328b") }], "a suffix past one the tip already holds");
  const legacy = cureConflictText("docs/DECISIONS.md", `| ${D("089")} | old |\n${D3([`| ${D("090")} | mine |`], [], [`| ${D("090")} | tip |`])}\n`, { issue: 13328 });
  assert.deepEqual(legacy.renumbered, [{ from: D("090"), to: D("091") }], "a replay inside the numbered range stays numbered");
  const keyed = cureConflictText("docs/DECISIONS.md", `${head}\n${D3([`| ${K("13400")} | mine |`], [], [`| ${K("13399")} | tip |`])}\n`, { issue: 13400 });
  assert.deepEqual([keyed.hand, keyed.renumbered], [[], []], "two issue-keyed rows never clash: a plain union");
  assert.equal(keyed.text, `${head}\n| ${K("13399")} | tip |\n| ${K("13400")} | mine |\n`);
  const c = rewriteCitations(`tip cites ${D("092")}\nmine cites ${D("092")}\n`, [`mine cites ${D("092")}`], r.renumbered);
  assert.equal(c.text, `tip cites ${D("092")}\nmine cites ${K("13328")}\n`);
  assert.deepEqual(["claude/phone-commands-13328", "cursor/x-y-9001", "claude/f1-game-project-26h3ng", ""].map(issueOfBranch), [13328, 9001, null, null]);
});

test("decision: the branch's new D-rows renumber past the tip's, its own citations follow, the tip's stand", () => {
  const head = `| id | date |\n|---|---|\n| ${D(99)} | old |`;
  const text = `${head}\n${D3([`| ${D(100)} | mine | see ${D(100)} |`, `| ${D(101)} | mine 2 |`], [], [`| ${D(100)} | tip |`])}\n`;
  const r = cureConflictText("docs/DECISIONS.md", text);
  assert.deepEqual(r.hand, []);
  assert.equal(r.text, `${head}\n| ${D(100)} | tip |\n| ${D(101)} | mine | see ${D(101)} |\n| ${D(102)} | mine 2 |\n`);
  assert.deepEqual(r.renumbered, [{ from: D(100), to: D(101) }, { from: D(101), to: D(102) }]);
  assert.deepEqual(r.cures.map((c) => c.shape), ["decision"]);
  assert.deepEqual(renumberDecisions(parseConflicts(`${head}\n${D3([`| ${D(100)} | x |`], [], [])}`).parts).renumbered, [], "no clash, no renumber");
  const mine = `mine cites ${D(100)} (${D(1000)} untouched)`;
  const c = rewriteCitations(`tip cites ${D(100)}\n${mine}\n`, [mine], r.renumbered);
  assert.equal(c.text, `tip cites ${D(100)}\nmine cites ${D(101)} (${D(1000)} untouched)\n`);
  assert.equal(c.changed, 1);
});

test("generated: a hunk inside a @gen / GENERATED block or a generator-owned doc takes the tip's side and asks for npm run gen", () => {
  const block = `<!-- @gen-arch:modules -->\n${D3(["| a | mine |"], ["| a |"], ["| a | tip |"])}\n<!-- /@gen-arch:modules -->\nhand\n`;
  const r = cureConflictText("docs/ARCHITECTURE.md", block);
  assert.deepEqual(r.hand, []);
  assert.equal(r.regen, true);
  assert.equal(r.text, "<!-- @gen-arch:modules -->\n| a | tip |\n<!-- /@gen-arch:modules -->\nhand\n");
  const g = cureConflictText(at("docs", "X.md"), `<!-- GENERATED: t -->\n${D3(["m"], ["b"], ["t"])}\n<!-- /GENERATED -->\n${D3(["m2"], ["b2"], ["t2"])}\n`);
  assert.equal(g.hand.length, 1, "the hunk after the block closes is a hand edit");
  const whole = cureConflictText("docs/AGENT-SURFACE.md", D3(["m"], ["b"], ["t"]), { wholeGenerated: true });
  assert.equal(whole.text, "t");
  assert.deepEqual(whole.cures.map((c) => c.shape), ["generated-file"]);
});

test("planConflictCures sorts deploy-owned, cured and hand files; cureReport names each", () => {
  const plan = planConflictCures([
    { path: "package.json", text: "x" },
    { path: at("docs", "a.md"), text: D3(["- a"], [], ["- b"]) },
    { path: at("js", "x.js"), text: D3(["a"], [], ["b"]) },
    { path: "gone.md", text: null },
  ], { deployCureable: (p) => p === "package.json" });
  assert.deepEqual(plan.deploy, ["package.json"]);
  assert.deepEqual(plan.cured.map((c) => c.path), [at("docs", "a.md")]);
  assert.deepEqual(plan.hand.map((h) => h.path), [at("js", "x.js"), "gone.md"]);
  const lines = cureReport(plan);
  assert.ok(lines.some((l) => l === `cured ${at("docs", "a.md")} (1 hunk: union)`));
  assert.ok(lines.some((l) => l.startsWith(`HAND ${at("js", "x.js")} — line 1: product code`)));
  assert.ok(lines.some((l) => l.startsWith("HAND gone.md — not a content conflict")));
});

test("resolveText --resolve: ours, theirs, and union (additions-only union, else tip then branch)", () => {
  const t = `a\n${D3(["o1", "same"], ["b"], ["same", "t1"])}\nz`;
  assert.equal(resolveText(t, "ours").text, "a\no1\nsame\nz");
  assert.equal(resolveText(t, "theirs").text, "a\nsame\nt1\nz");
  assert.equal(resolveText(t, "union").text, "a\nsame\nt1\no1\nz");
  assert.equal(resolveText(t, "union").hunks, 1);
  assert.equal(resolveText(t, "mine").error, "--resolve takes ours|theirs|union");
});
