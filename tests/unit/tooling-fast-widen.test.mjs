// tooling-fast-widen — what a `--changed` floor routes instead of widening to the whole suite (friction retro
// 2026-12-08 r2, R1-1 leftovers: "WIDENED: tests/helpers/fake-g.mjs forces full suite"; "tests/groups.json changed
// beyond added or moved file entries (1222 files)"; an agent-surface file under .codex/ or .agents/ unpinned).
// A shared helper routes to the tests that import it (a bounded reverse import closure), a rows-only groups.json
// edit to the tests that read groups.json plus the moved rows, and the agent-surface paths are now pinnable.
import "../helpers/git-fixture-env.mjs"; // FIRST: scrubs the GIT_DIR & co. a git hook exports (#1807)
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { mkTmpDir } from "../helpers/tmp-dir.mjs";
import { helperRoute, groupsRowDelta, GROUPS_READER_KEYS, HELPER_ROUTE_MAX, buildToolingFastPinIndex,
  selectToolingFastChanged, toolsNaming } from "../../tools/ci/tooling-fast-select.mjs";
import { readImpactPins } from "../../tools/lib/impact-map.mjs";
import { ROOT } from "../helpers/root.mjs";
import { gitIn, initRepo, commitAll } from "../helpers/git-fixture-env.mjs";
import { changedVsDeploy, changedSelection, staleBaseRefusal, widenedLine, ageText, OLD_BASE_SEC } from "../../tools/ci/tooling-fast.mjs";

// Fixture paths are built from a prefix so docs-integrity's source-path scan does not read them as dead pointers.
const HLP = "tests/helpers/";
const TCI = "tools/ci/";
const U = "tests/unit/";

const H = "tests/helpers/fake-g.mjs";

test("--changed includes the helper-copy guard for the test sources it scans", () => {
  // #12008 passed locally with an extra inline VM loader. The full CI floor caught it.
  const guard = U + "test-helper-ratchets.test.mjs";
  const tests = "tests/", js = "js/";
  for (const file of [U + "quali-handoff-vm.test.mjs", U + "share-code.test.mjs",
    tests + "specs/multiplayer-room.spec.js", H]) {
    const sel = selectToolingFastChanged([file]);
    assert.equal(sel.files.filter(f => f === guard).length, 1, file);
    assert.equal(sel.widened, undefined, file);
  }
  assert.ok(!selectToolingFastChanged([js + "ui/share-code.js"]).files.includes(guard));
  const allFiles = [guard, U + "a.test.mjs"];
  const unpinned = selectToolingFastChanged([U + "new.test.mjs"], { allFiles, pinIndex: new Map() });
  assert.deepEqual(unpinned.files, allFiles, "the guard alone must not narrow an unpinned change");
});

test("helperRoute follows importers through helpers and tools to the tests that pin any of them", () => {
  const helperIndex = new Map([[H, [HLP + "vm-boot.mjs"]], [HLP + "vm-boot.mjs", [TCI + "x.mjs"]]]);
  const pinIndex = new Map([[H, [U + "a.test.mjs"]], [HLP + "vm-boot.mjs", [U + "b.test.mjs"]],
    [TCI + "x.mjs", [U + "c.test.mjs", U + "a.test.mjs"]]]);
  const vmIndex = new Map([[HLP + "vm-boot.mjs", [U + "d-vm.test.mjs"]]]);
  const r = helperRoute(H, { helperIndex, pinIndex, vmIndex });
  assert.deepEqual(r.closure, ["tests/helpers/fake-g.mjs", HLP + "vm-boot.mjs", TCI + "x.mjs"]);
  assert.deepEqual(r.tests, [U + "a.test.mjs", U + "b.test.mjs", U + "c.test.mjs"]);
  assert.deepEqual(r.vm, [U + "d-vm.test.mjs"]);
  assert.equal(r.widen, null);
});

test("helperRoute still widens, and says why, for a helper no test imports or one over the cap", () => {
  const none = helperRoute(H, { helperIndex: new Map(), pinIndex: new Map(), vmIndex: new Map() });
  assert.equal(none.widen, `${H}: no listed test imports it`);
  const many = Array.from({ length: HELPER_ROUTE_MAX + 1 }, (_, i) => `tests/unit/t${i}.test.mjs`);
  const over = helperRoute(H, { helperIndex: new Map(), pinIndex: new Map([[H, many]]), vmIndex: new Map() });
  assert.equal(over.widen, `${H} reaches ${HELPER_ROUTE_MAX + 1} tests through 1 importer(s) (over ${HELPER_ROUTE_MAX})`);
});

