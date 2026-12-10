// boot-wall builtAt (#10374): a BUILT_PATHS eager script (js/roster.js, gitignored) is in no git tree, so wallAt(ref)
// renders it from that ref's own sources with that ref's own tools/gen/ensure-built.mjs. A topic branch whose only
// change shrinks one then books its own eagerCodeBytes lowering: the --update --lower-only chain (attributeTree →
// updateReceipt → scopeToBranch → mergeFragment) yields a NEGATIVE tree fragment instead of "KEPT … not this
// branch's own change". A ref that cannot render it keeps the old rule (the working tree's copy, own delta 0).
// Every repo here is a throwaway under artifacts/tmp (mkTmpDir).
import "../helpers/git-fixture-env.mjs"; // FIRST: scrubs the GIT_DIR & co. a git hook exports (#1807)
import { initRepo, commitAll } from "../helpers/git-fixture-env.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import cp from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { wallAt, wallNow, builtAt } from "../../tools/check/boot-wall.mjs";
import { attributeTree, updateReceipt, scopeToBranch, mergeFragment } from "../../tools/check/ratchets.mjs";
import { strippedBytes } from "../../tools/lib/js-strip.mjs";
import { mkTmpDir } from "../helpers/tmp-dir.mjs";

// The fixture's generator: js/roster.js rendered from tools/roster-src.txt, one statement per line.
const GEN = `import fs from "node:fs";
const lines = fs.readFileSync("tools/roster-src.txt", "utf8").split("\\n").filter(Boolean);
fs.writeFileSync("js/roster.js", lines.map((s) => "window." + s + " = 1;").join("\\n") + "\\n");
`;
// Fixture-only paths, built so they are no repo-path reference (docs-integrity).
const EXTRA = ["js", "a.js"].join("/"), OTHER = ["tools", "gen", "other.mjs"].join("/");
const BIG = ["alphaRosterEntry", "betaRosterEntry", "gammaRosterEntry", "deltaRosterEntry"].join("\n") + "\n";
const SMALL = ["alphaRosterEntry"].join("\n") + "\n";

function fixture(t, { generator = true } = {}) {
  const dir = mkTmpDir("apex-builtat-");
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const put = (rel, text) => { fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true }); fs.writeFileSync(path.join(dir, rel), text); };
  const build = () => cp.execFileSync(process.execPath, ["tools/gen/ensure-built.mjs"], { cwd: dir });
  const git = initRepo(dir, { branch: "main" });
  put(".gitignore", "js/roster.js\nartifacts/\n");
  put("index.html", '<script src="js/roster.js"></script>\n<script src="' + EXTRA + '"></script>\n');
  put(EXTRA, "window.a = 1;\n");
  put("tools/roster-src.txt", BIG);
  if (generator) put("tools/gen/ensure-built.mjs", GEN);
  else put(OTHER, "// no ensure-built at this ref\n");
  put("js/roster.js", "window.alphaRosterEntry = 1;\nwindow.betaRosterEntry = 1;\nwindow.gammaRosterEntry = 1;\nwindow.deltaRosterEntry = 1;\n");
  const base = commitAll(dir, "base");
  // The topic branch: its ONLY change shrinks the built script's source; the working tree's copy is rebuilt.
  git("checkout", "-q", "-b", "topic");
  put("tools/roster-src.txt", SMALL);
  if (!generator) put("tools/gen/ensure-built.mjs", GEN);
  commitAll(dir, "shrink the roster");
  build();
  return { dir, base };
}

/** The --update --lower-only chain of ratchets.mjs updateCli, on one eagerCodeBytes row at an exact ceiling. */
async function lowerOnly(dir, base, ceiling) {
  const value = wallNow(dir).codeBytes;
  const row = { tree: true, metric: "eagerCodeBytes", value, ceiling, slack: ceiling - value, slackMax: 0, over: 0, absorb: 0 };
  const rows = await attributeTree([row], { name: "topic.json", base, own: {}, at: { eagerCodeBytes: (ref) => wallAt(ref, dir).codeBytes } });
  const scoped = scopeToBranch(updateReceipt(rows, { lowerOnly: true }).changes, new Set());
  return { value, rows, fragment: mergeFragment({}, scoped) };
}

test("builtAt renders a BUILT_PATHS script from the ref's own sources, not the working tree", (t) => {
  const { dir, base } = fixture(t);
  const render = (src) => src.split("\n").filter(Boolean).map((s) => "window." + s + " = 1;").join("\n") + "\n";
  const atBase = builtAt(base, dir).get("js/roster.js");
  assert.equal(atBase, render(BIG), "the merge-base's own rendering of its four entries");
  assert.equal(fs.readFileSync(path.join(dir, "js/roster.js"), "utf8"), render(SMALL), "the working tree has one");
  const expect = strippedBytes(atBase) + strippedBytes("window.a = 1;\n");
  assert.equal(wallAt(base, dir).codeBytes, expect, "wallAt(base) counts the base's rendering");
  assert.ok(wallNow(dir).codeBytes < expect, "the branch shrank the wall");
  assert.deepEqual(fs.readdirSync(path.join(dir, "artifacts/tmp")), [], "the scratch extract is removed");
});

test("--update --lower-only books a branch's own BUILT_PATHS shrink as a negative eagerCodeBytes fragment", async (t) => {
  const { dir, base } = fixture(t);
  const ceiling = wallAt(base, dir).codeBytes;   // the tip's exact ceiling (slackMax 0)
  const { value, rows, fragment } = await lowerOnly(dir, base, ceiling);
  assert.equal(rows[0].ownMin, value - ceiling, "the shrink is this branch's own");
  assert.ok(value - ceiling < 0);
  assert.deepEqual(fragment, { tree: { eagerCodeBytes: value - ceiling } });
});

test("a ref that cannot render its built scripts keeps the old rule: own delta 0, no fragment", async (t) => {
  const { dir, base } = fixture(t, { generator: false });
  assert.equal(builtAt(base, dir), null, "no ensure-built at the base");
  const now = wallNow(dir).codeBytes;
  assert.equal(wallAt(base, dir).codeBytes, now, "the working tree's copy, as before #10374");
  const { fragment } = await lowerOnly(dir, base, now + 42);
  assert.deepEqual(fragment, {}, "a lowering the branch cannot be shown to own is the deploy branch's");
});
