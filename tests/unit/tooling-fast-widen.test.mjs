// pin-ignore: js/ css/ index.html (#14051: game paths here are fixture strings, not loads)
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
import { helperRoute, groupsRowDelta, guardsRanFiles, GROUPS_READER_KEYS, HELPER_ROUTE_MAX, buildToolingFastPinIndex,
  selectToolingFastChanged, gateVmMatches, selectAlwaysForChanged, TOOLING_FAST_ALWAYS_TESTS, filterAlwaysFiles, guardsSeedRoster } from "../../tools/ci/tooling-fast-select.mjs";
import { scopeFiles } from "../../tools/check/car-field-writes.mjs";
import { readImpactPins } from "../../tools/lib/impact-map.mjs";
import { ROOT } from "../helpers/root.mjs";
import { gitIn, initRepo, commitAll } from "../helpers/git-fixture-env.mjs";
import { changedVsDeploy, changedSelection, staleBaseRefusal, widenedLine, ageText, OLD_BASE_SEC, deployBaseFetchArgs, fetchDeployBase,
  mutationSelection, parseToolingFastArgv, TOOLING_FAST_USAGE } from "../../tools/ci/tooling-fast.mjs";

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

test("a test that names a module global pins the js/ file that defines it, exactly", () => {
  // kerb-by-corner and terrain-falloff reach js/track/core/surface.js only as `ctx.TrackSurface`: no path literal,
  // so a surface.js edit selected neither.
  const root = mkTmpDir("tf-widen-");
  const J = "js/";
  fs.mkdirSync(path.join(root, "tests/unit"), { recursive: true });
  fs.mkdirSync(path.join(root, J + "track/core"), { recursive: true });
  fs.writeFileSync(path.join(root, J + "track/core/surface.js"), "const TrackSurface = (function () {\n  const Inner = 1;\n})();\n");
  fs.writeFileSync(path.join(root, J + "track/flags.js"), "const FLAG_LEVELS = 3;\nwindow.TrackFlags = {};\n");
  fs.writeFileSync(path.join(root, U + "kerb.test.mjs"), "const c = ctx.TrackSurface.findCorners(t); window.TrackFlags;\n");
  fs.writeFileSync(path.join(root, U + "other.test.mjs"), "// TrackSurface is only named in this comment\nInner; FLAG_LEVELS;\n");
  const t = U + "kerb.test.mjs";
  const idx = buildToolingFastPinIndex([t, U + "other.test.mjs"], root);
  assert.deepEqual([...idx.get(J + "track/core/surface.js")], [t], "ctx.TrackSurface pins surface.js; a comment does not");
  assert.deepEqual([...idx.get(J + "track/flags.js")], [t], "a window.X global pins its file; an ALL_CAPS constant does not");
  assert.equal(idx.get(J + "track/core"), undefined, "a global gives no parent-directory key");
  const sel = selectToolingFastChanged([J + "track/core/surface.js"], { allFiles: [t, U + "other.test.mjs"], pinIndex: idx,
    topicalFiles: [], rosterReaders: [], cssScanners: [] });
  assert.deepEqual(sel.files, [t]);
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
    // A LOCAL --changed floor whose fetch fails (offline) refuses before selecting anything; CI keeps the WARNING line only.
    const said = [];
    assert.throws(() => changedSelection({ noSyncShortcut: true }, { vsDeploy: () => d, fetchBase: () => false, out: (l) => said.push(l), env: {} }),
      (e) => e.code === "STALE_DEPLOY_BASE" && e.message === staleBaseRefusal(d.base));
    assert.match(said.join("\n"), /the fetch failed/);
    assert.equal(changedSelection({ noSyncShortcut: true }, { vsDeploy: () => d, env: { GITHUB_ACTIONS: "true" } }).meta.base.newer, b);

    // #13401 C1: the floor runs the fetch the refusal names itself, re-diffs, and selects the branch diff.
    const vsDeploy = () => changedVsDeploy(dir, { branch: "deploy" });
    const fetched = [];
    const sel = changedSelection({ noSyncShortcut: true }, { vsDeploy, out: (l) => fetched.push(l), env: {},
      fetchBase: (base) => { fetched.push(base.sha); g("update-ref", "refs/remotes/origin/deploy", b); return true; } });
    assert.equal(fetched[0], a, "the fetch ran once, for the stale base");
    assert.equal(sel.meta.base.sha, b, "re-diffed against the fetched tip");
    assert.equal(sel.meta.base.newer, null);
    assert.deepEqual(sel.meta.files.filter((f) => f.startsWith("landed")), [], "no landing reaches the selection");
    assert.match(fetched[1], new RegExp(`fetched \\(git fetch -q origin \\+refs/heads/deploy:refs/remotes/origin/deploy\\), now @${b.slice(0, 12)}; re-diffed \\(1 path`));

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

// #13401 C1: the default fetch is the one the refusal names, as a real `git fetch` against a remote; a fetch that still
// leaves the base stale refuses as before; APEX_FLOOR_NO_FETCH=1 keeps the floor offline.
test("#13401 C1 fetchDeployBase moves a stale origin/<deploy> ref; a still-stale base refuses; the opt-out never fetches", () => {
  const up = mkTmpDir("apex-ff-up-");
  const dir = mkTmpDir("apex-ff-clone-");
  const g = initRepo(up, { branch: "deploy" });
  try {
    fs.writeFileSync(path.join(up, "a.js"), "1\n"); const a = commitAll(up, "deploy A");
    fs.writeFileSync(path.join(up, "b.js"), "1\n"); const b = commitAll(up, "deploy B");
    fs.rmSync(dir, { recursive: true, force: true });
    gitIn(up)("clone", "-q", "-b", "deploy", `file://${up}`, dir);
    const h = gitIn(dir);
    h("update-ref", "refs/remotes/origin/deploy", a); // the clone's ref predates the tip
    const base = { ref: "origin/deploy", sha: a, newer: b };
    assert.deepEqual(deployBaseFetchArgs(base), ["fetch", "-q", "origin", "+refs/heads/deploy:refs/remotes/origin/deploy"]);
    assert.deepEqual(deployBaseFetchArgs({ ref: "deploy" }), ["fetch", "-q", "origin", "deploy:deploy"]);
    assert.equal(fetchDeployBase(base, { cwd: dir, env: { APEX_FLOOR_NO_FETCH: "1" } }), false, "the opt-out never fetches");
    assert.equal(h("rev-parse", "origin/deploy"), a);
    assert.equal(fetchDeployBase(base, { cwd: dir, env: {} }), true);
    assert.equal(h("rev-parse", "origin/deploy"), b, "the ref moved to the remote tip");

    const stale = { base: { ref: "origin/deploy", sha: a, newer: b }, paths: [] };
    let calls = 0;
    assert.throws(() => changedSelection({ noSyncShortcut: true }, { vsDeploy: () => stale, fetchBase: () => { calls++; return true; },
      out: () => {}, env: {} }), (e) => e.code === "STALE_DEPLOY_BASE", "still stale after the fetch: refused");
    assert.equal(calls, 1, "one fetch, no retry loop");
    let ciCalls = 0;
    changedSelection({ noSyncShortcut: true }, { vsDeploy: () => stale, fetchBase: () => { ciCalls++; return true; }, env: { GITHUB_ACTIONS: "true" } });
    assert.equal(ciCalls, 0, "CI never fetches");
  } finally {
    for (const d of [up, dir]) fs.rmSync(d, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
});

const ALWAYS = [...TOOLING_FAST_ALWAYS_TESTS];

test("selectAlwaysForChanged: js-only diff keeps ratchets and merge-hygiene, not docs or output-surface", () => {
  const ch = ["js/ui/hud.js"];
  assert.deepEqual(selectAlwaysForChanged(ch, ALWAYS), [
    "tests/unit/ratchets.test.mjs",
    "tests/unit/merge-hygiene.test.mjs",
  ]);
});

test("selectAlwaysForChanged: docs-only diff keeps docs tests, not ratchets or output-surface", () => {
  const ch = ["docs/ARCHITECTURE.md"];
  assert.deepEqual(selectAlwaysForChanged(ch, ALWAYS), [
    "tests/unit/docs-integrity.test.mjs",
    "tests/unit/generated-docs.test.mjs",
    "tests/unit/merge-hygiene.test.mjs",
  ]);
});

test("selectAlwaysForChanged: tools-only diff keeps output-surface and ratchets", () => {
  const ch = [TCI + "pick-tests.mjs"];
  assert.deepEqual(selectAlwaysForChanged(ch, ALWAYS), [
    "tests/unit/ratchets.test.mjs",
    "tests/unit/output-surface.test.mjs",
    "tests/unit/merge-hygiene.test.mjs",
  ]);
});

test("selectAlwaysForChanged: widened and --all restore the full always list", () => {
  assert.deepEqual(selectAlwaysForChanged(["docs/VERIFICATION.md"], ALWAYS, { widened: true }), ALWAYS);
  assert.deepEqual(selectAlwaysForChanged(["docs/VERIFICATION.md"], ALWAYS, { all: true }), ALWAYS);
});

test("guardsSeedRoster gates always tests but keeps the rest of test:guards", () => {
  const roster = ["tests/unit/ci-verdict.test.mjs", ...ALWAYS];
  assert.deepEqual(guardsSeedRoster(roster, ["docs/VERIFICATION.md"], { reason: "matched" }), [
    "tests/unit/ci-verdict.test.mjs",
    "tests/unit/docs-integrity.test.mjs",
    "tests/unit/generated-docs.test.mjs",
    "tests/unit/merge-hygiene.test.mjs",
  ]);
  const wide = guardsSeedRoster(roster, ["docs/VERIFICATION.md"], { widened: true });
  assert.deepEqual(wide.sort(), roster.slice().sort());
});

test("selectToolingFastChanged keeps docs tests that pin an edited js file", () => {
  const knobs = "js/lighting/knobs.js";
  const docs = ["tests/unit/docs-integrity.test.mjs", "tests/unit/generated-docs.test.mjs"];
  const sel = selectToolingFastChanged([knobs]);
  assert.deepEqual(docs.filter((f) => sel.files.includes(f)), docs, JSON.stringify(sel.files.slice(0, 20)));
});

test("selectAlwaysForChanged: tests/unit edits keep ratchets", () => {
  assert.deepEqual(selectAlwaysForChanged([U + "tooling-fast-widen.test.mjs"], ALWAYS), [
    "tests/unit/ratchets.test.mjs",
    "tests/unit/merge-hygiene.test.mjs",
  ]);
});

test("filterAlwaysFiles strips gated always tests the diff does not need", () => {
  const js = "js/core/log.js";
  const files = [U + "a.test.mjs", "tests/unit/ratchets.test.mjs", "tests/unit/docs-integrity.test.mjs"];
  assert.deepEqual(filterAlwaysFiles(files, [js]), [U + "a.test.mjs", "tests/unit/ratchets.test.mjs"]);
});

// #13401 D2: 3 of 6 planted-break or mutation audits stopped on a byte-size ratchet before the behaviour tests ran.
test("#13401 D2 --mutation drops the guards-roster ratchet files and nothing else", () => {
  assert.equal(parseToolingFastArgv(["--changed", "--mutation"]).mutation, true);
  assert.equal(parseToolingFastArgv(["--changed"]).mutation, false);
  assert.match(TOOLING_FAST_USAGE, /\[--mutation\]/);
  assert.match(TOOLING_FAST_USAGE, /docs\/TESTING\.md §Mutation audits/);
  const roster = [U + "ratchets.test.mjs", U + "assert-match-ratchet.test.mjs", U + "agent-config.test.mjs"];
  const sel = [U + "ratchets.test.mjs", U + "assert-match-ratchet.test.mjs", U + "agent-config.test.mjs",
    U + "ratchets-exact-drop.test.mjs", U + "physics.test.mjs"];
  const m = mutationSelection(sel, roster);
  assert.deepEqual(m.skipped, [U + "ratchets.test.mjs", U + "assert-match-ratchet.test.mjs"]);
  assert.deepEqual(m.files, [U + "agent-config.test.mjs", U + "ratchets-exact-drop.test.mjs", U + "physics.test.mjs"],
    "a ratchet TOOL test outside the guards roster still runs, and so does every behaviour test");
  const live = JSON.parse(fs.readFileSync(path.join(ROOT, "tests/groups.json"), "utf8")).groups["test:guards"].files;
  assert.ok(mutationSelection(live, live).skipped.includes(U + "ratchets.test.mjs"), "the live roster's byte-size ratchet is skipped");
  const doc = fs.readFileSync(path.join(ROOT, "docs/TESTING.md"), "utf8");
  assert.match(doc, /^### Mutation audits/m, "the recipe the usage line points to exists");
});

test("retro R10 A5: a tests/data file only a tools/ reader names selects that reader's tests, not the floor", () => {
  // tools/check/tolerance-diff.mjs is the one reader of tolerance-exceptions.json; no test names the file itself.
  const TD = "tests/data/";
  const r = selectToolingFastChanged([`${TD}tolerance-exceptions.json`]);
  assert.notEqual(r.reason, "tests-data-unpinned", "no longer the whole floor");
  assert.ok(r.files.includes(`${U}tolerance-diff.test.mjs`), "the reader's own test runs");
  assert.ok(r.files.length < 60, `a narrow selection, got ${r.files.length}`);
});

test("#13782: a js/track/scenery/ engine edit selects the baked-models pin in --changed and the guards shards", () => {
  // The pin builds circuits through tools/lib/track-build-vm.cjs and names no scenery path: PR #13742 edited
  // build-props.js + graph.js, its shards skipped the pin, and train #13773 went red on it.
  const pin = U + "scenery-baked-models-pin.test.mjs";
  const sc = "js/track/" + "scenery/";
  const changed = [sc + "build-props.js", sc + "graph.js"];
  const sel = selectToolingFastChanged(changed);
  assert.equal(sel.reason, "matched");
  assert.deepEqual(sel.files.filter((f) => f === pin), [pin], "tooling-fast --changed selects the pin");
  const ran = guardsRanFiles(changed, "pull_request");
  assert.deepEqual(ran.files.filter((f) => f === pin), [pin], `guards (${ran.mode}) run the pin`);
  // A track-engine file outside scenery/ takes no such route.
  assert.deepEqual(selectToolingFastChanged(["js/track/" + "kerbs.js"]).files.filter((f) => f === pin), []);
});

// #15813: unknown js/ input keeps every scanner; an unpinned js/ edit still falls back to the full floor.
test("jsScannersFor fails wide for a missing or unreadable js/ file, and an unpinned js/ edit stays full", () => {
  const scripts = { "test:tooling-fast": "node tools/ci/tooling-fast.mjs" };
  const t = (n) => U + `${n}.test.mjs`;
  const missing = ["js/audio", "gone-engine.js"].join("/");
  const dir = JSON.stringify("js"), list = "readdirSync" + "(d)";
  const src = {
    [t("walker")]: `fs.${list}; walk(${dir});`,
    [t("closed")]: `import { pinVerdict } from "../../tools/check/${"ratchets"}.mjs"; read(${JSON.stringify(["js/ui", "hud.js"].join("/"))});`,
    [t("pinned")]: "",
    ["tools/check/" + "ratchets.mjs"]: `fs.${list}; walk(${dir});`,
  };
  const opts = {
    allFiles: Object.keys(src),
    scripts,
    jsScan: { read: (f) => src[f] || "", timings: {} },
    jsFileSrc: () => null,
    pinIndex: new Map([[missing, new Set([t("pinned")])]]),
  };
  const wide = selectToolingFastChanged([missing], opts);
  assert.equal(wide.reason, "matched");
  assert.deepEqual([t("walker"), t("closed"), t("pinned")].filter((f) => !wide.files.includes(f)), [],
    "a deleted or unreadable js/ file keeps every detected scanner");
  const unpinned = selectToolingFastChanged([missing], { ...opts, pinIndex: new Map() });
  assert.equal(unpinned.reason, "no-pin-match", "a scanner never narrows an unpinned edit");
  assert.deepEqual(unpinned.files, opts.allFiles);
});

// #15890: 54 of 177 data files counted as unread because their reader spells the path in pieces or runs off the floor.
const TDATA = "tests/data/";

test("#15890: a data path in join() pieces, or a subdirectory plus a quoted name, finds its reader", () => {
  const root = mkTmpDir("data-readers-");
  const write = (f, text) => { fs.mkdirSync(path.dirname(path.join(root, f)), { recursive: true }); fs.writeFileSync(path.join(root, f), text); };
  const data = ["a.json", "b.json", "c.json", "sub/x.json", "sub/worker-1.jsonl", "sub/lone.json", "all/y.json"].map((f) => TDATA + f);
  for (const f of data) write(f, "{}");
  const src = {
    pieces: 'read(path.join(ROOT, "tests", "data", "a.json")); read(path.resolve(ROOT, "tests/data", "b.json"));',
    array: 'const name = ["tests/data", "c.json"].join("/"); // path.join(ROOT, "tests", "data", "c.json")',
    sub: 'const DIR = "tests/data/sub"; read(DIR, "x.json"); read(DIR, `worker-${n}.jsonl`); read(DIR, `${n}.json`);',
    list: 'const DIR = path.join(ROOT, "tests/data/all"); const at = path.join(DIR); fs.readdirSync(at);',
    rootDir: 'fs.readdirSync(path.join(ROOT, "tests", "data"));',
  };
  const files = Object.keys(src).map((n) => `${U}${n}.test.mjs`);
  for (const [n, text] of Object.entries(src)) write(`${U}${n}.test.mjs`, text);
  const pick = (f) => selectToolingFastChanged([f], { allFiles: files, pinIndex: new Map(), root });
  const got = Object.fromEntries(data.map((f) => [f, pick(f)]).filter(([, s]) => s.reason !== "tests-data-unpinned")
    .map(([f, s]) => [f.slice(TDATA.length), s.files.map((x) => path.basename(x, ".test.mjs"))]));
  assert.deepEqual(got, { "a.json": ["pieces"], "b.json": ["pieces"], "sub/x.json": ["sub"], "sub/worker-1.jsonl": ["sub"], "all/y.json": ["list"] },
    "c.json (an array or a comment), lone.json (named by nobody) and the root listing vouch for nothing");
});

test("#15890: real data files select their readers, off-floor ones included; an unread one keeps the full suite", () => {
  for (const [data, readers] of [
    ["props-hi-detail.json", ["props-hi-detail"]], ["lod-census.json", ["lod-census"]], ["facade-surface.json", ["facade-surface"]],
    ["drill-seeds.json", ["drill-pit-duel-vm", "drill-stage-wear-vm"]], ["pass-census-park.json", ["pass-census-park"]],
    ["stuck-runs.json", ["land-stall"]], ["tools-help-offenders.d/ci.json", ["tools-help-ratchet"]],
    ["impact-map.d/vegas-day-strip.json", ["live-export-resolver"]], ["save-fixtures/career-v1.json", ["save-file-golden"]],
  ]) {
    const sel = selectToolingFastChanged([TDATA + data]);
    assert.equal(sel.widened, undefined, data);
    assert.deepEqual(readers.map((r) => `${U}${r}.test.mjs`).filter((f) => !sel.files.includes(f)), [], data);
  }
  const unread = selectToolingFastChanged([TDATA + "nobody-reads-this-15890.json"]);
  assert.equal(unread.reason, "tests-data-unpinned");
});

test("#15890: an off-floor reader is run, named as not run, or (too slow) left to the full suite", () => {
  const d = TDATA + "thing.json", floor = U + "floor.test.mjs", sweep = U + "some-sweep.test.mjs", slow = U + "festive-lights.test.mjs";
  const pick = (off, own = []) => selectToolingFastChanged([d], { allFiles: [floor], pinIndex: new Map(),
    dataIndexes: { floor: new Map([[d, new Set(own)]]), off: new Map([[d, new Set(off)]]), tools: new Map(), offPins: new Map() } });
  assert.deepEqual(pick([sweep]).files, [sweep]);
  const both = pick([sweep], [floor]);
  assert.deepEqual(both.files, [floor]);
  assert.deepEqual(both.routes, [`${d} is also read by some-sweep.test.mjs (off the floor, NOT RUN here)`]);
  const wide = pick([slow]);
  assert.equal(wide.reason, "tests-data-unpinned", "over the 60 s cap");
  assert.equal(wide.widened, `${d} is read only by festive-lights.test.mjs (~162 s, off the floor, NOT RUN here)`);
});

test("#16660: the quick gate-only VM suites a change reaches run by default; car-fields-vm stays behind --with-vm", () => {
  const writes = U + "car-field-writes.test.mjs", life = U + "car-fields-lifetimes-vm.test.mjs", quali = U + "quali-handoff-vm.test.mjs";
  const slow = U + "car-fields-vm.test.mjs", js = "js/", game = js + "game" + ".js";
  const quickSet = new Set([writes, life, quali]);
  const quickOf = (f) => {
    const sel = selectToolingFastChanged([f]);
    assert.deepEqual(sel.vm.filter((t) => quickSet.has(t) || sel.files.includes(t)), [], `${f}: a suite that runs is not listed as left out`);
    assert.equal(new Set(sel.files).size, sel.files.length, `${f}: no file twice`);
    assert.deepEqual(sel.files.filter((t) => t === slow), [], f);
    return { quick: sel.files.filter((t) => quickSet.has(t)).sort(), slow: sel.vm.includes(slow) };
  };
  for (const [f, quick, slowListed] of [
    [game, [writes, life, quali], true],
    [js + "race/car-fields.js", [writes, life], true],
    [js + "race/quali-net.js", [writes, quali], false],
    [js + "race/race-control.js", [writes], false],
    [js + "net/netplay.js", [quali], false],
    [js + "net/lobby.js", [quali], false],
    [js + "net/quali-wire.js", [quali], false],
    [js + "ui/share-code.js", [], false],
    ["css/hud.css", [], false],
  ]) assert.deepEqual(quickOf(f), { quick, slow: slowListed }, f);
  // The pattern is the scan's own scope, so a new js/race/ or js/physics/ file reaches the scan that reads it.
  assert.deepEqual(scopeFiles().filter((f) => !gateVmMatches([f]).includes(writes)), []);
  // A caller with its own floor still gets no game suite it did not name.
  assert.deepEqual(selectToolingFastChanged([game], { allFiles: [U + "a.test.mjs"], pinIndex: new Map() }).files, [U + "a.test.mjs"]);
});
