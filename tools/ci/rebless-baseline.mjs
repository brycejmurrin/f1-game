#!/usr/bin/env node
// @doc Re-bless menu-baseline goldens from a CI run: list moved -actual/-diff to review, --apply copies them.
// @skill css-play
//
// css-play step 5 (a TYPE-METRICS change invalidates a golden) was re-derived by hand each time: download the run's
// artifact, find the `-actual` PNGs, review them, copy only the moved ones over the golden. This does the finding and
// the copying; the REVIEW stays yours (never accept a golden blind). Default is a dry run.
//
//   node tools/ci/rebless-baseline.mjs --run <run-id>      # gh run download into artifacts/rebless/<run-id>/
//   node tools/ci/rebless-baseline.mjs --dir <downloaded artifact dir> [--only title-desktop,select-phone-landscape]
//        [--apply] [--json]
// A Playwright failure writes `<name>-actual.png` (+ `-diff.png`, `-expected.png`) under test-results/; the golden is
// tests/specs/menu-baseline.spec.js-snapshots/<name>-<project>-<platform>.png. An actual identical to its golden is
// not moved and is skipped; an actual with no golden is reported, never created.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { strictFlags } from "../lib/cli-args.mjs";
import { isMain } from "../lib/is-main.mjs";
import { ghSpawn } from "../lib/gh-cli.mjs";
import { assertOutputDir } from "../lib/output-paths.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
export const SNAP_DIR = "tests/specs/menu-baseline.spec.js-snapshots";

/** Every file under dir (relative paths), bounded. */
export function walk(dir, limit = 20000) {
  const out = [];
  const stack = [""];
  while (stack.length && out.length < limit) {
    const rel = stack.pop();
    for (const e of fs.readdirSync(path.join(dir, rel), { withFileTypes: true })) {
      const r = path.join(rel, e.name);
      if (e.isDirectory()) stack.push(r);
      else if (e.isFile()) out.push(r);
    }
  }
  return out;
}

/** Golden basename for an actual's stem: exactly `<stem>-<project>-<platform>.png` among the goldens, else null. */
export function goldenFor(stem, goldens) {
  const hits = goldens.filter((g) => {
    if (!g.startsWith(stem + "-") || !g.endsWith(".png")) return false;
    const rest = g.slice(stem.length + 1, -4).split("-");
    return rest.length === 2 && rest.every((p) => /^[a-z0-9_]+$/.test(p));
  });
  return hits.length === 1 ? hits[0] : null;
}

/** Plan: one row per `-actual.png`: { name, actual, diff, golden, action: copy|same|no-golden|ambiguous|filtered }. */
export function planRebless(files, goldens, { only = null, same = () => false } = {}) {
  const rows = [];
  for (const f of files.filter((x) => x.endsWith("-actual.png")).sort()) {
    const name = path.basename(f).slice(0, -"-actual.png".length);
    const diff = files.find((x) => path.dirname(x) === path.dirname(f) && path.basename(x) === `${name}-diff.png`) || null;
    const golden = goldenFor(name, goldens);
    let action = "copy";
    if (only && !only.includes(name)) action = "filtered";
    else if (!golden) action = goldens.some((g) => g.startsWith(name + "-")) ? "ambiguous" : "no-golden";
    else if (same(f, golden)) action = "same";
    rows.push({ name, actual: f, diff, golden, action });
  }
  const dup = rows.filter((r) => r.action === "copy").map((r) => r.golden).filter((g, i, a) => a.indexOf(g) !== i);
  for (const r of rows) if (dup.includes(r.golden) && r.action === "copy") r.action = "ambiguous";
  return rows;
}

export function format(rows, { dir, applied }) {
  if (!rows.length) return `no -actual.png under ${dir}: nothing moved (did the run fail menu-baseline?)`;
  const lines = rows.map((r) => `${r.action.padEnd(9)} ${r.name}${r.golden ? ` → ${SNAP_DIR}/${r.golden}` : ""}${r.diff ? `\n          review: ${path.join(dir, r.diff)}` : ""}`);
  const n = rows.filter((r) => r.action === "copy").length;
  lines.push(applied ? `copied ${n} golden(s); commit them with the CSS, then ask for the group again (needs-decision)`
    : `${n} to copy. REVIEW each actual/diff above, then re-run with --apply (or --only a,b --apply).`);
  return lines.join("\n");
}

const USAGE = `usage: node tools/ci/rebless-baseline.mjs (--run <run-id> | --dir <artifact dir>) [--only a,b] [--apply] [--json]
  Lists each moved menu-baseline -actual PNG with its -diff to review; --apply copies them over their goldens.`;

if (isMain(import.meta.url)) {
  const f = strictFlags(process.argv.slice(2), ["--run", "--dir", "--only", "--apply", "--json"], USAGE);
  try {
    let dir = f.flag("--dir");
    const run = f.flag("--run");
    if (!dir && !run) throw new Error(USAGE);
    if (!dir) {
      if (!/^\d{5,20}$/.test(run)) throw new Error("--run: a numeric Actions run id");
      dir = assertOutputDir(path.join(ROOT, "artifacts/rebless", run), ROOT);
      if (!fs.existsSync(dir)) {
        const r = ghSpawn(["run", "download", run, "-D", dir], { stdio: ["ignore", "inherit", "inherit"] });
        if (r.status !== 0) throw new Error(`gh run download ${run} failed (exit ${r.status}); download it yourself and pass --dir`);
      }
    }
    dir = path.resolve(dir);
    const snapAbs = path.join(ROOT, SNAP_DIR);
    const goldens = fs.readdirSync(snapAbs).filter((g) => g.endsWith(".png"));
    const same = (actual, golden) => fs.readFileSync(path.join(dir, actual)).equals(fs.readFileSync(path.join(snapAbs, golden)));
    const only = f.flag("--only") ? f.list("--only") : null;
    const rows = planRebless(walk(dir), goldens, { only, same });
    const apply = f.has("--apply");
    if (apply) for (const r of rows) if (r.action === "copy") fs.copyFileSync(path.join(dir, r.actual), path.join(snapAbs, r.golden));
    console.log(f.has("--json") ? JSON.stringify({ dir: path.relative(ROOT, dir) || dir, applied: apply, rows }, null, 2) : format(rows, { dir: path.relative(ROOT, dir) || dir, applied: apply }));
    process.exitCode = rows.some((r) => r.action === "ambiguous" || r.action === "no-golden") ? 1 : 0;
  } catch (e) {
    console.error(e.message);
    process.exit(1);
  }
}
