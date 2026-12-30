// bless-artifacts.test.mjs — the bless route publishes only fresh baselines, as one artifact (#8188).
// Run 46814361366: shard 2 uploaded the re-captured baseline, shards 1/3/4 their stale checkout copy.
import "../helpers/git-fixture-env.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { initRepo, commitAll } from "../helpers/git-fixture-env.mjs";
import { mkTmpDir } from "../helpers/tmp-dir.mjs";
import { ROOT } from "../helpers/root.mjs";
import { BASELINES, RUN_OUTPUTS, MANIFEST, isFresh, stageable, mergeStaged } from "../../tools/ci/bless-artifacts.mjs";
import { cleanEnv } from "../helpers/clean-env.mjs";

const CLI = path.join(ROOT, "tools/ci/bless-artifacts.mjs");
const [PERF, PHYS] = BASELINES;
const doc = (reason, at = "2026-12-01T00:00:00Z") => JSON.stringify({ a: 1, _blessed: { reason, at } }, null, 2) + "\n";

test("a baseline is fresh only when rewritten AND stamped with this run's reason", () => {
  assert.equal(isFresh({ text: doc("why"), changed: true, reason: "why" }), true);
  assert.equal(isFresh({ text: doc("why"), changed: false, reason: "why" }), false, "unchanged checkout copy");
  assert.equal(isFresh({ text: doc("old"), changed: true, reason: "why" }), false, "an older bless's stamp");
  assert.equal(isFresh({ text: doc("why"), changed: true, reason: "" }), false, "no reason, no bless");
  assert.equal(isFresh({ text: "{not json", changed: true, reason: "why" }), false);
  assert.equal(isFresh({ text: null, changed: true, reason: "why" }), false, "absent file");
});

test("the perf run JSON rides only beside a fresh perf baseline", () => {
  const out = { [RUN_OUTPUTS[0]]: { text: "{}", changed: false } };
  assert.deepEqual(stageable({ ...out, [PERF]: { text: doc("old"), changed: false } }, "why"), []);
  assert.deepEqual(stageable({ ...out, [PERF]: { text: doc("why"), changed: true } }, "why"), [PERF, RUN_OUTPUTS[0]]);
});

test("merge: one writer per baseline, at least one baseline, provenance recorded", () => {
  const shards = [{ shard: 1, files: [] }, { shard: 2, files: [PHYS] }, { shard: 3, files: [] }, { shard: 4, files: [PERF, RUN_OUTPUTS[0]] }];
  assert.deepEqual(mergeStaged(shards).from, { [PHYS]: 2, [PERF]: 4, [RUN_OUTPUTS[0]]: 4 });
  assert.equal(mergeStaged([{ shard: 1, files: [PHYS] }, { shard: 3, files: [PHYS] }]).code, "two-writers");
  assert.equal(mergeStaged([{ shard: 1, files: [] }, { shard: 2, files: [] }]).code, "no-baseline");
  assert.equal(mergeStaged([{ shard: 1, files: [RUN_OUTPUTS[0]] }]).code, "no-baseline", "run JSON alone is no bless");
});

test("run 46814361366 end to end: 4 shard checkouts, one writer, one artifact holding only its file", () => {
  const tmp = mkTmpDir("bless-8188-");
  const shardsDir = path.join(tmp, "shards");
  const env = { ...cleanEnv(), APEX_BASELINE_REASON: "re-bless for #8151" };
  for (const n of [1, 2, 3, 4]) {
    const co = path.join(tmp, `co${n}`);
    for (const p of BASELINES) { fs.mkdirSync(path.dirname(path.join(co, p)), { recursive: true }); fs.writeFileSync(path.join(co, p), doc("old")); }
    initRepo(co); commitAll(co, "base");
    if (n === 2) fs.writeFileSync(path.join(co, PHYS), doc(env.APEX_BASELINE_REASON, "2026-12-02T05:10:00Z")); // the writer shard
    const out = path.join(shardsDir, `blessed-shard-physics-${n}`);
    const r = spawnSync(process.execPath, [CLI, "--stage", "--root", co, "--out", out], { env, encoding: "utf8" });
    assert.equal(r.status, 0, r.stderr);
  }
  const merged = path.join(tmp, "merged");
  const r = spawnSync(process.execPath, [CLI, "--merge", "--in", shardsDir, "--out", merged], { encoding: "utf8" });
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(merged, MANIFEST), "utf8")).from, { [PHYS]: "blessed-shard-physics-2" });
  assert.equal(JSON.parse(fs.readFileSync(path.join(merged, PHYS), "utf8"))._blessed.reason, env.APEX_BASELINE_REASON);
  assert.equal(fs.existsSync(path.join(merged, PERF)), false, "no stale perf copy from shards 1/3/4");
  // A run where no shard wrote: the merge exits 1, so no artifact is uploaded.
  fs.rmSync(path.join(shardsDir, "blessed-shard-physics-2"), { recursive: true });
  assert.equal(spawnSync(process.execPath, [CLI, "--merge", "--in", shardsDir, "--out", merged]).status, 1);
});

