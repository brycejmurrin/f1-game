#!/usr/bin/env node
// @doc Draft node plan: keeps a draft PR's needed vm-a*/vm-b* node-suites rows only (#8013 m2).
// @section runner
/**
 * A DRAFT runs the vm shards its diff selects (#7837 F8, #8013 m2). Decision D1 (2026-10-16) took node-suites off
 * drafts; #7833 and #7824 then went red on the vm-a and vm-b rows at their first ready run, after SHIP. A draft now keeps only
 * the needed vm rows of the plan (`pick-unit-slices.mjs --needed-only`); page-a/page-b/slow stay ready-only.
 *
 *   node tools/ci/pick-unit-slices.mjs … --github-output | node tools/ci/lib/draft-node-slices.mjs --draft=<bool>
 * reads the `key=value` lines on stdin and appends them, filtered on a draft, to $GITHUB_OUTPUT (stdout without it).
 */
import fs from "node:fs";
import { fileURLToPath } from "node:url";

export const DRAFT_SLICES = ["vm-a1", "vm-a2", "vm-b1", "vm-b2", "vm-b3"];

/** @param {string} text the `key=value` output lines  @param {boolean} draft */
export function draftFilter(text, draft) {
  const lines = text.split("\n").filter(Boolean);
  if (!draft) return lines;
  const kv = new Map(lines.map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1)]));
  let rows = [];
  try { rows = JSON.parse(kv.get("slices") || "[]"); } catch { rows = []; }
  const keep = rows.filter((r) => DRAFT_SLICES.includes(r.slice) && r.needed !== "false");
  kv.set("slices", JSON.stringify(keep));
  kv.set("any_node", keep.length ? "true" : "false");
  return [...kv].map(([k, v]) => `${k}=${v}`);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === fs.realpathSync(process.argv[1])) {
  if (process.argv.includes("--help") || process.argv.includes("-h")) {
    console.log("usage: node tools/ci/pick-unit-slices.mjs … --github-output | node tools/ci/lib/draft-node-slices.mjs --draft=<true|false>\n  a draft keeps only its needed vm-a/vm-b rows; any other plan passes through. Writes $GITHUB_OUTPUT (stdout without it).");
    process.exit(0);
  }
  const draft = process.argv.includes("--draft=true");
  const out = draftFilter(fs.readFileSync(0, "utf8"), draft).join("\n") + "\n";
  if (process.env.GITHUB_OUTPUT) fs.appendFileSync(process.env.GITHUB_OUTPUT, out);
  else process.stdout.write(out);
}
