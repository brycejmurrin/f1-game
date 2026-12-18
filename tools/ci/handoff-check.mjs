#!/usr/bin/env node
// handoff-check.mjs — before a handoff: is the pushed head this HEAD, and does the PR body hold exactly one handoff fence?
// @doc Handoff pre-check: origin branch head == local HEAD, and the PR body's one handoff fence names that head.
// @skill handoff
//
//   node tools/ci/handoff-check.mjs              # this branch and its open PR
//   node tools/ci/handoff-check.mjs --pr 11200   # that PR's body
//   node tools/ci/handoff-check.mjs --json
//
// Why (skill-creator review 2026-12-12, handoff): step 1 (`git ls-remote origin refs/heads/<branch>` equals
// `git rev-parse HEAD`) and step 2's "one fence" rule were compared by eye every handoff. This prints the three facts;
// the fix stays `git push -u origin <branch>` and `node tools/ci/gh-body.mjs --pr <n> --set …` / `--lease … --head`.
// Read-only. Exit 0 all ok, 1 a check failed, 2 usage.
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { api } from "./github-api.mjs";
import { isMain } from "../lib/is-main.mjs";
import { prArg } from "../lib/cli-args.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const USAGE = "usage: node tools/ci/handoff-check.mjs [<n> | --pr <n>] [--json]\nexit: 0 ok, 1 a check failed, 2 usage";
const FENCE_RE = /^```handoff[ \t]*$/gm;

/** Count of ```handoff fences in a body, skipping HTML comments (the PR template's examples). Pure. */
export function handoffFences(body) {
  return (String(body || "").replace(/<!--[\s\S]*?-->/g, "").match(FENCE_RE) || []).length;
}

/** The `head:` value of the first handoff fence, or null. Pure. */
export function fenceHead(body) {
  const m = /^```handoff[ \t]*\n([\s\S]*?)\n```/m.exec(String(body || "").replace(/<!--[\s\S]*?-->/g, ""));
  const h = m && /^head:\s*`?([0-9a-f]{7,40})/mi.exec(m[1]);
  return h ? h[1].toLowerCase() : null;
}

/** The verdict rows from read facts. Pure. */
export function handoffRows({ local, remote, branch, body, pr }) {
  const rows = [{ row: "pushed", ok: !!remote && remote === local,
    why: !remote ? `origin has no ${branch}: git push -u origin ${branch}` : remote === local ? `origin/${branch} = HEAD ${local.slice(0, 8)}`
      : `origin/${branch} ${remote.slice(0, 8)} != HEAD ${local.slice(0, 8)}: push (or pull) first` }];
  if (pr == null) return [...rows, { row: "pr", ok: false, why: "no open PR for this branch (skill steward §Open)" }];
  const n = handoffFences(body), fh = fenceHead(body);
  rows.push({ row: "one-fence", ok: n === 1, why: `${n} \`\`\`handoff fence(s) in PR #${pr}${n > 1 ? ": merge them into one" : ""}` });
  rows.push({ row: "fence-head", ok: !!fh && local.startsWith(fh), why: fh ? `head: ${fh}${local.startsWith(fh) ? "" : ` is stale (HEAD ${local.slice(0, 8)}): gh-body --lease … --head`}` : "no head: line in the fence" });
  return rows;
}

const git = (...a) => (spawnSync("git", a, { cwd: ROOT, encoding: "utf8" }).stdout || "").trim();

export function main(argv, { request = api, log = console.log } = {}) {
  if (argv.includes("--help") || argv.includes("-h")) { log(USAGE); return 0; }
  // The PR-argument contract (#13315): a bare <n> is --pr <n>, --k=v reads as --k v, anything else is refused.
  const parsed = prArg(argv, { bools: ["--json"] });
  if (parsed.error) { log(`${parsed.error}\n${USAGE}`); return 2; }
  const branch = git("rev-parse", "--abbrev-ref", "HEAD"), local = git("rev-parse", "HEAD");
  const remote = git("ls-remote", "origin", `refs/heads/${branch}`).split(/\s+/)[0] || null;
  let pr = parsed.pr, body = "";
  if (!pr) {
    const l = request(`pulls?state=open&head=${encodeURIComponent(`brycejmurrin:${branch}`)}&per_page=5`);
    pr = Array.isArray(l.json) && l.json[0] ? String(l.json[0].number) : null;
    body = pr ? l.json[0].body || "" : "";
  } else body = request(`pulls/${pr}`).json?.body || "";
  const rows = handoffRows({ local, remote, branch, body, pr });
  const ok = rows.every((r) => r.ok);
  if (argv.includes("--json")) log(JSON.stringify({ ok, branch, local, remote, pr, rows }, null, 1));
  else { log(`= handoff-check ${ok ? "ok" : "FIX"}: ${rows.map((r) => `${r.row}=${r.ok ? "yes" : "no"}`).join(" ")}`); rows.forEach((r) => log(`  ${r.ok ? "ok" : "NO"} ${r.row}: ${r.why}`)); }
  return ok ? 0 : 1;
}

if (isMain(import.meta.url)) process.exitCode = main(process.argv.slice(2));
