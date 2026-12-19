#!/usr/bin/env node
// sync-step.mjs — the standing sync worker's per-PR bookkeeping (skill `fleet` references/sync.md §Per PR;
// #9552 m2, #8584 E4). --all also runs `sync-pr --push` and the head check.
// @doc The sync worker's adopt and hand-back steps: the ADOPT comment, the lease, the needs-sync re-check.
//
//   node tools/ci/sync-step.mjs --pr <n> --adopt [--owner <host>:<id>]
//     posts `adopts PR #<n> — <owner> head <sha7>` unless the newest adoption is already this session's, writes the
//     lease (`owner: <owner> until <ISO>` via gh-body --set), then re-reads needs-sync as `brief.mjs sync` does.
//     exit 0 a sync is due (run sync-pr) · 1 no sync due: lease restored to `owner: landing …`, prints UNOWNED
//     · 4 a newer adoption by another session: prints HANDBACK, writes nothing · 2 usage · 3 could not read or write
//   node tools/ci/sync-step.mjs --pr <n> --handback [--owner <host>:<id>]
//     restores `owner: landing <owner> until <ISO>` and prints the `UNOWNED #<n> <head7>` line to send.
//   node tools/ci/sync-step.mjs --pr <n> --all [--owner <host>:<id>]   (Retro I3, #13548; ONE background task)
//     the four steps in order, stopping at the first that fails: --adopt (its exits as above), `sync-pr.mjs <branch>
//     --push`, the head check (the PR head moved off the adopted head), --handback (prints UNOWNED with the new head).
//     exit 0 all four · 1/3/4/5 as --adopt · 6 sync-pr failed or the head did not move: lease held (skill fleet
//     references/sync.md §Hand back)
//   --override-train  (orchestrator only) adopt although the PR is a car of an open train/ PR
//
// ABOARD (#13464): a push to a car mid-train drops it and can stale the whole train (trains #13458, #13463 closed stale
// after tip syncs pushed cars #13369, #13388). --adopt (and sync-pr.mjs, which imports readAboard) reads the open
// pulls list ONCE and the open trains' manifests with merge-train's pure trainManifest, as train-status.mjs does; a
// car prints `ABOARD #<n> train #<t>: wait for it to merge or close` and exits ABOARD_EXIT, with nothing written.
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { api as ghApi, DEPLOY } from "./github-api.mjs";
import { adoptLine, liveSync } from "./brief.mjs";
import { SYNC_VERDICTS } from "./needs-sync.mjs";
import { main as ghBody, LEASE_MAX_H } from "./gh-body.mjs";
import { ownerEvents } from "./lib/lease.mjs";
import { sameOwner, sessionOwner } from "./lib/write-guard.mjs";
import { getAll } from "./lib/gh-rows.mjs";
import { trainManifest, TRAIN_PREFIX } from "./merge-train.mjs";
import { prArg } from "../lib/cli-args.mjs";

const USAGE = "usage: node tools/ci/sync-step.mjs (<n> | --pr <n>) (--adopt | --handback | --all) [--owner <host>:<session id>] [--override-train]\n" +
  "  exit 0 sync due (--all: synced, pushed, handed back) · 1 no sync due (UNOWNED) · 2 usage · 3 read/write failed · 4 HANDBACK · 5 ABOARD an open train (--override-train: orchestrator only)\n" +
  "  · 6 (--all) sync-pr failed or the head did not move: lease held";
/** sync-step's exit when the PR is a car of an open train. */
export const ABOARD_EXIT = 5;
/** --all's exit when sync-pr fails or the pushed head did not move: the lease stays held for the hand-back. */
export const STOPPED_EXIT = 6;
const SYNC_PR = fileURLToPath(new URL("./sync-pr.mjs", import.meta.url));
/** The --all sync step: `sync-pr.mjs <branch> --push`, output inherited; returns its exit code. */
const runSyncPr = (branch) => spawnSync(process.execPath, [SYNC_PR, branch, "--push"], { stdio: "inherit" }).status ?? 1;
/** The one open-pulls read behind the ABOARD check: train PRs and car PRs both target the deploy branch. */
export const OPEN_PULLS = `pulls?state=open&base=${encodeURIComponent(DEPLOY)}&per_page=100`;

