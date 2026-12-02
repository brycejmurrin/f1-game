#!/usr/bin/env node
// config-paths.mjs — which files of a PR (or a list) are config paths, and which label the PR needs (#8055 S6).
// @doc Classifies files (or a PR's) as protected / routine / plain config paths and names the `config-ok` the PR needs.
// @skill steward
//
//   node tools/ci/config-paths.mjs <file>…            # classify these paths
//   node tools/ci/config-paths.mjs --pr <n>           # classify the PR's changed files (renames: both names)
//   node tools/ci/config-paths.mjs … --json           # json keys: { files: [{ file, class }], counts: { protected, routine, plain }, needs }
//
// One line per file (`protected  tools/ci/ready-gate.mjs`), then `= config <needs>`:
//   none                      no config path: no label needed
//   config-ok (routine)       an agent's config-ok counts (the orchestrator adds it after reading the diff)
//   config-ok (Bryce's tap)   a PROTECTED path: only Bryce's own click counts; propose, do not make, the change
// The predicates are merge-gate's (isConfigPath / isProtectedConfigPath), IMPORTED, never copied: merge-gate.mjs is
// PROTECTED and its CLI has no classify mode (census #8046 B13).
// Exit: 0 ok, 2 usage, 3 cannot judge (no token / API error).
import { pathToFileURL } from "node:url";
import { isConfigPath, isProtectedConfigPath, filePaths, listAll, CONFIG_LABEL } from "./merge-gate.mjs";
import { api } from "./github-api.mjs";
import { makeFlags, CliArgError } from "../lib/cli-args.mjs";

const KNOWN_FLAGS = ["--pr", "--json", "--help"];
const USAGE = "usage: node tools/ci/config-paths.mjs <file>… | --pr <n> [--json]\n" +
  "  --pr <n>   the PR's changed files (pulls/<n>/files, every page; a rename counts both names)\n" +
  "  --json     json keys: { files: [{ file, class }], counts: { protected, routine, plain }, needs }\n" +
  "  class: protected (only Bryce's own config-ok) | routine (an agent's config-ok counts) | plain (no label)\n" +
  "exit: 0 ok, 2 usage, 3 cannot judge";

/** The class of one path. Pure. */
export const classOf = (f) => (isProtectedConfigPath(f) ? "protected" : isConfigPath(f) ? "routine" : "plain");

/** Classify paths → { files, counts, needs }. Pure. */
export function classify(paths) {
  const files = [...new Set((paths || []).map((p) => String(p).replace(/^\.\//, "")).filter(Boolean))].map((file) => ({ file, class: classOf(file) }));
  const counts = { protected: 0, routine: 0, plain: 0 };
  for (const f of files) counts[f.class]++;
  const needs = counts.protected ? `${CONFIG_LABEL} (Bryce's tap)` : counts.routine ? `${CONFIG_LABEL} (routine)` : "none";
  return { files, counts, needs };
}

export function main(argv, { log = console.log, request = api } = {}) {
  let F;
  try { F = makeFlags(argv, KNOWN_FLAGS); } catch (e) { if (!(e instanceof CliArgError)) throw e; log(`${e.message}\n${USAGE}`); return 2; }
  if (F.has("--help")) { log(USAGE); return 0; }
  const pr = F.flag("--pr");
  const positional = argv.filter((a, i) => !a.startsWith("--") && argv[i - 1] !== "--pr");
  if (pr !== undefined && !/^\d+$/.test(String(pr))) { log(`--pr needs a PR number\n${USAGE}`); return 2; }
  if (!pr && !positional.length) { log(USAGE); return 2; }
  let paths = positional;
  if (pr) {
    const r = listAll(`pulls/${pr}/files`, request);
    if (r.error) { log(`= config cannot-judge — pulls/${pr}/files: ${r.error}`); return 3; }
    paths = [...positional, ...filePaths(r.rows)];
  }
  const out = classify(paths);
  if (F.has("--json")) { log(JSON.stringify(out, null, 1)); return 0; }
  for (const f of out.files) log(`${f.class.padEnd(10)} ${f.file}`);
  log(`= config ${out.needs} — ${out.counts.protected} protected, ${out.counts.routine} routine, ${out.counts.plain} plain${pr ? ` (PR #${pr})` : ""}`);
  return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) process.exitCode = main(process.argv.slice(2));