test("a --changed selection routes a helper edit to its importers instead of the whole floor", () => {
  const allFiles = [U + "a.test.mjs", U + "b.test.mjs", U + "z.test.mjs"];
  const pinIndex = new Map([[H, [U + "a.test.mjs"]]]);
  const sel = selectToolingFastChanged([H], { allFiles, pinIndex, helperIndex: new Map(), vmIndex: new Map(),
    topicalFiles: [], rosterReaders: [], cssScanners: [] });
  assert.equal(sel.widened, undefined, JSON.stringify(sel));
  assert.deepEqual(sel.files, [U + "a.test.mjs"]);
  assert.deepEqual(sel.routes, [`${H} -> 1 importing test(s)`]);
});

const GROUPS = (toolingFast, extra = {}) => JSON.stringify({ toolingFast, groups: { "test:guards": { files: [U + "g.test.mjs"] } }, ...extra }, null, 2);

test("groupsRowDelta: removed file rows and comment rows are routable, with the rows that moved", () => {
  const before = GROUPS(["// note", U + "a.test.mjs", U + "b.test.mjs"]);
  const after = GROUPS(["// a new note", U + "a.test.mjs"]);
  assert.deepEqual(groupsRowDelta(before, after), { routable: true, files: [U + "b.test.mjs"] });
});

test("groupsRowDelta: any other key, a new group or bad JSON is not routable", () => {
  const base = GROUPS([U + "a.test.mjs"]);
  assert.equal(groupsRowDelta(base, GROUPS([U + "a.test.mjs"], { isolatedFiles: ["x"] })).routable, false);
  const newGroup = JSON.stringify({ toolingFast: [U + "a.test.mjs"], groups: { "test:guards": { files: [U + "g.test.mjs"] }, "test:new": { files: [] } } }, null, 2);
  assert.equal(groupsRowDelta(base, newGroup).routable, false);
  assert.equal(groupsRowDelta(base, "{").routable, false);
});

test("a rows-only groups.json removal routes to the readers of groups.json, not the whole floor", () => {
  const allFiles = [U + "a.test.mjs", U + "groups-reader.test.mjs", U + "z.test.mjs"];
  const pinIndex = new Map([[GROUPS_READER_KEYS[0], [U + "groups-reader.test.mjs"]]]);
  const before = GROUPS([U + "a.test.mjs", U + "gone.test.mjs"]);
  const after = GROUPS([U + "a.test.mjs"]);
  const sel = selectToolingFastChanged(["tests/groups.json"], { allFiles, pinIndex, topicalFiles: [],
    rosterReaders: [], cssScanners: [], filePairs: { "tests/groups.json": { before, after } } });
  assert.equal(sel.widened, undefined, JSON.stringify(sel));
  assert.deepEqual(sel.files, [U + "groups-reader.test.mjs"], "the readers, not the unrelated floor file");
  assert.deepEqual(sel.routes, ["tests/groups.json rows -> its readers"]);
});

test("a groups.json edit beyond its rows still widens and names the reason", () => {
  const before = GROUPS([U + "a.test.mjs"]);
  const after = GROUPS([U + "a.test.mjs"], { isolatedFiles: [U + "a.test.mjs"] });
  const sel = selectToolingFastChanged(["tests/groups.json"], { allFiles: [U + "a.test.mjs"], pinIndex: new Map(),
    topicalFiles: [], rosterReaders: [], cssScanners: [], filePairs: { "tests/groups.json": { before, after } } });
  assert.equal(sel.widened, "tests/groups.json changed beyond its file and comment rows");
});

test("agent-surface paths under .codex/ and .agents/ are pin keys", () => {
  const root = mkTmpDir("tf-widen-");
  {
    fs.mkdirSync(path.join(root, "tests/unit"), { recursive: true });
    fs.writeFileSync(path.join(root, U + "surface.test.mjs"),
      'read(".codex/config.toml"); read(".agents/skills/steward/SKILL.md");\n');
    const idx = buildToolingFastPinIndex([U + "surface.test.mjs"], root);
    assert.deepEqual([...idx.get(".codex/config.toml")], [U + "surface.test.mjs"]);
    assert.deepEqual([...idx.get(".agents/skills/steward/SKILL.md")], [U + "surface.test.mjs"]);
  }
});

