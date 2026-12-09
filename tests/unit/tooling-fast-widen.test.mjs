// tooling-fast-widen — what a `--changed` floor routes instead of widening to the whole suite (friction retro
// 2026-12-08 r2, R1-1 leftovers: "WIDENED: tests/helpers/fake-g.mjs forces full suite"; "tests/groups.json changed
// beyond added or moved file entries (1222 files)"; an agent-surface file under .codex/ or .agents/ unpinned).
// A shared helper routes to the tests that import it (a bounded reverse import closure), a rows-only groups.json
// edit to the tests that read groups.json plus the moved rows, and the agent-surface paths are now pinnable.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { mkTmpDir } from "../helpers/tmp-dir.mjs";
import { helperRoute, groupsRowDelta, GROUPS_READER_KEYS, HELPER_ROUTE_MAX, buildToolingFastPinIndex,
  selectToolingFastChanged } from "../../tools/ci/tooling-fast-select.mjs";

// Fixture paths are built from a prefix so docs-integrity's source-path scan does not read them as dead pointers.
const HLP = "tests/helpers/";
const TCI = "tools/ci/";
const U = "tests/unit/";

const H = "tests/helpers/fake-g.mjs";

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
