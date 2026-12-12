#!/usr/bin/env node
// garage-check — the garage/parts/livery node gates before any browser, in one call.
// @doc Garage node gates in one call: test:garage-unit, parts-ladder, factory-ai-setup and touched livery/crest units.
// @skill garage-parts-livery
//
// garage-parts-livery workflow.md step 7 ("Node gates before any browser") as a command, so nobody re-derives the
// list. Always: `npm run test:garage-unit` (tools/ci/run-group.mjs; includes parts-distinct-mesh), then
// `node --test tests/unit/parts-ladder.test.mjs tests/unit/factory-ai-setup.test.mjs`. Plus each EXTRA test whose
// source, or a tools/ module it imports (transitively), names a `js/…` file changed against --base (committed, staged, unstaged and untracked); `--all` runs every
// extra. The browser specs (parts-catalog, parts-physics) stay on the PR's CI (AGENTS.md rule 5).
//
//   node tools/car/garage-check.mjs                 # changed vs origin/<deploy>
//   node tools/car/garage-check.mjs --all
//   node tools/car/garage-check.mjs --plan --json   # print the commands, run nothing
//   node tools/car/garage-check.mjs --base HEAD~1

import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { isMain } from "../lib/is-main.mjs";
import { DEPLOY_BRANCH } from "../lib/repo.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const HELP = `garage-check — garage node gates before any browser

  node tools/car/garage-check.mjs [--base <ref>] [--all] [--plan] [--json]

  --base  git ref the changed paths are taken against (default origin/<deploy>)
  --all   run every extra livery/crest test, not only the ones the change touches
  --plan  print the commands and why, run nothing

Exit 1 when any command fails. Owned by garage-parts-livery.`;

/** Always run, in order. */
export const CORE = [
  { why: "test:garage-unit group", cmd: ["node", "tools/ci/run-group.mjs", "test:garage-unit"] },
  { why: "catalog ladder + factory AI setup", cmd: ["node", "--test", "tests/unit/parts-ladder.test.mjs", "tests/unit/factory-ai-setup.test.mjs"] },
];
/** Run when the change touches a js/ file the test's source names (or --all). Not members of test:garage-unit. */
export const EXTRAS = ["tests/unit/crest-marks.test.mjs", "tests/unit/cover-legibility.test.mjs", "tests/unit/livery-contrast.test.mjs"];

/** The `js/…` paths a test source mentions. */
export function jsRefs(src) {
  return [...new Set(String(src).match(/js\/[\w./-]+\.js/g) || [])];
}

/** Relative `tools/…mjs` imports of a source at `file` (repo-relative), as repo-relative paths. */
export function toolImports(src, file) {
  const out = [];
  for (const m of String(src).matchAll(/\bfrom\s+["'](\.{1,2}\/[^"']+\.mjs)["']|\bimport\s*\(\s*["'](\.{1,2}\/[^"']+\.mjs)["']/g)) {
    const rel = path.posix.normalize(path.posix.join(path.posix.dirname(file), m[1] || m[2]));
    if (rel.startsWith("tools/")) out.push(rel);
  }
  return out;
}

/** The `js/…` paths a test names, itself or through the tools/ modules it imports (transitively): a test that
 *  drives a vm loader in tools/ (livery-contrast.test → livery-contrast.mjs) names few files itself (#11494). */
export function testRefs(file, read = (f) => fs.readFileSync(path.join(ROOT, f), "utf8")) {
  const refs = new Set(), seen = new Set([file]), queue = [file];
  while (queue.length) {
    const f = queue.shift();
    let src;
    try { src = read(f); } catch { continue; }
    for (const r of jsRefs(src)) refs.add(r);
    for (const t of toolImports(src, f)) if (!seen.has(t)) { seen.add(t); queue.push(t); }
  }
  return [...refs];
}

/** The plan: CORE, then each extra whose refs meet `changed` (or every extra when `all`), with the matched paths. */
export function planChecks(changed, extraRefs, all = false) {
  const set = new Set(changed);
  const plan = CORE.map((c) => ({ ...c }));
  for (const [file, refs] of Object.entries(extraRefs)) {
    const hit = refs.filter((r) => set.has(r));
    if (all || hit.length) plan.push({ why: all && !hit.length ? "--all" : `touches ${hit.slice(0, 3).join(", ")}`, cmd: ["node", "--test", file] });
  }
  return plan;
}

function changedFiles(base) {
  const git = (args) => spawnSync("git", args, { cwd: ROOT, encoding: "utf8" });
  const diff = git(["diff", "--name-only", base]);
  if (diff.status !== 0) throw new Error(`garage-check: git diff ${base} failed: ${diff.stderr.trim()} (fetch it, or pass --base)`);
  const untracked = git(["ls-files", "--others", "--exclude-standard"]).stdout;
  return [...new Set(`${diff.stdout}\n${untracked}`.split("\n").map((s) => s.trim()).filter(Boolean))];
}

function main(argv) {
  if (argv.includes("--help") || argv.includes("-h")) { console.log(HELP); return; }
  const i = argv.indexOf("--base");
  const base = i >= 0 ? argv[i + 1] : `origin/${DEPLOY_BRANCH}`;
  const all = argv.includes("--all"), json = argv.includes("--json");
  const changed = all ? [] : changedFiles(base);
  const extraRefs = Object.fromEntries(EXTRAS.filter((f) => fs.existsSync(path.join(ROOT, f)))
    .map((f) => [f, testRefs(f)]));
  const plan = planChecks(changed, extraRefs, all);
  if (argv.includes("--plan")) {
    if (json) console.log(JSON.stringify({ base, changed: changed.length, plan }, null, 2));
    else for (const p of plan) console.log(`${p.cmd.join(" ")}    # ${p.why}`);
    return;
  }
  const results = [];
  for (const p of plan) {
    const t0 = Date.now();
    const r = spawnSync(p.cmd[0] === "node" ? process.execPath : p.cmd[0], p.cmd.slice(1), { cwd: ROOT, encoding: "utf8", maxBuffer: 256 << 20 });
    const ok = r.status === 0;
    results.push({ ...p, ok, ms: Date.now() - t0, tail: ok ? undefined : `${r.stdout || ""}${r.stderr || ""}`.trim().split("\n").slice(-25).join("\n") });
    if (!json) console.log(`${ok ? "ok  " : "FAIL"} ${p.cmd.join(" ")}  (${((Date.now() - t0) / 1000).toFixed(1)} s; ${p.why})`);
    if (!ok && !json) console.log(results.at(-1).tail);
  }
  if (results.some((r) => !r.ok)) process.exitCode = 1;
  if (json) console.log(JSON.stringify({ base, ok: !process.exitCode, results }, null, 2));
}

if (isMain(import.meta.url)) { try { main(process.argv.slice(2)); } catch (e) { console.error((e && e.message) || e); process.exitCode = 2; } }