test("a test pins what its imported helpers load, transitively, from their code and exactly", () => {
  const root = mkTmpDir("tf-widen-");
  fs.mkdirSync(path.join(root, "tests/unit"), { recursive: true });
  fs.mkdirSync(path.join(root, "tests/helpers"), { recursive: true });
  const J = "js/";
  fs.writeFileSync(path.join(root, U + "pins.test.mjs"), 'import { boot } from "../helpers/boot-vm.mjs";\n');
  fs.writeFileSync(path.join(root, HLP + "boot-vm.mjs"), [
    `/** Doc: "${J}doc-only.js" is only named here. */`,
    `// and "${J}core/log.js" here`,
    `import { more } from "./more-vm.mjs";`,
    `export const FILES = ["${J}editor/randomise.js", "http://x.test/${J}nope.js"];`,
  ].join("\n"));
  fs.writeFileSync(path.join(root, HLP + "more-vm.mjs"), `export const more = "${J}circuits/";\n`);
  const idx = buildToolingFastPinIndex([U + "pins.test.mjs"], root);
  const t = U + "pins.test.mjs";
  assert.deepEqual([...idx.get(HLP + "boot-vm.mjs")], [t]);
  assert.deepEqual([...idx.get(HLP + "more-vm.mjs")], [t], "a helper's helper is followed");
  assert.deepEqual([...idx.get(J + "editor/randomise.js")], [t], "the helper's load is the test's pin");
  assert.deepEqual([...idx.get(J + "circuits")], [t], "a directory literal keeps its own key");
  assert.equal(idx.get(J + "doc-only.js"), undefined, "a helper's comment is not a load");
  assert.equal(idx.get(J + "core/log.js"), undefined, "nor a line comment");
  assert.equal(idx.get(J + "editor"), undefined, "a helper load gives no parent-directory key");
});

test("#9546's file list selects m4-repoint-pins, which loads js/editor/randomise.js only through editor-vm", () => {
  // PR #9546 (head 3e74a6ab) dropped generate()'s straightM key; its CI selected 84 floor tests without this pin and
  // the red surfaced on train #9558 (run 48180948854).
  const files = ["bridge-panel.js", "canvas.js", "designer.js", "randomise.js"].map((f) => "js/editor/" + f)
    .concat([U + "designer-canvas.test.mjs", U + "track-designer-dom.test.mjs"]);
  const sel = selectToolingFastChanged(files);
  assert.equal(sel.widened, undefined, `stays narrow: ${sel.widened}`);
  const want = ["m4-repoint-pins", "track-randomise"].map((t) => `${U}${t}.test.mjs`);
  assert.deepEqual(want.filter((t) => !sel.files.includes(t)), [], "every test loading the generator runs");
});

// deep-test-truth R1-R3 (#10314): the impact-map unit pins seed `--changed`. The browser selector read
// tests/data/impact-map.d, the unit floor never did, so editing car3d.js skipped rear-wing-drs-rail.test.mjs.
const IMPACT_UNIT_PIN_RE = /^tests\/unit\/[^/]+\.test\.[cm]?js$/;
const unitPinRows = () => readImpactPins().flatMap((pins) => Object.entries(pins).flatMap(([key, row]) =>
  [...new Set(Object.values(row).flat())].filter((t) => IMPACT_UNIT_PIN_RE.test(t)).map((t) => [key, t])));

test("each impact-map unit pin is selected by --changed on its key", () => {
  const rows = unitPinRows();
  const named = [["js/car/car3d.js", U + "rear-wing-drs-rail.test.mjs"],
    ["js/car/car-body-geom.js", U + "rear-wing-drs-rail.test.mjs"],
    ["js/circuits/scenery/mugello.js", U + "mugello-arrabbiata-orbit.test.mjs"],
    ["js/circuits/scenery/dijon.js", U + "dijon-clips-coplanar.test.mjs"]];
  assert.deepEqual(named.filter(([key, t]) => !rows.some(([k, f]) => k === key && f === t)), [], "the issue's rows are no longer pinned");
  const missed = rows.filter(([key, t]) => !key.includes("*") && !selectToolingFastChanged([key]).files.includes(t));
  assert.deepEqual(missed, [], "a unit pin in tests/data/impact-map.d its key's --changed selection drops");
});

