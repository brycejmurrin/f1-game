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

const H = "tests/helpers/fake-g.mjs";

test("helperRoute follows importers through helpers and tools to the tests that pin any of them", () => {
  const helperIndex = new Map([[H, ["tests/helpers/vm-boot.mjs"]], ["tests/helpers/vm-boot.mjs", ["tools/ci/x.mjs"]]]);
  const pinIndex = new Map([[H, ["tests/unit/a.test.mjs"]], ["tests/helpers/vm-boot.mjs", ["tests/unit/b.test.mjs"]],
    ["tools/ci/x.mjs", ["tests/unit/c.test.mjs", "tests/unit/a.test.mjs"]]]);
  const vmIndex = new Map([["tests/helpers/vm-boot.mjs", ["tests/unit/d-vm.test.mjs"]]]);
  const r = helperRoute(H, { helperIndex, pinIndex, vmIndex });
  assert.deepEqual(r.closure, ["tests/helpers/fake-g.mjs", "tests/helpers/vm-boot.mjs", "tools/ci/x.mjs"]);
  assert.deepEqual(r.tests, ["tests/unit/a.test.mjs", "tests/unit/b.test.mjs", "tests/unit/c.test.mjs"]);
  assert.deepEqual(r.vm, ["tests/unit/d-vm.test.mjs"]);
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
  const allFiles = ["tests/unit/a.test.mjs", "tests/unit/b.test.mjs", "tests/unit/z.test.mjs"];
  const pinIndex = new Map([[H, ["tests/unit/a.test.mjs"]]]);
  const sel = selectToolingFastChanged([H], { allFiles, pinIndex, helperIndex: new Map(), vmIndex: new Map(),
    topicalFiles: [], rosterReaders: [], cssScanners: [] });
  assert.equal(sel.widened, undefined, JSON.stringify(sel));
  assert.deepEqual(sel.files, ["tests/unit/a.test.mjs"]);
  assert.deepEqual(sel.routes, [`${H} -> 1 importing test(s)`]);
});

const GROUPS = (toolingFast, extra = {}) => JSON.stringify({ toolingFast, groups: { "test:guards": { files: ["tests/unit/g.test.mjs"] } }, ...extra }, null, 2);

test("groupsRowDelta: removed file rows and comment rows are routable, with the rows that moved", () => {
  const before = GROUPS(["// note", "tests/unit/a.test.mjs", "tests/unit/b.test.mjs"]);
  const after = GROUPS(["// a new note", "tests/unit/a.test.mjs"]);
  assert.deepEqual(groupsRowDelta(before, after), { routable: true, files: ["tests/unit/b.test.mjs"] });
});

test("groupsRowDelta: any other key, a new group or bad JSON is not routable", () => {
  const base = GROUPS(["tests/unit/a.test.mjs"]);
  assert.equal(groupsRowDelta(base, GROUPS(["tests/unit/a.test.mjs"], { isolatedFiles: ["x"] })).routable, false);
  const newGroup = JSON.stringify({ toolingFast: ["tests/unit/a.test.mjs"], groups: { "test:guards": { files: ["tests/unit/g.test.mjs"] }, "test:new": { files: [] } } }, null, 2);
  assert.equal(groupsRowDelta(base, newGroup).routable, false);
  assert.equal(groupsRowDelta(base, "{").routable, false);
});

test("a rows-only groups.json removal routes to the readers of groups.json, not the whole floor", () => {
  const allFiles = ["tests/unit/a.test.mjs", "tests/unit/groups-reader.test.mjs", "tests/unit/z.test.mjs"];
  const pinIndex = new Map([[GROUPS_READER_KEYS[0], ["tests/unit/groups-reader.test.mjs"]]]);
  const before = GROUPS(["tests/unit/a.test.mjs", "tests/unit/gone.test.mjs"]);
  const after = GROUPS(["tests/unit/a.test.mjs"]);
  const sel = selectToolingFastChanged(["tests/groups.json"], { allFiles, pinIndex, topicalFiles: [],
    rosterReaders: [], cssScanners: [], filePairs: { "tests/groups.json": { before, after } } });
  assert.equal(sel.widened, undefined, JSON.stringify(sel));
  assert.deepEqual(sel.files, ["tests/unit/groups-reader.test.mjs"], "the readers, not the unrelated floor file");
  assert.deepEqual(sel.routes, ["tests/groups.json rows -> its readers"]);
});

test("a groups.json edit beyond its rows still widens and names the reason", () => {
  const before = GROUPS(["tests/unit/a.test.mjs"]);
  const after = GROUPS(["tests/unit/a.test.mjs"], { isolatedFiles: ["tests/unit/a.test.mjs"] });
  const sel = selectToolingFastChanged(["tests/groups.json"], { allFiles: ["tests/unit/a.test.mjs"], pinIndex: new Map(),
    topicalFiles: [], rosterReaders: [], cssScanners: [], filePairs: { "tests/groups.json": { before, after } } });
  assert.equal(sel.widened, "tests/groups.json changed beyond its file and comment rows");
});

test("agent-surface paths under .codex/ and .agents/ are pin keys", () => {
  const root = mkTmpDir("tf-widen-");
  {
    fs.mkdirSync(path.join(root, "tests/unit"), { recursive: true });
    fs.writeFileSync(path.join(root, "tests/unit/surface.test.mjs"),
      'read(".codex/config.toml"); read(".agents/skills/steward/SKILL.md");\n');
    const idx = buildToolingFastPinIndex(["tests/unit/surface.test.mjs"], root);
    assert.deepEqual([...idx.get(".codex/config.toml")], ["tests/unit/surface.test.mjs"]);
    assert.deepEqual([...idx.get(".agents/skills/steward/SKILL.md")], ["tests/unit/surface.test.mjs"]);
  }
});
