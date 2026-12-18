// merge-hygiene.test.mjs — ratchets.json + groups.json stay one-entry-per-line
// and stably sorted so two PRs adding different entries auto-merge.
// Run: node --test tests/unit/merge-hygiene.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { ROOT } from "../helpers/root.mjs";
import {
  check, renderRatchets, renderGroups, normalizeRatchets, normalizeGroups,
  sortToolingFast, RATCHETS, GROUPS,
} from "../../tools/check/merge-hygiene.mjs";

test("committed ratchets.json and groups.json match the normalizer", () => {
  assert.deepEqual(check(), [],
    "run: node tools/check/merge-hygiene.mjs --fix  (then gen-test-groups if groups moved)");
});

test("normalizeRatchets sorts file and metric keys", () => {
  const raw = {
    _doc: "x",
    files: {
      "fixture/z.js": { lines: 2, codeLines: 1 },
      "fixture/a.js": { lines: 3 },
    },
    tree: { waitForTimeout: 1, bareCatches: { ceiling: 2, slack: 0 } },
  };
  const n = normalizeRatchets(raw);
  assert.deepEqual(Object.keys(n.files), ["fixture/a.js", "fixture/z.js"]);
  assert.deepEqual(Object.keys(n.files["fixture/z.js"]), ["codeLines", "lines"]);
  assert.deepEqual(Object.keys(n.tree), ["bareCatches", "waitForTimeout"]);
  assert.equal(renderRatchets(raw), renderRatchets(n));
});

test("sortToolingFast glues // notes to the next path, then sorts by path", () => {
  const entries = [
    "// note for zebra",
    "fixture/zebra.test.mjs",
    "// note for alpha",
    "// more alpha",
    "fixture/alpha.test.mjs",
    "fixture/mid.test.mjs",
  ];
  assert.deepEqual(sortToolingFast(entries), [
    "// note for alpha",
    "// more alpha",
    "fixture/alpha.test.mjs",
    "fixture/mid.test.mjs",
    "// note for zebra",
    "fixture/zebra.test.mjs",
  ]);
});

test("normalizeGroups sorts group keys, files, flags, and toolingFast", () => {
  const raw = {
    "//": ["doc"],
    toolingFast: [
      "// z",
      "fixture/z.test.mjs",
      "fixture/a.test.mjs",
    ],
    groups: {
      "test:z": { kind: "node", files: ["b.mjs", "a.mjs"] },
      "test:a": { kind: "browser", flags: ["--b", "--a"], files: ["y.spec.js", "x.spec.js"] },
    },
  };
  const n = normalizeGroups(raw);
  assert.deepEqual(Object.keys(n.groups), ["test:a", "test:z"]);
  assert.deepEqual(n.groups["test:a"].files, ["x.spec.js", "y.spec.js"]);
  assert.deepEqual(n.groups["test:a"].flags, ["--a", "--b"]);
  assert.deepEqual(n.groups["test:z"].files, ["a.mjs", "b.mjs"]);
  assert.deepEqual(n.toolingFast, [
    "fixture/a.test.mjs",
    "// z",
    "fixture/z.test.mjs",
  ]);
  assert.equal(renderGroups(raw), renderGroups(n));
});

test("manifest CIRCUITS lists one id per line (section order preserved)", () => {
  // Packed multi-id lines made two classic-circuit PRs edit the same hunk.
  const src = fs.readFileSync(path.join(ROOT, "tools/manifest.cjs"), "utf8");
  const block = src.match(/const CIRCUITS = \[([\s\S]*?)\];/);
  assert.ok(block, "CIRCUITS array not found");
  const packed = block[1].split("\n").filter((l) => {
    const ids = l.match(/"[a-z0-9_]+"/g);
    return ids && ids.length > 1;
  });
  assert.deepEqual(packed, [],
    "CIRCUITS must be one id per line — found multi-id lines:\n" + packed.join("\n"));
});

test("on-disk ratchets render is byte-stable under a second normalize", () => {
  const once = renderRatchets(JSON.parse(fs.readFileSync(RATCHETS, "utf8")));
  const twice = renderRatchets(JSON.parse(once));
  assert.equal(once, twice);
  const g1 = renderGroups(JSON.parse(fs.readFileSync(GROUPS, "utf8")));
  const g2 = renderGroups(JSON.parse(g1));
  assert.equal(g1, g2);
});

// Retro #13401 C7 (orchestrator ruling, D-067): which paths merge=union. Union keeps BOTH sides, so it is only for an
// append-only journal: a rewritten line comes back twice. docs/DECISIONS.md is numbered (a D-number collision must
// conflict, not merge), JSON and ordered lists corrupt (MERGE-HYGIENE-2026-09-29.md), and docs/changelog.d/ is one
// file per PR, so a union there would only hide a slug collision. Adding a journal: add it here AND in .gitattributes.
const UNION_PATHS = ["docs/notes/CEILING-HISTORY.md"];
const UNION_NEVER = [/^docs\/DECISIONS\.md$/, /\.json$/, /^docs\/changelog\.d\//, /^CHANGELOG\.md$/, /manifest\.cjs$/, /tooling-fast/];
function unionPaths(text) {
  return String(text).split("\n").map((l) => l.replace(/#.*/, "").trim()).filter(Boolean)
    .map((l) => l.split(/\s+/)).filter(([, ...attrs]) => attrs.includes("merge=union")).map(([p]) => p);
}

test(".gitattributes: merge=union is exactly the append-only journal list; never DECISIONS, JSON or changelog.d", () => {
  const got = unionPaths(fs.readFileSync(path.join(ROOT, ".gitattributes"), "utf8"));
  assert.deepEqual(got, UNION_PATHS, "update UNION_PATHS with the journal and its reason, or drop the line");
  const bad = got.flatMap((p) => [
    ...(/[*?[]/.test(p) ? [`${p}: a glob would union a file that is rewritten, not appended`] : []),
    ...(fs.existsSync(path.join(ROOT, p)) ? [] : [`${p}: union entry for a missing file`]),
    ...UNION_NEVER.filter((re) => re.test(p)).map((re) => `${p}: never merge=union (${re})`),
  ]);
  assert.deepEqual(bad, []);
  assert.deepEqual(unionPaths("docs/DECISIONS.md merge=union\n# x.json merge=union\na.md -merge\n"), ["docs/DECISIONS.md"], "parser");
});
