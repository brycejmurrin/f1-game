#!/usr/bin/env node
// run-group.mjs — run one tests/groups.json script's files (optionally minus what Structural guards ran).
// @doc Runs every node `npm run test:<group>` from tests/groups.json; `--skip-tf` drops what the guards shards ran.
//
//   node tools/ci/run-group.mjs test:steering-unit           # every file in the group
//   node tools/ci/run-group.mjs test:steering-unit --skip-tf # omit tooling-fast overlap
//   npm run test:steering-unit -- --test-name-pattern=brake  # forwarded --opt / --opt=value reach every phase
//   node tools/ci/run-group.mjs test:sweeps --files=a.test.mjs,b.test.mjs  # a slice of the group (ci.yml's sweeps shards)
//
// package.json's node `test:*` lines are `node tools/ci/run-group.mjs test:<x>` (#5427 item 4), so
// adding a test file edits tests/groups.json alone. An unknown group, a non-node group or an empty
// file list exits non-zero with a message: it never runs zero tests and passes.
// ci.yml's vm-a1 / vm-a2 / slow arms add --skip-tf when the node-plan sets NODE_PLAN_SKIP_TF=1
// (pull_request matched plans only). Empty AFTER that filter → exit 0 with SKIPPED.
// --files=<a,b,…> (#10270): run only those members of the group, still under the per-file verdict. ci.yml's sweeps
// shards used a bare `node --test <slice>`, which passes a file that process.exit(0)s mid-run. A name outside the
// group is refused (exit 2); an empty list exits 0 with SKIPPED and never falls back to whole-repo discovery.
//
// WHAT --skip-tf SUBTRACTS (audit W6, 2026-11-10). It used to drop EVERY
// tooling-fast member. On a pull request whose diff is only js/ or css/ the
// guards shards run `tooling-fast --changed` — a SELECTION — so a member they
// did not select ran in no PR job at all: game-vm, physics-characterization-vm,
// real-replay-vm, red-flag-fuel-vm, session-entry-vm, lockup-bench-vm and the
// real-replay-* files on a js/game.js diff. It now drops exactly the files
// guardsRanFiles() (tooling-fast.mjs) says the shards ran for this event and
// diff; when that cannot be computed (no deploy base) it drops nothing.
import { spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { TOOLING_FAST_FILES, changedVsDeploy, guardsRanFiles, syncMergePaths } from "./tooling-fast.mjs";
import { groupDef, loadGroups } from "../gen/gen-test-groups.mjs";
import { checkPhase, nodeGroupPhases, phaseFiles, verdictPath, withFileVerdict } from "./run-node-group.mjs";

const require = createRequire(import.meta.url);
const { augmentNodeCompileCache } = require("../lib/node-compile-cache.cjs");

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");

export const USAGE = "usage: node tools/ci/run-group.mjs test:<group> [--skip-tf] [--opt[=value] …]";

/** True when argv asks for help (`--help` / `-h`). Help is handled before parseRunGroupArgs or any test phase. */
export function wantsRunGroupHelp(argv) {
  return argv.includes("--help") || argv.includes("-h");
}

/** Help text: with a `test:<group>` name, the group's kind and files; otherwise the usage line and every node group. */
export function formatRunGroupHelp(argv, doc = loadGroups()) {
  const rest = argv.filter((a) => a !== "--help" && a !== "-h");
  const script = rest[0] && /^test(:[\w-]+)?$/.test(rest[0]) ? rest[0] : null;
  const lines = [USAGE, ""];
  if (script) {
    try {
      const entry = groupDef(script, doc, "node");
      lines.push(`${script} (${entry.kind})`);
      for (const f of entry.files) lines.push(`  ${f}`);
    } catch (e) {
      lines.push(String(e && e.message || e));
    }
  } else {
    lines.push("node groups:");
    for (const name of Object.keys(doc.groups).filter((k) => doc.groups[k].kind === "node").sort()) {
      lines.push(`  ${name}`);
    }
  }
  return lines.join("\n");
}

/** Exit code for help mode: 2 when a `test:<group>` name is given but is not a node group. */
export function runGroupHelpExit(argv, doc = loadGroups()) {
  const rest = argv.filter((a) => a !== "--help" && a !== "-h");
  const script = rest[0] && /^test(:[\w-]+)?$/.test(rest[0]) ? rest[0] : null;
  if (!script) return 0;
  try {
    groupDef(script, doc, "node");
    return 0;
  } catch {
    return 2;
  }
}

/** `ran`: the files Structural guards ran (guardsRanFiles().files). Omitted, it
 *  is the whole floor — the full-mode answer, kept for pure callers. */
export function filesFor(script, { skipTf = false, doc = loadGroups(), ran = null, only = null } = {}) {
  let entry;
  try { entry = groupDef(script, doc, "node"); } catch (e) { throw new Error(`run-group: ${e.message}`); }
  let files = [...entry.files];
  if (only) {
    const outside = only.filter((f) => !files.includes(f));
    if (outside.length) throw new Error(`run-group: --files names ${outside.length} file(s) outside ${script}: ${outside.join(" ")}`);
    const want = new Set(only);
    files = files.filter((f) => want.has(f));
  }
  if (!skipTf) return files;
  const drop = new Set(ran || TOOLING_FAST_FILES);
  return files.filter((f) => !drop.has(f));
}

/** What the guards shards ran on THIS checkout and event (ci.yml sets
 *  GITHUB_EVENT_NAME; node-suites checks out with fetch-depth 0 like guards).
 *  No deploy base → nothing is known to have run → drop nothing. */
export function liveGuardsRan(env = process.env) {
  try {
    const { paths, base } = changedVsDeploy();
    const r = guardsRanFiles(paths, env.GITHUB_EVENT_NAME, { synced: syncMergePaths(), diffBase: base.ref });
    return { ...r, base };
  } catch (e) {
    return { mode: "unknown", reason: String(e && e.message || e).split("\n")[0], files: [] };
  }
}

/** Filtering changes membership only: generated flags and exclusive phases
 * still apply to every remaining file. Empty selections never discover tests. */
export function runGroup(script, { skipTf = false, doc = loadGroups(), execute = spawnSync,
  env = process.env, cwd = ROOT, announce = console.log, ran = null, ranWhy = "", fileVerdict = true, extraArgs = [], only = null } = {}) {
  const files = filesFor(script, { skipTf, doc, ran, only });
  if (only && !files.length) { announce(`SKIPPED ${script} (--files names no file${skipTf ? " left after the guards filter" : ""})`); return 0; }
  if (!files.length) { announce(`SKIPPED ${script} (Structural guards already ran every file${ranWhy ? `; ${ranWhy}` : ""})`); return 0; }
  if (skipTf) announce(`run-group ${script}: ${files.length} to run (skipped ${doc.groups[script].files.length - files.length} Structural guards ran${ranWhy ? `; ${ranWhy}` : ""})`);
  const phases = nodeGroupPhases({ ...doc.groups[script], files }, doc.isolatedFiles, extraArgs);
  const childEnv = { ...env, ...augmentNodeCompileCache(env, cwd) };
  delete childEnv.NODE_TEST_CONTEXT;
  // Exit 0 is checked per file (run-node-group.mjs fileVerdicts): a file that
  // process.exit(0)s before its tests used to pass the whole group.
  for (const phase of phases) {
    const dest = fileVerdict ? verdictPath(cwd) : null;
    const args = (dest && withFileVerdict(phase, dest)) || phase;
    const r = execute(process.execPath, args, { cwd, stdio: "inherit", env: childEnv });
    if (r.error || r.signal || r.status !== 0) { if (dest) checkPhase([], dest, { root: cwd }); return r.status || 1; }
    if (args !== phase && !checkPhase(phaseFiles(phase), dest, { root: cwd })) return 1;
  }
  return 0;
}

/** argv → { script, skipTf, only?, extraArgs }. The group comes first; `--skip-tf` and `--files=<a,b>` (only: the
 * slice, [] when empty, no key when absent) are ours; a bare `--` is dropped (npm already strips the first); everything
 * else is forwarded to every phase, where nodeGroupPhases refuses a path or a separate option value. */
export function parseRunGroupArgs(argv) {
  const [script, ...rest] = argv;
  if (!script || !/^test(:[\w-]+)?$/.test(script)) throw new Error(USAGE);
  const filesArg = rest.filter((a) => a.startsWith("--files="));
  if (filesArg.length > 1) throw new Error("run-group: --files given more than once");
  const only = filesArg.length ? filesArg[0].slice("--files=".length).split(",").map((f) => f.trim()).filter(Boolean) : null;
  return { script, skipTf: rest.includes("--skip-tf"), ...(only ? { only } : {}),
    extraArgs: rest.filter((a) => a !== "--skip-tf" && a !== "--" && !a.startsWith("--files=")) };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const argv = process.argv.slice(2);
  if (wantsRunGroupHelp(argv)) {
    const doc = loadGroups();
    console.log(formatRunGroupHelp(argv, doc));
    process.exit(runGroupHelpExit(argv, doc));
  }
  let code;
  try {
    const { script, skipTf, only, extraArgs } = parseRunGroupArgs(argv);
    filesFor(script, { only });   // an unknown / empty / non-node group or a --files name outside it fails here, before the guards lookup
    const g = skipTf ? liveGuardsRan() : null;
    // EVERY node group gets the per-file verdict (W25 row 13, 2026-11), not only an isolated group or a --skip-tf
    // arm: a bare `node --test` exits 0 when a test file calls process.exit(0) mid-run (the file reads as one
    // passing test and every test after the exit never runs), so a plain group could go green on a file that
    // never finished. (#5427 kept the old split when it folded the lines into this wrapper; this widens it.)
    const doc = loadGroups();
    code = runGroup(script, { skipTf, extraArgs, only, doc, fileVerdict: true, ran: g ? g.files : null,
      ranWhy: g ? `guards mode=${g.mode}${g.selection ? ` selection=${g.selection}` : ""}: ${g.reason}` : "" });
  } catch (e) {
    console.error(String(e && e.message || e));
    code = 2;
  }
  process.exit(code);
}
