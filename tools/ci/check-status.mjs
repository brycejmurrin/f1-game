#!/usr/bin/env node
// check-status.mjs — the /check answer in its six-line shape, from one call.
// @doc /check status: PR state, head pushed/dirty, the = ci line, the gate status, newest local log verdict, live.
// @skill check
//
//   node tools/ci/check-status.mjs                 # this branch's PR (any state)
//   node tools/ci/check-status.mjs --pr 11200      # that PR
//   node tools/ci/check-status.mjs --live-sha <sha> # adds the live line: merge-base --is-ancestor head <live sha>
//   node tools/ci/check-status.mjs --json
//
// Why (skill-creator review 2026-12-12, check): the five-step status read (session-status, ci-watch --once, the gate
// status GET, the newest log's verdict, the live merge-base) was re-derived on every /check. This composes them:
// session-status's collect() and parseVerdict(), ci-watch's own `--once` line (spawned, so the verdict word is the
// one ci-watch prints), and the newest `context: gate` commit status. The live sha comes from agent deploy-research
// (never curl github.io here): without --live-sha the live line says unknown. Read-only. Exit 0, 1 when the PR
// or its commit statuses cannot be read (#16087: a 403 used to print `PR none` and exit 0), 2 usage.
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { api } from "./github-api.mjs";
import { collect, parseVerdict } from "./session-status.mjs";
import { ageWord, STALE_MIN } from "./lib/merge-status.mjs";
import { isMain } from "../lib/is-main.mjs";
import { prArg } from "../lib/cli-args.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const USAGE = "usage: node tools/ci/check-status.mjs [<n> | --pr <n>] [--live-sha <sha>] [--json]\n" +
  "  prints the /check shape: PR, head, CI, gate, run, live (a line that does not apply is dropped)";

/** Newest `context: gate` status of a head's statuses list → { state, description, age, stale } | null. Pure.
 *  `age` and `stale` are pr-board's MERGE column words (lib/merge-status.mjs ageWord, STALE_MIN): a pending or
 *  success gate older than STALE_MIN is STALE. Without them a 74-min-old `pending` read as live progress (check
 *  review 2026-12-14, #11958: check-status said `gate: pending`, pr-board said `waiting 1h STALE`). */
export function gateStatus(statuses, now = Date.now()) {
  const at = (s) => Date.parse(s.updated_at || s.created_at);
  const g = (statuses || []).filter((s) => s.context === "gate").sort((a, b) => at(b) - at(a))[0];
  if (!g) return null;
  const mins = (now - at(g)) / 60000;
  return { state: g.state, description: g.description || "", age: Number.isFinite(mins) ? ageWord(mins) : "?",
    stale: (g.state === "pending" || g.state === "success") && mins >= STALE_MIN };
}

/** The `= ci …` line out of ci-watch's output, or null. Pure. */
export const ciLine = (text) => String(text || "").split("\n").map((l) => l.trim().replace(/^\[ci-watch\]\s*/, ""))
  .filter((l) => l.startsWith("= ci ")).pop() || null;

/** A test-run log's verdict, or null for any other log. Pure.
 *  artifacts/logs/ also holds non-test dumps (a skill inventory, a CI job log, a run-f1-game transcript); the newest
 *  one used to take the run line and read as `no verdict yet (running …)` (check review 2026-12-14: skill-doctor.log).
 *  A test run carries a tooling-fast, test-bg, deploy or preflip marker, or a `= run` / `= bg exit` trailer. The
 *  verdict is session-status's parseVerdict (tooling-fast and preflip lines included); a log it has no summary for falls back to its closing
 *  `= <tool> passed|failed …` line. */
export function runVerdict(text) {
  const t = String(text || "");
  if (!/^(?:\[(?:tooling-fast|test-bg|deploy|preflip)\] |\[\d{2}:\d{2}:\d{2}\] = run |= (?:run|bg exit|deploy|tooling-fast|preflip) )/m.test(t)) return null;
  const v = parseVerdict(t);
  const closing = [...t.matchAll(/^= [\w-]+ (?:passed|failed)\b.*$/gm)].pop();
  return v.startsWith("no verdict yet") && closing ? closing[0] : v;
}

/** The newest test-run log written after the head commit → `<verdict> (<log>)`, or null. Pure over
 *  [{ log, verdict, mtimeMs }]; a null verdict (not a test-run log, runVerdict) is skipped. */
export function newestRun(logs, headTimeMs) {
  const l = logs.filter((x) => x.verdict && x.mtimeMs > headTimeMs).sort((a, b) => b.mtimeMs - a.mtimeMs)[0];
  return l ? `${l.verdict} (${l.log})` : null;
}

/** Deployed sha on an open answer: git ancestry first, GitHub compare when history is shallow or incomplete. Pure. */
export function liveVerdict(sha, liveSha, { isAncestor, isShallow, compare } = {}) {
  const s7 = liveSha.slice(0, 7);
  const unknown = `unknown (${s7}; shallow clone or missing commit: fetch and retry)`;
  const anc = (a, b) => { const c = isAncestor?.(a, b); return c == null ? null : c; };
  if (anc(sha, liveSha) === 0) return `yes (${s7})`;
  if (anc(liveSha, sha) === 0) return `no (${s7})`;
  if (!isShallow && anc(sha, liveSha) === 1) return `no (${s7})`;
  const st = compare?.(liveSha, sha);
  if (st === "identical" || st === "behind") return `yes (${s7})`;
  if (st === "ahead") return `no (${s7})`;
  return unknown;
}