/** The open train whose manifest carries PR `pr` (or, with no number, the car whose ref is `branch`), from an open
 *  pulls list. The PR number is resolved from `branch` through the same list when not given. Pure.
 *  @returns {{ pr: number, train: number } | null} */
export function aboardTrain(pulls, { pr = null, branch = "" } = {}) {
  const rows = Array.isArray(pulls) ? pulls : [];
  const n = Number(pr) || rows.find((p) => branch && p?.head?.ref === branch)?.number || null;
  for (const t of rows) {
    if (!String(t?.head?.ref || "").startsWith(TRAIN_PREFIX) || t.state === "closed") continue;
    const car = (trainManifest(t.body)?.cars || []).find((c) => (n && c.pr === n) || (branch && c.ref === branch));
    if (car) return { pr: car.pr, train: t.number };
  }
  return null;
}

/** The ABOARD line. Pure. */
export const aboardLine = (a) => `ABOARD #${a.pr} train #${a.train}: wait for it to merge or close`;

/** One GET of the open pulls → { aboard } (null when not a car) | { error }. An unreadable list is an error: the
 *  caller refuses (a car pushed mid-train costs the whole train, a refused sync costs one re-run). */
export function readAboard(request, opts) {
  const r = request(OPEN_PULLS);
  if (r?.error || !Array.isArray(r?.json)) return { error: `open pulls unreadable: ${r?.error || "no list"}` };
  return { aboard: aboardTrain(r.json, opts) };
}
const FOOTER = "\n\n---\n_Generated by [Claude Code](https://claude.ai/code)_";

/** What --adopt does with the adoption comment, from the PR's comments. The newest owner act an adoption by `me` →
 *  skip (idempotent re-run); an adoption by `me` exists but the newest owner act is another session's adoption →
 *  handback; else post. Pure. @returns {"post"|"skip"|"handback"} */
export function adoptPlan(comments, number, me) {
  const evs = ownerEvents(comments, number);
  const last = evs[evs.length - 1];
  if (last?.kind === "adopt" && sameOwner(last.session, me)) return "skip";
  if (last?.kind === "adopt" && evs.some((e) => e.kind === "adopt" && sameOwner(e.session, me))) return "handback";
  return "post";
}

/** The Hand-off owner line: the live lease, or `landing` when the PR goes back to GitHub's land queue. Pure. */
export const leaseLine = (owner, nowMs, landing = false) =>
  `owner: ${landing ? "landing " : ""}${owner} until ${new Date(nowMs + LEASE_MAX_H * 3600e3).toISOString().replace(/\.\d{3}Z$/, "Z")}`;