test("an impact-map unit pin's target names its key (a mis-keyed pin guards nothing)", () => {
  // Regression row: w22d keyed js/net/lobby.js to vsfriend-head-200.test.mjs, which reads only css/overlays.css.
  // A test names its source by path, file name or stem (a scenery test loads its circuit by id). The one indirect
  // row: rear-wing-drs-rail reaches car-body-geom.js through tools/car/parts-sweep.mjs's manifest load of Car3D.
  const INDIRECT = new Set(["js/car/car-body-geom.js -> " + U + "rear-wing-drs-rail.test.mjs"]);
  const stray = unitPinRows().filter(([key, t]) => {
    if (INDIRECT.has(`${key} -> ${t}`)) return false;
    const src = fs.readFileSync(path.join(ROOT, t), "utf8");
    return ![key, path.basename(key), path.basename(key, path.extname(key))].some((name) => src.includes(name));
  });
  assert.deepEqual(stray, [], "re-key the pin to a file the test reads");
  const vs = U + "vsfriend-head-200.test.mjs";
  assert.deepEqual(unitPinRows().filter(([, t]) => t === vs).map(([key]) => key), ["css/overlays.css"]);
});

// #11996: 4 of 6 fresh cloud workers ran a `--changed` floor against a deploy ref their checkout had already passed
// (a branch cut from a NEWER tip than the clone's origin/<deploy>, or a shallow cut), and it widened to ~1700 files
// for 10–20 min. A local floor now refuses at once (exit 4) with the fetch on the first line; fetched, it selects the
// branch diff.
test("#11996 a branch cut from a newer tip than origin/<deploy>: refused naming the fetch, then the branch diff", () => {
  const dir = mkTmpDir("apex-ff-stale-");
  const g = initRepo(dir, { branch: "deploy" });
  try {
    fs.writeFileSync(path.join(dir, "a.js"), "1\n"); const a = commitAll(dir, "deploy A");
    for (let i = 1; i <= 3; i++) {
      g("checkout", "-q", "-b", `pr${i}`, "deploy");
      fs.writeFileSync(path.join(dir, `landed${i}.js`), `${i}\n`); commitAll(dir, `pr ${i}`);
      g("checkout", "-q", "deploy");
      g("merge", "-q", "--no-ff", "-m", `Merge pull request #${i} from o/pr${i}`, `pr${i}`);
    }
    const b = g("rev-parse", "HEAD");
    g("checkout", "-q", "-b", "work", b);
    fs.writeFileSync(path.join(dir, "t.js"), "1\n"); commitAll(dir, "topic");
    g("update-ref", "refs/remotes/origin/deploy", a); // the clone's ref predates the tip the branch was cut from

    const d = changedVsDeploy(dir, { branch: "deploy" });
    assert.equal(d.base.sha, a, "premise: the stale ref is the merge-base");
    assert.deepEqual(d.paths.filter((f) => f.startsWith("landed")).sort(), ["landed1.js", "landed2.js", "landed3.js"],
      "premise: the diff carries the landings, so the selection would widen");
    assert.equal(d.base.newer, b, "no merge into the branch: the newest first-parent landing names the newer tip");
    assert.equal(staleBaseRefusal(d.base).split("\n")[0],
      `[tooling-fast] --changed refused (exit 4): stale deploy base origin/deploy@${a.slice(0, 12)} (${ageText(d.base.ageSec)} old) — ` +
      `HEAD already holds a newer tip ${b.slice(0, 12)}, so the diff carries every commit landed since. Fetch it, then re-run: git fetch origin deploy`,
      "the first line names the fetch");
    // The selection a LOCAL --changed floor makes refuses before selecting anything; CI keeps the WARNING line only.
    assert.throws(() => changedSelection({ noSyncShortcut: true }, { vsDeploy: () => d, env: {} }),
      (e) => e.code === "STALE_DEPLOY_BASE" && e.message === staleBaseRefusal(d.base));
    assert.equal(changedSelection({ noSyncShortcut: true }, { vsDeploy: () => d, env: { GITHUB_ACTIONS: "true" } }).meta.base.newer, b);

    g("update-ref", "refs/remotes/origin/deploy", b); // fetched
    const fresh = changedVsDeploy(dir, { branch: "deploy" });
    assert.equal(fresh.base.newer, null);
    assert.equal(staleBaseRefusal(fresh.base, { widened: "x" }), null);
    assert.deepEqual(fresh.paths, ["t.js"], "the branch diff");
  } finally { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); }
});