/** The six lines. Pure. */
export function shape({ pr, branch, head, push, ci, gate, run, live }) {
  const state = !pr ? "none" : pr.merged_at ? "merged" : pr.state === "closed" ? "closed" : pr.draft ? "draft" : "ready";
  const prBranch = pr?.head?.ref ?? branch;
  const out = [`PR ${pr ? `#${pr.number} ` : ""}${state} · ${prBranch}`, `head ${String(head || "?").slice(0, 7)} · ${push}`];
  if (pr && !pr.merged_at && pr.head?.sha && head && pr.head.sha !== head) out.push(`  PR head is ${pr.head.sha.slice(0, 7)}, local ${head.slice(0, 7)}: push or sync first`);
  if (ci) out.push(`CI: ${ci}`);
  // STALE only on an open PR: a merged or closed PR's last gate is old by design.
  const stale = gate?.stale && pr && !pr.merged_at && pr.state !== "closed" ? " STALE" : "";
  if (pr) out.push(`gate: ${gate ? `${gate.state} ${gate.age}${stale} (${gate.description})` : "absent (expected on a draft or a PR without land)"}`);
  out.push(`run: ${run || "none"}`);
  if (live) out.push(`live: ${live}`);
  return out;
}

const git = (...a) => { const r = spawnSync("git", a, { cwd: ROOT, encoding: "utf8" }); return { code: r.status, out: (r.stdout || "").trim() }; };

export function main(argv, { request = api, log = console.log } = {}) {
  if (argv.includes("--help") || argv.includes("-h")) { log(USAGE); return 0; }
  // The PR-argument contract (#13315): a bare <n> is --pr <n>, --k=v reads as --k v, anything else is refused.
  const parsed = prArg(argv, { values: ["--live-sha"], bools: ["--json"] });
  if (parsed.error) { log(`${parsed.error}\n${USAGE}`); return 2; }
  argv = parsed.argv;
  const val = (f) => { const i = argv.indexOf(f); return i >= 0 ? argv[i + 1] : undefined; };
  const prNum = parsed.pr, liveSha = val("--live-sha");
  if (argv.includes("--live-sha") && !/^[0-9a-f]{7,40}$/i.test(liveSha || "")) { log(USAGE); return 2; }
  const s = collect();
  const head = git("rev-parse", "HEAD").out;
  const push = s.dirty.length ? `dirty (${s.dirty.length})` : s.unpushed == null ? "no upstream" : s.unpushed ? `unpushed (${s.unpushed})` : "pushed";
  const failed = (what, r) => {
    const error = `${what}: ${r.error}${r.message ? ` (${r.message})` : ""}`;
    log(argv.includes("--json") ? JSON.stringify({ error }, null, 1) : `= check-status error — reading ${error}`);
    return 1;
  };
  let pr = null;
  if (prNum) {
    const r = request(`pulls/${prNum}`);
    if (r.error) return failed(`PR #${prNum}`, r);
    pr = r.json || null;
  } else {
    const l = request(`pulls?state=all&head=${encodeURIComponent(`brycejmurrin:${s.branch}`)}&per_page=5`);
    if (l.error) return failed(`the PRs of ${s.branch}`, l);
    pr = Array.isArray(l.json) && l.json.length ? l.json[0] : null;
  }
  const sha = pr?.head?.sha || head;
  const st = pr ? request(`commits/${sha}/statuses?per_page=100`) : null;
  if (st?.error) return failed(`the commit statuses of PR #${pr.number}`, st);
  const gate = st ? gateStatus(st.json) : null;
  const cw = spawnSync(process.execPath, [path.join(ROOT, "tools/ci/ci-watch.mjs"), "--sha", sha, "--once"], { cwd: ROOT, encoding: "utf8", timeout: 90_000 });
  const ci = ciLine(`${cw.stdout}\n${cw.stderr}`) || "unknown (ci-watch printed no `= ci` line)";
  const headMs = Number(git("log", "-1", "--format=%ct", head).out) * 1000 || 0;
  const dir = path.join(ROOT, "artifacts/logs");
  // Only logs newer than the head are read: an older one cannot take the run line.
  const logs = fs.existsSync(dir) ? fs.readdirSync(dir).filter((f) => f.endsWith(".log"))
    .map((f) => ({ f, mtimeMs: fs.statSync(path.join(dir, f)).mtimeMs })).filter((x) => x.mtimeMs > headMs)
    .map(({ f, mtimeMs }) => ({ log: `artifacts/logs/${f}`, mtimeMs, verdict: runVerdict(fs.readFileSync(path.join(dir, f), "utf8")) })) : [];
  let live = null;
  if (liveSha) {
    const isShallow = git("rev-parse", "--is-shallow-repository").out === "true";
    live = liveVerdict(sha, liveSha, {
      isAncestor: (a, b) => git("merge-base", "--is-ancestor", a, b).code,
      isShallow,
      compare: (base, head) => {
        const c = request(`compare/${encodeURIComponent(base)}...${encodeURIComponent(head)}`);
        return c.json?.status;
      },
    });
  } else if (pr?.merged_at) live = "unknown (pass --live-sha from agent deploy-research)";
  else if (pr) live = "no (open, unmerged)";
  const lines = shape({ pr, branch: s.branch, head, push, ci, gate, run: newestRun(logs, headMs), live });
  log(argv.includes("--json") ? JSON.stringify({ lines, pr: pr && { number: pr.number, sha }, ci, gate, live }, null, 1) : lines.join("\n"));
  return 0;
}

if (isMain(import.meta.url)) process.exitCode = main(process.argv.slice(2));
