#!/usr/bin/env node
// bless-artifacts.mjs — what the bless route (browser-group.yml `update_baseline`) publishes (#8188).
// @doc Bless route output: --stage keeps only the baselines a shard rewrote; --merge makes one blessed-baselines artifact.
// @skill steward
//
// The route runs a group sharded; only the shard whose spec honours APEX_UPDATE_BASELINE rewrites a baseline. The old
// "Blessed baselines" step uploaded the named files from EVERY shard, so the shards that ran no writer shipped their
// unchanged checkout copy under a sibling artifact name (run 46814361366: shard 2 fresh, shards 1/3/4 stale), and a
// later download could pick a stale one. Now:
//
//   --stage   (each shard)  copy into artifacts/blessed-stage/ only the baselines this shard REWROTE: the file differs
//                           from HEAD and its `_blessed.reason` is this run's APEX_BASELINE_REASON (the writers stamp a
//                           fresh `at`, so a rewrite always differs), plus the perf run's JSON when this shard made it.
//                           A shard that wrote nothing stages only its manifest.
//   --merge   (bless job)   read every shard's staged dir (named by its artifact, blessed-shard-<group>-<n>; a lone
//                           shard's files sit in --in itself), refuse
//                           a file staged by two shards and a run that staged no
//                           baseline at all, and write ONE tree (artifacts/blessed-baselines/) for one artifact.
//
// Pure core (stageable, mergeStaged) is unit-tested in tests/unit/bless-artifacts.test.mjs.
import fs from "node:fs";
import path from "node:path";
import { gitRun } from "../lib/git-run.mjs";
import { fileURLToPath } from "node:url";
import { exitIfHelp } from "../lib/cli-args.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");

/** The committed baselines the two APEX_UPDATE_BASELINE writers produce. */
export const BASELINES = Object.freeze(["tests/data/perf-frametime-baseline.json", "tests/data/physics-baseline.json"]);
/** Run output (gitignored) that rides with a fresh perf baseline; it exists only on the shard that measured. */
export const RUN_OUTPUTS = Object.freeze(["artifacts/perf-frametime/perf-frametime.json"]);
export const MANIFEST = "bless-manifest.json";

/** Is this baseline a fresh rewrite by this run? Pure: `text` is the working-tree file, `changed` whether git sees it
 *  differ from HEAD, `reason` this run's APEX_BASELINE_REASON. */
export function isFresh({ text, changed, reason }) {
  if (!changed || text == null) return false;
  let doc;
  try { doc = JSON.parse(text); } catch (_) { return false; }
  const want = String(reason || "").trim();
  return !!want && String(doc?._blessed?.reason || "").trim() === want;
}

/** The paths one shard stages. `files` maps a path to {text, changed} (text null = absent). Pure. */
export function stageable(files, reason) {
  const out = [];
  for (const p of BASELINES) if (isFresh({ ...(files[p] || {}), reason })) out.push(p);
  // The perf JSON is evidence for the perf baseline: ship it only beside a fresh one, never alone.
  if (out.includes(BASELINES[0])) for (const p of RUN_OUTPUTS) if (files[p]?.text != null) out.push(p);
  return out;
}

/** Merge the shards' manifests ({shard, files:[path]}) into {from: {path: shard}} or {code, error}. Pure. */
export function mergeStaged(manifests) {
  const from = {};
  for (const m of manifests) {
    for (const p of m.files || []) {
      if (from[p] !== undefined) return { code: "two-writers", error: `${p} was staged by shard ${from[p]} and shard ${m.shard}; a bless run has one writer per baseline` };
      from[p] = m.shard;
    }
  }
  if (!BASELINES.some((p) => from[p] !== undefined)) {
    return { code: "no-baseline", error: `no shard rewrote a baseline (${manifests.length} shard manifest(s) read); did the group run a writer spec with APEX_UPDATE_BASELINE=1?` };
  }
  return { from };
}

export const USAGE = `usage: node tools/ci/bless-artifacts.mjs --stage [--root dir] [--out dir]
       node tools/ci/bless-artifacts.mjs --merge [--in dir] [--out dir]
  --stage  (each bless shard) copy only the baselines this shard rewrote (env APEX_BASELINE_REASON) into --out
  --merge  (the bless job) merge every shard's staged dir under --in into one tree at --out; exit 1 on two writers
           of one baseline or no rewritten baseline`;

const arg = (name, dflt) => {
  const i = process.argv.indexOf(name);
  return i > 0 && process.argv[i + 1] ? process.argv[i + 1] : dflt;
};
const copy = (src, dst) => { fs.mkdirSync(path.dirname(dst), { recursive: true }); fs.copyFileSync(src, dst); };

// --root (default the repo) lets the unit test stage from a throw-away checkout.
function stage() {
  const root = path.resolve(arg("--root", ROOT));
  const out = path.resolve(root, arg("--out", "artifacts/blessed-stage"));
  const reason = process.env.APEX_BASELINE_REASON || "";
  const files = {};
  for (const p of [...BASELINES, ...RUN_OUTPUTS]) {
    const abs = path.join(root, p);
    const text = fs.existsSync(abs) ? fs.readFileSync(abs, "utf8") : null;
    const diff = gitRun(["diff", "--quiet", "HEAD", "--", p], { cwd: root });
    files[p] = { text, changed: diff.code === 1 };
  }
  const picked = stageable(files, reason);
  fs.rmSync(out, { recursive: true, force: true });
  fs.mkdirSync(out, { recursive: true });
  for (const p of picked) copy(path.join(root, p), path.join(out, p));
  fs.writeFileSync(path.join(out, MANIFEST), JSON.stringify({ files: picked }, null, 2) + "\n");
  console.log(`bless stage: ${picked.length ? picked.join(", ") : "no baseline rewritten here"}`);
}

function merge() {
  const inDir = path.resolve(ROOT, arg("--in", "artifacts/blessed-shards"));
  const out = path.resolve(ROOT, arg("--out", "artifacts/blessed-baselines"));
  const hasManifest = (d) => fs.existsSync(path.join(d, MANIFEST));
  // download-artifact unpacks a lone matching artifact into `path` itself, with no folder named after it (#15516).
  const flat = hasManifest(inDir);
  const dirs = flat ? [inDir] : fs.existsSync(inDir) ? fs.readdirSync(inDir).map((d) => path.join(inDir, d)).filter(hasManifest) : [];
  const manifests = dirs.map((d) => {
    const m = JSON.parse(fs.readFileSync(path.join(d, MANIFEST), "utf8"));
    return { ...m, dir: d, shard: flat ? m.shard ?? "1" : path.basename(d) };
  });
  const res = mergeStaged(manifests);
  if (res.error) { console.error(`::error::bless merge: ${res.error}`); process.exit(1); }
  fs.rmSync(out, { recursive: true, force: true });
  for (const m of manifests) for (const p of m.files) copy(path.join(m.dir, p), path.join(out, p));
  fs.writeFileSync(path.join(out, MANIFEST), JSON.stringify({ from: res.from }, null, 2) + "\n");
  for (const [p, s] of Object.entries(res.from)) console.log(`bless merge: ${p} ← shard ${s}`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  exitIfHelp(process.argv.slice(2), USAGE);
  if (process.argv.includes("--stage")) stage();
  else if (process.argv.includes("--merge")) merge();
  else { console.error(USAGE); process.exit(2); }
}