export function main(argv, { request = ghApi, log = console.log, env = process.env, now = Date.now,
  setOwner = (n, line) => ghBody(["--pr", String(n), "--set", line], { log }), check = (n) => liveSync(n, { api: request }),
  sync = runSyncPr } = {}) {
  if (argv.includes("--help") || argv.includes("-h")) { log(USAGE); return 0; }
  // The PR-argument contract (#13315): a bare <n> is --pr <n>, --k=v reads as --k v, an unknown flag is refused.
  const parsed = prArg(argv, { values: ["--owner"], bools: ["--adopt", "--handback", "--all", "--override-train"] });
  if (parsed.error) { log(`sync-step: ${parsed.error}\n${USAGE}`); return 2; }
  argv = parsed.argv;
  const at = (f) => { const i = argv.indexOf(f); return i >= 0 ? argv[i + 1] : null; };
  const n = at("--pr"), all = argv.includes("--all"), back = argv.includes("--handback");
  const adopt = argv.includes("--adopt") || all;
  const owner = at("--owner") || sessionOwner(env);
  if (!/^\d{1,7}$/.test(n || "") || [argv.includes("--adopt"), back, all].filter(Boolean).length !== 1) { log(USAGE); return 2; }
  if (!owner) { log(`sync-step: no session owner (not a cloud session): pass --owner <host>:<id>\n${USAGE}`); return 2; }
  const pr = request(`pulls/${n}`);
  const head7 = String(pr?.json?.head?.sha || "").slice(0, 7);
  if (pr?.error || !head7) { log(`sync-step: cannot read PR #${n}: ${pr?.error || "no head sha"}`); return 3; }
  const landing = (why, h7 = head7) => {
    if (setOwner(n, leaseLine(owner, now(), true)) !== 0) { log(`sync-step: restoring owner: landing on #${n} failed; set it by hand`); return 3; }
    log(`UNOWNED #${n} ${h7}${why ? `   (${why})` : ""}`);
    return null;
  };
  if (back) return landing("") ?? 0;

  if (!argv.includes("--override-train")) {
    const a = readAboard(request, { pr: Number(n), branch: pr.json?.head?.ref || "" });
    if (a.error) { log(`sync-step: ${a.error}; nothing written (an open train's cars are never adopted for a sync)`); return 3; }
    if (a.aboard) { log(`${aboardLine(a.aboard)}   (nothing written; the orchestrator alone may pass --override-train)`); return ABOARD_EXIT; }
  } else log("sync-step: --override-train: the open-train check is skipped (orchestrator only)");

  let comments;
  try { comments = getAll(request, `issues/${n}/comments`); } catch (e) { log(`sync-step: cannot read #${n} comments: ${e.message}`); return 3; }
  const plan = adoptPlan(comments, n, owner);
  if (plan === "handback") { log(`HANDBACK #${n} adopted   (a newer adoption by another session; nothing written)`); return 4; }
  if (plan === "post") {
    const c = request(`issues/${n}/comments`, { method: "POST", body: { body: adoptLine(n, owner, head7) + FOOTER } });
    if (c?.error) { log(`sync-step: posting the adoption on #${n} failed: ${c.error}`); return 3; }
    log(`posted: ${adoptLine(n, owner, head7)}`);
  } else log(`sync-step: the newest adoption on #${n} is already yours; not re-posted`);
  if (setOwner(n, leaseLine(owner, now())) !== 0) { log(`sync-step: writing the lease on #${n} failed`); return 3; }

  const live = check(n);
  if (live.error) { log(`sync-step: ${live.error}; lease held: re-run, or --handback`); return 3; }
  if (!SYNC_VERDICTS.includes(live.verdict)) return landing(`needs-sync reads \`${live.verdict}\`: no sync due, no push`) ?? 1;
  if (!all) {
    log(`= sync-step adopted #${n} — needs-sync ${live.verdict} on ${String(live.head).slice(0, 7)}: run node tools/ci/sync-pr.mjs ${live.branch} (background)`);
    return 0;
  }
  return syncAndHandBack({ n, live, sync, request, log, landing });
}

/** --all steps 2-4 after a due adoption: sync-pr --push, the head check, the hand-back. Stops at the first failure
 *  with STOPPED_EXIT and the lease held (skill fleet references/sync.md §Hand back). */
function syncAndHandBack({ n, live, sync, request, log, landing }) {
  const from7 = String(live.head).slice(0, 7);
  log(`= sync-step --all #${n} — needs-sync ${live.verdict} on ${from7}: step 2/4 node tools/ci/sync-pr.mjs ${live.branch} --push`);
  const rc = sync(live.branch);
  if (rc !== 0) {
    log(`STOPPED #${n} at sync: sync-pr exit ${rc}; lease held — a hand conflict goes to the conflict-resolver, else HANDBACK #${n} <why> (skill fleet references/sync.md §Hand back)`);
    return STOPPED_EXIT;
  }
  const pr = request(`pulls/${n}`);
  const to = String(pr?.json?.head?.sha || "");
  if (pr?.error || !to) { log(`STOPPED #${n} at the head check: cannot re-read the PR: ${pr?.error || "no head sha"}; lease held`); return STOPPED_EXIT; }
  if (to.slice(0, 7) === from7) { log(`STOPPED #${n} at the head check: the head is still ${from7}, so the push did not land; lease held`); return STOPPED_EXIT; }
  log(`= sync-step --all #${n} — step 3/4 head ${from7} → ${to.slice(0, 7)}; step 4/4 hand back`);
  return landing("", to.slice(0, 7)) ?? 0;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) process.exitCode = main(process.argv.slice(2));