test("#11996 a shallow cut inside base..HEAD refuses a WIDENED selection naming --deepen; deepened, the branch diff", () => {
  const src = mkTmpDir("apex-shallow-src-");
  const dst = mkTmpDir("apex-shallow-dst-");
  const g = initRepo(src, { branch: "deploy" });
  try {
    fs.writeFileSync(path.join(src, "o.js"), "0\n"); commitAll(src, "root");
    g("checkout", "-q", "-b", "work");
    fs.writeFileSync(path.join(src, "w.js"), "1\n"); const w1 = commitAll(src, "topic");
    g("checkout", "-q", "deploy");
    for (let i = 1; i <= 3; i++) { fs.writeFileSync(path.join(src, `d${i}.js`), `${i}\n`); commitAll(src, `deploy ${i}`); }
    g("checkout", "-q", "work");
    g("merge", "-q", "--no-edit", "deploy"); // a sync merge
    fs.rmSync(dst, { recursive: true, force: true });
    gitIn(src)("clone", "-q", "--depth", "2", "--no-single-branch", "-b", "work", `file://${src}`, dst);
    const h = gitIn(dst);
    assert.equal(h("rev-parse", "--is-shallow-repository"), "true", "premise: a shallow clone");

    const d = changedVsDeploy(dst, { branch: "deploy" });
    assert.equal(d.base.ref, "origin/deploy");
    assert.equal(d.base.shallowCut, w1, "the clone's cut sits inside base..HEAD");
    assert.equal(staleBaseRefusal(d.base), null, "a narrow selection on a cut is left alone");
    assert.equal(staleBaseRefusal(d.base, { widened: "tests/groups.json changed" }).split("\n")[0],
      `[tooling-fast] --changed refused (exit 4): shallow clone — base..HEAD is cut at ${w1.slice(0, 12)}, so ` +
      `origin/deploy@${d.base.sha.slice(0, 12)} (${ageText(d.base.ageSec)} old) may not be this branch's fork point and the ` +
      "selection widened. Deepen it, then re-run: git fetch --deepen=200 origin deploy", "the first line names the fetch");

    h("fetch", "-q", "--deepen=5", "origin");
    const deep = changedVsDeploy(dst, { branch: "deploy" });
    assert.equal(deep.base.shallowCut, undefined);
    assert.equal(staleBaseRefusal(deep.base, { widened: "x" }), null);
    assert.deepEqual(deep.paths, ["w.js"], "the branch diff");
  } finally {
    for (const d of [src, dst]) fs.rmSync(d, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
});

test("#11996 an old base is named, with the fetch, on the WIDENED: first line; a recent one is not", () => {
  const sha = "a".repeat(40);
  const base = (ageSec) => ({ ref: "origin/deploy", sha, ageSec });
  assert.equal(widenedLine({ widened: "index.html non-script change", base: base(15 * 3600) }, 1682),
    `WIDENED: index.html non-script change (1682 files) — base origin/deploy@${sha.slice(0, 12)} is 15h old; ` +
    "if that is not this branch's fork point: git fetch origin deploy, then re-run");
  assert.equal(widenedLine({ widened: "x", base: base(OLD_BASE_SEC - 60) }, 9), "WIDENED: x (9 files)");
  assert.equal(widenedLine({ widened: "x" }, 9), "WIDENED: x (9 files)");
});

test("retro R10 A5: a tests/data file only a tools/ reader names selects that reader's tests, not the floor", () => {
  const TD = "tests/data/", TOOLS = "tools/";
  const data = `${TD}tolerance-exceptions.json`;
  assert.deepEqual(toolsNaming(data), ["tools/check/tolerance-diff.mjs"], "the one tools/ reader");
  const r = selectToolingFastChanged([data]);
  assert.notEqual(r.reason, "tests-data-unpinned", "no longer the whole floor");
  assert.ok(r.files.includes(`${U}tolerance-diff.test.mjs`), "the reader's own test runs");
  assert.ok(r.files.length < 60, `a narrow selection, got ${r.files.length}`);
  // A data path neither a test nor a tools/ file names still goes full (fail-safe).
  const tmp = mkTmpDir("tf-a5-");
  fs.mkdirSync(path.join(tmp, "tools"), { recursive: true });
  fs.writeFileSync(path.join(tmp, "tools", "r.mjs"), `// "${TD}x.json" in a comment only\nconst a = "${TD}y.json";\n`);
  assert.deepEqual(toolsNaming(`${TD}x.json`, tmp), [], "a comment is no reader");
  assert.deepEqual(toolsNaming(`${TD}y.json`, tmp), [`${TOOLS}r.mjs`]);
});