test("merge: one shard's artifact arrives flat in --in, without its own folder (#15516)", () => {
  const tmp = mkTmpDir("bless-15516-");
  const run = (name, manifest) => {
    const [inDir, out] = [path.join(tmp, name), path.join(tmp, `${name}-merged`)];
    for (const p of manifest.files) { fs.mkdirSync(path.dirname(path.join(inDir, p)), { recursive: true }); fs.writeFileSync(path.join(inDir, p), doc("why")); }
    fs.mkdirSync(inDir, { recursive: true });
    fs.writeFileSync(path.join(inDir, MANIFEST), JSON.stringify(manifest));
    return { out, r: spawnSync(process.execPath, [CLI, "--merge", "--in", inDir, "--out", out], { encoding: "utf8" }) };
  };
  for (const [name, manifest, shard] of [["unnamed", { files: [PHYS] }, "1"], ["named", { shard: "blessed-shard-physics-core-1", files: [PHYS] }, "blessed-shard-physics-core-1"]]) {
    const { out, r } = run(name, manifest);
    assert.equal(r.status, 0, r.stderr);
    assert.deepEqual(JSON.parse(fs.readFileSync(path.join(out, MANIFEST), "utf8")).from, { [PHYS]: shard });
    assert.equal(fs.readFileSync(path.join(out, PHYS), "utf8"), doc("why"));
  }
  const empty = run("empty", { files: [] });
  assert.equal(empty.r.status, 1, "a lone shard that wrote nothing is still no bless");
  assert.match(empty.r.stderr, /1 shard manifest\(s\) read/);
});

test("browser-group.yml: shards upload staged files only; one bless job publishes one artifact", () => {
  const wf = fs.readFileSync(path.join(ROOT, ".github/workflows/browser-group.yml"), "utf8");
  const lines = (src, re) => src.split("\n").map((l) => l.trim()).filter((l) => !l.startsWith("#") && re.test(l));
  const at = wf.indexOf("\n  bless:");
  const [group, bless] = [wf.slice(0, at), wf.slice(at)];
  // No committed baseline path is uploaded straight from a shard checkout (what shipped the stale copies).
  assert.deepEqual(lines(group, /tests\/data\/(perf-frametime|physics)-baseline/), []);
  assert.deepEqual(lines(group, /blessed-|bless-artifacts/), [
    "run: node tools/ci/bless-artifacts.mjs --stage --out artifacts/blessed-stage",
    "name: blessed-shard-${{ inputs.group }}-${{ matrix.shard }}",
    "path: artifacts/blessed-stage/",
  ]);
  assert.deepEqual(lines(bless, /^(needs:|pattern:|run:|name: blessed|path:)/), [
    "needs: group",
    "pattern: blessed-shard-${{ inputs.group }}-*",
    "path: artifacts/blessed-shards",
    "run: node tools/ci/bless-artifacts.mjs --merge --in artifacts/blessed-shards --out artifacts/blessed-baselines",
    "name: blessed-baselines-${{ inputs.group }}",
    "path: artifacts/blessed-baselines/",
  ]);
});

test("the bless job's sparse checkout holds bless-artifacts.mjs and every file it imports", () => {
  const wf = fs.readFileSync(path.join(ROOT, ".github/workflows/browser-group.yml"), "utf8");
  const bless = wf.slice(wf.indexOf("\n  bless:"));
  const block = bless.slice(bless.indexOf("sparse-checkout: |") + "sparse-checkout: |".length).split("\n").slice(1);
  const sparse = block.slice(0, block.findIndex((l) => !/^ {12}\S/.test(l))).map((l) => l.trim());
  // Walk the relative-import closure from the helper; each file must sit under a sparse path (cone mode: a dir).
  const seen = new Set();
  const walk = (rel) => {
    if (seen.has(rel)) return;
    seen.add(rel);
    const src = fs.readFileSync(path.join(ROOT, rel), "utf8");
    for (const [, spec] of src.matchAll(/^import\s[^;]*?from\s+"(\.{1,2}\/[^"]+)"/gm)) walk(path.posix.join(path.posix.dirname(rel), spec));
  };
  walk("tools/ci/bless-artifacts.mjs");
  const outside = [...seen].filter((f) => !sparse.some((d) => f.startsWith(d + "/")));
  assert.deepEqual(outside, [], `sparse-checkout ${JSON.stringify(sparse)} misses an import`);
  assert.ok(seen.has("tools/lib/cli-args.mjs"), "the walk found the helper's imports");
});
