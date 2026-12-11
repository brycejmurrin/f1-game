#!/usr/bin/env node
// unowned-check.mjs — one line per PR for an UNOWNED hand-back (#10725 F2).
// @doc One line per PR: head sha, draft, labels, and non-plain config paths. Read-only.
// @skill dispatcher
//
//   node tools/ci/unowned-check.mjs <n> [<n>…]
//
// Replaces the orchestrator's inline `pulls/<n>` + `config-paths` loop. One `gh api` REST read of the pull
// and of its files (every page). Plain paths are omitted; a config path is `file:routine` or `file:protected`.
// Read-only: no writes. Exit: 0 ok, 2 usage, 3 a PR that cannot be read (the others still print).
import { pathToFileURL } from "node:url";
import { classify } from "./config-paths.mjs";
import { api } from "./github-api.mjs";
import { filePaths, listAll } from "./merge-gate.mjs";

const USAGE = "usage: node tools/ci/unowned-check.mjs <n> [<n>…]\n" +
  "  one line per PR: #<n> <head sha> draft=<true|false> labels=<a,b> config=<file:routine|protected,…>\n" +
  "  config lists non-plain config paths only (merge-gate's class); plain files are left out\n" +
  "  read-only gh api REST (pulls/<n> and pulls/<n>/files)\n" +
  "exit: 0 ok, 2 usage, 3 a PR that cannot be read";

/** One PR line from a pull payload and its file rows, or an UNREAD line when the pull has no head sha. Pure. */
export function checkLine(n, pull, fileRows) {
  const sha = pull?.head?.sha;
  if (!sha || typeof sha !== "string") return { ok: false, line: `#${n} UNREAD — pulls/${n}: no head sha` };
  const labels = (pull.labels || []).map((l) => (typeof l === "string" ? l : l?.name)).filter(Boolean).sort();
  const config = classify(filePaths(fileRows)).files.filter((f) => f.class !== "plain")
    .sort((a, b) => (a.file < b.file ? -1 : a.file > b.file ? 1 : 0));
  const cfg = config.map((f) => `${f.file}:${f.class}`).join(",") || "-";
  return { ok: true, line: `#${n} ${sha} draft=${pull.draft === true} labels=${labels.join(",") || "-"} config=${cfg}` };
}

export function main(argv, { log = console.log, request = api } = {}) {
  if (argv.includes("--help") && argv.length === 1) { log(USAGE); return 0; }
  const nums = argv.filter((a) => !a.startsWith("--"));
  if (!nums.length || nums.length !== argv.length || nums.some((n) => !/^[1-9]\d*$/.test(n))) { log(USAGE); return 2; }
  let unread = 0;
  for (const n of nums) {
    const pull = request(`pulls/${n}`);
    if (pull?.error || !pull?.json) { unread++; log(`#${n} UNREAD — pulls/${n}: ${pull?.error || "no json"}`); continue; }
    const files = listAll(`pulls/${n}/files`, request);
    if (files.error) { unread++; log(`#${n} UNREAD — pulls/${n}/files: ${files.error}`); continue; }
    const row = checkLine(n, pull.json, files.rows);
    if (!row.ok) unread++;
    log(row.line);
  }
  log(`= unowned-check ${nums.length - unread} ok, ${unread} unread`);
  return unread ? 3 : 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) process.exitCode = main(process.argv.slice(2));
