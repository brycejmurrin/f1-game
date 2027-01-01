#!/usr/bin/env node
/**
 * @doc Land stall watchdog: unmoved, parked, conflicted, red-folded or long-unboarded land PRs; idle train; queued jobs.
 * @section runner
 * @skill fleet
 *
 * Retro #7837 (F3): on 2026-12-01 ~24 green `land` PRs sat 1–6 h while every view read "fine". Three stalls had no
 * alarm: a merge gate that stopped moving (refused, or waiting on a tip that had moved), a train livelock (each screen
 * discarded with only a `= merge-train idle` log line, merge-train.mjs, while single PRs moved the tip), and land.yml's
 * short control jobs (post, arm, screen) queued behind saturated CI runners. This prints ONE line per stall, read by
 * the orchestrator's LIGHT routine onto the status page. GET requests only; it never writes.
 *
 *   LAND-STALL #<n> unmoved <age>: …    an open, ready `land` PR (no `hold`) whose newest `gate` commit status is older
 *                                       than UNMOVED_MIN (no gate at all: its updated_at). land.yml posts a new
 *                                       status on every re-gate, so an old one means nothing is measuring it.
 *   TRAIN-IDLE <age>: …                 no train is open, >= MIN_CARS PRs a train could board (lib/merge-status.mjs
 *                                       trainBoardable, merge-train carCandidates), and the newest `train/` PR was
 *                                       opened more than TRAIN_IDLE_MIN ago (or none in the recent page).
 *   CLEAN-UNARMED #<n> <age>: …         a `land` PR whose gate passed, mergeable_state `clean`, unarmed, the pass older
 *                                       than 30 min or measured on a moved tip (lib/merge-status.mjs): nothing will
 *                                       arm it (#7803 #7808, 2026-12-01). It replaces that PR's LAND-STALL line.
 *   STALE-GATE #<n> parked <age>: …     a `land` PR whose newest `gate` is land.yml's park ("waiting — … in flight;
 *                                       this PR boards the next train") while NO train has been open for more than
 *                                       PARK_IDLE_MIN: the park outlived every train and nothing measures the PR
 *                                       (land.yml's sweep re-gates a parked PR well inside that when it works). It
 *                                       replaces that PR's LAND-STALL line. The text names no train since CI review
 *                                       2026-12-03b #4, so "names a closed train" (#8353 row 1) is no longer a test.
 *   A CAR of an open train (a `train/` PR's manifest carries the PR at its head) gets neither LAND-STALL nor
 *   STALE-GATE: the train measures it and its build never reads the car's `gate` text (2026-12-03 23:47Z: 12 of 15
 *   STALE-GATE lines were cars of open train #8500). The train PR itself keeps its own LAND-STALL line.
 *   EXCLUDED #<n> <age>: <why>         a land PR named in the newest train's "Not in this train" list for at least
 *                                       EXCLUDE_MIN (the train's age). It replaces that PR's LAND-STALL line.
 *   STALL-IDLE <age>: …                 no train is open and a boardable car's gate has been green (passed, parked,
 *                                       or refused on `retest` alone) for more than STALL_IDLE_MIN since the later of
 *                                       its first green gate on this head and the newest train close; ONE line, each
 *                                       car with its minutes, oldest first; cars with a line above are left out
 *                                       (#9184 row 8).
 *   CONFIG-WAIT <k> car(s) …            ONE line: the land cars whose gate refuses on `config` (Bryce's config-ok),
 *                                       each with the minutes since the first such refusal on its head, for one
 *                                       Board / Needs line (#9184 row 6b).
 *   CONFIG-WAIT #<n> <age>: … → <who>   a parked land PR that still needs a `config-ok` or `ratchet-raise` label, with
 *                                       the files and who adds it: Bryce, or for a raise the orchestrator (#16210, real case #16245).
 *   CONFIG-VOID #<n> <age>: … → <act>   a land PR whose gate refuses `config` after it once carried config-ok (a sync
 *                                       voided it) and no session works it (ownerWorking): config-carry.mjs's verdict and
 *                                       who acts (orchestrator: carry routine; Bryce: tap (protected); owner or
 *                                       CONTINUE PR: re-read) (#9444 row 1).
 *   CONFLICT-STALL #<n> <age>: … → <act>   a ready `land` PR (no `hold`, not a car of an open train) whose
 *                                       mergeable_state is `dirty` and whose newest `gate` (land.yml stops re-gating a
 *                                       conflicting PR, so it dates the conflict; none: updated_at) is older than
 *                                       CONFLICT_STALL_MIN. D-090 auto-sync cures only mechanical conflicts; past this
 *                                       one needs a hand (#12729 R2). It replaces that PR's LAND-STALL line, and a
 *                                       younger conflict prints nothing (auto-sync's window).
 *   RED-FOLD #<n> <k>: … → <act>        a ready `land` PR that rode RED_FOLD_MIN or more red trains (pastTrains outcome
 *                                       `red`, any head) among the recent pulls (#12729 R3): the car may be the culprit.
 *   LAND-AGE #<n> <age>: …              a ready `land` PR not riding an open train whose oldest `gate` status on this
 *                                       head is older than LAND_AGE_MIN (boarding p90 4.1 h, max 9.2 h: #13080 R8). A
 *                                       push restarts the clock (a new head boards afresh); a CONFLICT-STALL PR gets none.
 *   LAND-QUEUE run <id> "<job>" queued <age>   a land.yml job still queued after QUEUE_MIN.
 *   TIP-RED <workflow> run <id> <age>: … → <act>   an open `tip-red:` bulletin on the Board (#1780: tip-alarm.mjs for a
 *                                       red Pages or nightly run, merge-train.mjs when a train's base run confirms its
 *                                       failed specs on the tip) not yet closed by a `tip-green:`. The act: an open
 *                                       `deploy:red` PR is the fix in flight (wait, sync after it lands); none →
 *                                       launch ONE `DEPLOY-RED <run id>` fixer, deduped with `brief.mjs dup
 *                                       --deploy-red <run id>` and exempt from admit 0 (#12051 fix 1: train #12026's
 *                                       base red had no owner while admit read 0).
 *   CODEX-SILENT <age>: …               the newest Codex orchestrator heartbeat on bus #8679 (a comment whose first line
 *                                       is `codex-heartbeat: <ISO UTC> codex:<task id> active|stopped`, edited each
 *                                       cycle; format in dispatcher other-hosts.md §Bus) says `active` and is older
 *                                       than CODEX_SILENT_MIN. No line when it says `stopped` or none was edited in
 *                                       BUS_HOURS (#12860: a 10-min Codex sweep went silent 46 h unnoticed).
 *
 *   node tools/ci/land-stall.mjs           # the lines, then `= land-stall none|<k> stall(s) (…)`
 *   node tools/ci/land-stall.mjs --json    # { stalls, requests, boardUnread? }
 *   node tools/ci/land-stall.mjs --exit-zero   # the same verdict, exit 0 on a stall: for routines, where a found
 *                                       stall is a finding, not a command failure (#12856). orch-cycle keeps the
 *                                       default: it reads code 1.
 *
 * Exit: 0 none (or any verdict with --exit-zero), 1 at least one stall or an unread Board, 2 bad args, 3 no token / API error.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { DEPLOY, REPO } from "./github-api.mjs";
import { createSnapshot } from "../lib/pr-snapshot.mjs";
import { exitIfHelp } from "../lib/cli-args.mjs";
import { mergeStatus, mergeLabel, mergeFlags, trainBoardable, ageWord, refusedRows } from "./lib/merge-status.mjs";
import { trainManifest, pastTrains } from "./merge-train.mjs";
import { judge, gateVoidsConfig, lineFor } from "./config-carry.mjs";
import { listAll, filePaths, configVerdict, configPushState, configLabelKind, generatedPkgCheck, ownerVeto,
  raiseRow, ratchetFiles, isProtectedConfigPath, isConfigPath, CONFIG_LABEL, RAISE_LABEL, GENERATED_PKG } from "./merge-gate.mjs";
import { OWNER, newestLabelEvent } from "./lib/provenance.mjs";
import { handoffLease, leaseState, leaseWord } from "./lib/lease.mjs";
import { openBulletins, bulletinAuthors, LABEL as DEPLOY_RED_LABEL } from "./tip-alarm.mjs";
import { dropStuckRuns } from "./lib/gh-rows.mjs";

export const UNMOVED_MIN = 60;
export const TRAIN_IDLE_MIN = 45;
export const MIN_CARS = 2;
export const QUEUE_MIN = 10;
/** Minutes with no train open after which a parked gate is a STALE-GATE: land.yml's sweep (cron :07/:37) re-gates a
 *  pending older than 15 min once no train rides, so a healthy park is rewritten well inside this. */
export const PARK_IDLE_MIN = 45;
/** Minutes a land PR may sit in the newest train's dropped list before land-stall prints EXCLUDED. */
export const EXCLUDE_MIN = 30;
/** Minutes a land PR may sit conflicted (mergeable_state `dirty`) before CONFLICT-STALL (#12729 R2): past D-090's
 *  auto-sync of mechanical conflicts, which runs inside the hour. */
export const CONFLICT_STALL_MIN = 120;
/** Red trains a PR may ride before RED-FOLD (#12729 R3). */
export const RED_FOLD_MIN = 2;
/** Minutes a land PR may wait unboarded on one head before LAND-AGE (#13080 R8: boarding p90 4.1 h, max 9.2 h). */
export const LAND_AGE_MIN = 360;
const TRAIN = "train/";
const isTrain = (p) => String(p?.head?.ref || "").startsWith(TRAIN);
/** Recent pulls of any state, newest first: the latest train/ PRs (opened, closed).
 *  https://docs.github.com/en/rest/pulls/pulls#list-pull-requests */
export const RECENT_PULLS = `pulls?state=all&base=${encodeURIComponent(DEPLOY)}&sort=created&direction=desc&per_page=50`;

/** True for land.yml's park: a waiting (pending) `gate` reading "… in flight; this PR boards the next train", as
 *  resolve and post write it (with or without a train's name: statuses from before 2026-12-04 name one). Pure. */
export const parkedGate = (ms) => ms?.state === "waiting" && /^= merge-gate waiting — .* in flight; this PR boards the next train/.test(String(ms.description || ""));

/** Map of car PR number → the open train carrying it AT THAT HEAD, from the open pulls (list rows carry the body
 *  with the merge-train manifest). A car that pushed since is no car: train cleanup releases it. Pure. */
export function openTrainCars(open = []) {
  const heads = new Map(open.map((p) => [p.number, String(p?.head?.sha || "").toLowerCase()]));
  const cars = new Map();
  for (const t of open.filter(isTrain)) {
    for (const c of trainManifest(t.body)?.cars || []) if (heads.get(c.pr) === c.head) cars.set(c.pr, t.number);
  }
  return cars;
}

/** When the newest train/ PR in `pulls` closed (merged or not), an ISO time, else null. Pure. */
export const lastTrainClose = (pulls = []) => pulls.filter(isTrain).map((p) => p.closed_at).filter(Boolean).sort().at(-1) || null;

/** `- #<n>: <why>` rows under the train body's "## Not in this train" heading. Pure. */
export function trainDrops(body) {
  const lines = String(body || "").split(/\r?\n/);
  const i = lines.findIndex((l) => l.trim() === "## Not in this train");
  if (i < 0) return [];
  const out = [];
  for (const l of lines.slice(i + 1)) {
    if (l.startsWith("## ")) break;
    const m = /^-\s+#(\d+):\s+(.+)$/.exec(l.trim());
    if (m) out.push({ pr: Number(m[1]), why: m[2].trim() });
  }
  return out;
}

/** The newest train/ PR among open and recent pulls (an open row wins over a closed row with the same number). Pure. */
export function newestTrain(open = [], recent = []) {
  const by = new Map();
  for (const p of recent || []) if (isTrain(p)) by.set(p.number, p);
  for (const p of open || []) if (isTrain(p)) by.set(p.number, p);
  return [...by.values()].sort((a, b) => (Date.parse(b.created_at || "") || 0) - (Date.parse(a.created_at || "") || 0) || (b.number - a.number))[0] || null;
}

/** Minutes a parked gate has gone with no train open, once past PARK_IDLE_MIN; else null. Counted from the newest
 *  train close, or from the park itself when it is newer or no close is known. `openTrains` is a Set of open train/
 *  PR numbers: any open train, or an unknown list (null), never flags. Pure. */
export function staleGate(ms, { openTrains = null, trainClosedAt = null, now = Date.now() } = {}) {
  if (!openTrains || openTrains.size || !parkedGate(ms)) return null;
  const since = Math.max(Date.parse(ms.at || "") || 0, Date.parse(trainClosedAt || "") || 0);
  const m = since ? (now - since) / 60000 : 0;
  return m > PARK_IDLE_MIN ? m : null;
}

/** Minutes a green car may wait with no train open before STALL-IDLE (#9184 row 8). */
export const STALL_IDLE_MIN = 30;

/** The head's `gate` statuses, newest first, kept while `keep(status)` holds: the current unbroken run. Pure. */
function gateRun(statuses, keep) {
  const g = (Array.isArray(statuses) ? statuses : []).filter((s) => s?.context === "gate")
    .sort((a, b) => Date.parse(b.created_at || 0) - Date.parse(a.created_at || 0));
  const run = [];
  for (const s of g) { if (!keep(s)) break; run.push(s); }
  return run;
}
/** Minutes since the OLDEST `gate` status on this head (land.yml posts one when `land` is added; a push starts a new
 *  head's list), else null. A full page (100) gives its oldest row: an under-count, never a false alarm. Pure. */
export function landAgeMinutes(statuses, now = Date.now()) {
  const t = (Array.isArray(statuses) ? statuses : []).filter((s) => s?.context === "gate").map((s) => Date.parse(s.created_at || "")).filter(Number.isFinite);
  return t.length ? (now - Math.min(...t)) / 60000 : null;
}

/** Map PR number → the red trains it rode ([train number], oldest first) among closed train rows (pastTrains). Pure. */
export function redRides(recent = []) {
  const out = new Map();
  for (const t of pastTrains(recent).filter((x) => x.outcome === "red").sort((a, b) => Date.parse(a.closed) - Date.parse(b.closed))) {
    for (const c of t.cars) out.set(c.pr, [...(out.get(c.pr) || []), t.number]);
  }
  return out;
}

const runSince = (run) => run.length ? Date.parse(run.at(-1).created_at || "") : NaN;

/** A gate that leaves the car ready to board: passed, parked for the next train, or refused on `retest` alone (the
 *  train re-tests it on the fold, #7837 F4). Pure. */
export const greenGate = (s) => s?.state === "success" || (s?.state === "pending" && parkedGate({ state: "waiting", description: s.description }))
  || (s?.state === "failure" && refusedRows(s.description).join() === "retest");

/** Minutes a car has been green on this head with no train open: from the later of its first green gate in the
 *  current run and the newest train close. Null when its newest gate is not green. Pure. */
export function idleMinutes(statuses, trainClosedAt = null, now = Date.now()) {
  const run = gateRun(statuses, greenGate);
  if (!run.length) return null;
  const since = Math.max(runSince(run) || 0, Date.parse(trainClosedAt || "") || 0);
  return since ? (now - since) / 60000 : null;
}

/** Minutes the gate has been parked on this head, over the current run. Null when it is not parked. Pure. */
export function parkedMinutes(statuses, now = Date.now()) {
  const since = runSince(gateRun(statuses, (s) => parkedGate(mergeStatus([s]))));
  return Number.isFinite(since) ? (now - since) / 60000 : null;
}

/** Minutes a car's gate has refused on `config` (Bryce's config-ok) on this head, from the first such refusal in the
 *  current run. Null when its newest gate is not a config refusal. Pure. */
export function configWaitMinutes(statuses, now = Date.now()) {
  const since = runSince(gateRun(statuses, (s) => s?.state === "failure" && refusedRows(s.description).includes("config")));
  return Number.isFinite(since) ? (now - since) / 60000 : null;
}

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const RATCHET_TABLE = "tests/data/ratchets.json";

/** Can these pulls/{n}/files rows raise a tree-wide ceiling? Only an added fragment whose deltas all fit `absorb` (the
 *  commit hook's --auto-raise writes those) is a sure no; anything else needs raiseRow's many reads. Pure. */
export function mayRaise(rows, absorb = {}) {
  const sum = {};
  for (const f of (rows || []).filter((r) => ratchetFiles(filePaths([r])).length)) {
    if (f.filename === RATCHET_TABLE || f.status !== "added") return true;
    let tree;
    try { tree = JSON.parse(String(f.patch || "").split("\n").filter((l) => l.startsWith("+")).map((l) => l.slice(1)).join("\n")).tree || {}; } catch { return true; }
    for (const [m, d] of Object.entries(tree)) sum[m] = (sum[m] || 0) + Number(d);
  }
  return Object.entries(sum).some(([m, d]) => !(d <= (absorb[m] || 0)));
}

/** The absorb table of this checkout's ratchets.json ({} when unread: every raise is then measured in full). */
function localAbsorb(root = ROOT) {
  try {
    const tree = JSON.parse(fs.readFileSync(path.join(root, RATCHET_TABLE), "utf8")).tree || {};
    return Object.fromEntries(Object.entries(tree).filter(([, v]) => v?.absorb > 0).map(([m, v]) => [m, v.absorb]));
  } catch { return {}; }
}

/** A `land` PR whose gate says nothing about its labels yet (parked behind a train), or refuses `config`: the ones to
 *  ask labelWaits about. `ms` = mergeStatus. Pure. */
export const mayWaitOnLabel = (ms) => parkedGate(ms) || (ms?.state === "refused" && (ms.rows || []).includes("config"));

/**
 * The labels this PR still needs, by merge-gate's own config and raise rows (GET only through `get`):
 * { waits: [{ label, who: "Bryce" | "orchestrator", stale, files }] }, or { error } when a read failed, so an unread PR
 * is never called waiting; `stale` = the label is on the PR but does not count. No wait either: a train (its cars carry
 * the labels), a pending verdict, and on routine paths a label whose adder this read cannot judge (a Codex
 * orchestrator's, D-083). Not seen, so silent: a tap shadowed by a comment (#13459) and a runner-policy change inside
 * tests/groups.json. `pr` = { number, head: { sha, ref }, labels }.
 */
export function labelWaits(pr, get, { root = ROOT, absorb = localAbsorb(root), owner = OWNER } = {}) {
  const n = pr.number, head = String(pr.head?.sha || "").toLowerCase(), headRef = pr.head?.ref || "", labels = names(pr);
  if (isTrain(pr)) return { waits: [] };
  const seen = new Map();
  let failed = null;
  const request = (p) => {
    if (!seen.has(p)) seen.set(p, get(p));
    const r = seen.get(p);
    if (r.error) failed ||= `${p.split("?")[0]}: ${r.error}`;
    return r;
  };
  const files = listAll(`pulls/${n}/files`, request);
  if (files.error) return { error: failed };
  const all = filePaths(files.rows);
  let config = all.filter(isConfigPath);
  const ratchets = mayRaise(files.rows, absorb) ? ratchetFiles(all) : [];
  if (!config.length && !ratchets.length) return { waits: [] };
  const ev = listAll(`issues/${n}/events`, request, (j) => j, 10);
  if (ev.error) return { error: ev.error };
  const waits = [];
  const generated = config.includes(GENERATED_PKG) && generatedPkgCheck({ head, base: DEPLOY, request }).ok;
  if (generated) config = config.filter((f) => f !== GENERATED_PKG);
  if (config.length) {
    const last = newestLabelEvent(ev.rows, CONFIG_LABEL), kind = configLabelKind(last, owner), labeled = labels.includes(CONFIG_LABEL);
    const pkgGeneratedAt = generated ? (ref) => ref === head || generatedPkgCheck({ head: ref, base: DEPLOY, request }).ok : null;
    const push = labeled && kind ? configPushState({ pr: n, head, headRef, labelAt: last.created_at, request, base: DEPLOY, pkgGeneratedAt }) : null;
    const v = configVerdict(config, labels, ev.rows, owner, push);
    const prot = config.filter(isProtectedConfigPath);
    // Bryce on every path: merge-gate counts an agent's label on routine ones, but issue-labels.mjs adds it for no session.
    if (!v.ok && !v.pending && (prot.length || kind || !labeled)) waits.push({ label: CONFIG_LABEL, who: "Bryce", stale: labeled, files: prot.length ? prot : config });
  }
  if (ratchets.length) {
    const v = raiseRow({ pr: n, head, headRef, base: DEPLOY, changed: all, labels, events: ev.rows, owner, request, root });
    if (v.error) return { error: v.error };
    if (!v.ok && !v.pending) waits.push({ label: RAISE_LABEL, who: ownerVeto(ev.rows, RAISE_LABEL, owner) ? "Bryce" : "orchestrator", stale: labels.includes(RAISE_LABEL), files: ratchets });
  }
  return failed ? { error: failed } : { waits };
}

/** Is a session working this PR now? Its Hand-off owner names a session with no `landing`/`released` word and an
 *  until-time still ahead (a CONTINUE PR adopter's lease; leaseState reads any owner of a `land` PR as landing). Pure. */
export function ownerWorking(body, now = Date.now()) {
  const { owner, until } = handoffLease(body);
  return !leaseWord(owner) && owner !== "-" && !/^none\b/i.test(owner) && !!until && now < Date.parse(until);
}

/** The CONFIG-VOID act for a config-carry decision. Pure. */
export const configVoidAct = (d) => d.verdict !== "carry" ? `→ owner or CONTINUE PR: ${lineFor(d).replace(/^#\d+ /, "")}`
  : d.cls === "protected" ? "→ Bryce: tap (protected)" : "→ orchestrator: carry routine";

const names = (pr) => (pr?.labels || []).map((l) => (typeof l === "string" ? l : l?.name)).filter(Boolean);

/** The Board issue the tip bulletins live on (tip-alarm.yml, merge-train.mjs BOARD_ISSUE). */
export const BOARD = 1780;
/** How far back the Board's comments are read for an open bulletin (hours). The Board takes ~145 comments a day
 *  (measured 2026-12-14), so this keeps the read at about two pages; a tip red older than this has been seen. */
export const BULLETIN_HOURS = 24;
/** Most Board pages of 100 read per run; more is an error (a partial list could miss the newest bulletin). */
export const BOARD_PAGES = 5;
/** The Board comments path for `now` (listAll adds per_page and page), its `since` floored to the hour so one hour
 *  shares a cached read. Pure. */
export const boardPath = (now = Date.now()) => {
  const h = Math.floor((now - BULLETIN_HOURS * 3600_000) / 3600_000) * 3600_000;
  return `issues/${BOARD}/comments?since=${new Date(h).toISOString().replace(/\.\d{3}Z$/, "Z")}`;
};
/** merge-train.mjs posts its base-red bulletin with LAND_TOKEN, the apex26-ci app (2026-12-14 20:06Z, train #12026),
 *  which tip-alarm's author list leaves out. An app login ends in `[bot]`, which no user can take. */
export const isCiApp = (login) => /^apex26-ci(-\d+)?\[bot\]$/.test(String(login || ""));

/** The open tip-red bulletins in Board comments, oldest first: [{ workflow, runId, at, url }]. A bulletin is closed by
 *  a later `tip-green:` for its workflow (openBulletins) or by a `deploy:red` PR in `pulls` that merged after it (a
 *  base-red bulletin gets no tip-green: tip-alarm reads only its own authors). Pure. */
export function tipReds(comments, { repo = REPO, pulls = [] } = {}) {
  const rows = comments || [];
  const at = new Map(rows.map((c) => [c?.id, c?.created_at]));
  const authors = [...bulletinAuthors(repo), ...new Set(rows.map((c) => c?.user?.login).filter(isCiApp))];
  const fixed = pulls.filter((p) => p?.merged_at && names(p).includes(DEPLOY_RED_LABEL)).map((p) => p.merged_at).sort().at(-1) || "";
  return Object.entries(openBulletins(rows, authors)).filter(([, b]) => b.kind === "tip-red")
    .map(([workflow, b]) => ({ workflow, runId: b.runId, at: at.get(b.commentId) || null, url: b.url }))
    .filter((r) => !(fixed && r.at && fixed > r.at))
    .sort((a, b) => String(a.at).localeCompare(String(b.at)));
}

/** TIP-RED's act: the open `deploy:red` PRs are the fix in flight; none → ONE DEPLOY-RED fixer. Pure. */
export function tipRedAct(red, open = []) {
  const fix = open.filter((p) => names(p).includes(DEPLOY_RED_LABEL)).map((p) => `#${p.number}`);
  if (fix.length) return `fix in flight: ${fix.join(" ")} (deploy:red) — wait for it to land, then sync`;
  return `launch ONE DEPLOY-RED ${red.runId} fixer unless one is live for this tip (brief.mjs dup --deploy-red ${red.runId}); exempt from admit 0`;
}

const minsSince = (at, now) => (now - Date.parse(at || "")) / 60000;

/** The orchestrator bus (other-hosts.md §Orchestrator bus) and the Codex heartbeat read from it (#12860). */
export const BUS = 8679;
/** Minutes an `active` Codex heartbeat may age before CODEX-SILENT: three missed 10-minute cycles. */
export const CODEX_SILENT_MIN = 30;
/** How far back bus comments are read, by updated_at (an edit bumps it): a heartbeat silent longer has been flagged
 *  every LIGHT cycle since it passed CODEX_SILENT_MIN. */
export const BUS_HOURS = 72;
/** Most bus pages of 100 read per run. */
export const BUS_PAGES = 5;
/** The bus comments path for `now`, `since` floored to the hour like boardPath. Pure. */
export const busPath = (now = Date.now()) => {
  const h = Math.floor((now - BUS_HOURS * 3600_000) / 3600_000) * 3600_000;
  return `issues/${BUS}/comments?since=${new Date(h).toISOString().replace(/\.\d{3}Z$/, "Z")}`;
};
const HEARTBEAT = /^codex-heartbeat:\s+(\S+)\s+(codex:\S+)\s+(active|stopped)\s*$/i;

/** The newest Codex heartbeat in bus comments: { at, owner, state, url } or null. A comment counts only when its
 *  first line is the heartbeat; `at` is the line's time (else the comment's updated_at). Pure. */
export function codexHeartbeat(comments) {
  const rows = [];
  for (const c of comments || []) {
    const m = HEARTBEAT.exec(String(c?.body || "").split(/\r?\n/, 1)[0].trim());
    if (!m) continue;
    const at = Number.isFinite(Date.parse(m[1])) ? new Date(Date.parse(m[1])).toISOString() : c?.updated_at || null;
    if (at) rows.push({ at, owner: m[2], state: m[3].toLowerCase(), url: c?.html_url || null });
  }
  return rows.sort((a, b) => Date.parse(b.at) - Date.parse(a.at))[0] || null;
}

/** CODEX-SILENT's stall for a heartbeat, or null when it is stopped, fresh or absent. Pure. */
export function codexSilent(hb, now = Date.now()) {
  if (!hb || hb.state !== "active") return null;
  const m = minsSince(hb.at, now);
  if (!(m > CODEX_SILENT_MIN)) return null;
  return { kind: "codex", line: `CODEX-SILENT ${ageWord(m)}: Codex orchestrator ${hb.owner} heartbeat on bus #${BUS} last ${hb.at}${hb.url ? ` (${hb.url})` : ""}`,
    act: "orchestrator: the Codex sweep stopped; put its restart on Bryce's Needs list" };
}

/**
 * The stalls from collected facts. Pure.
 * @param {{ open: object[], statuses?: Record<number, object[]>, mergeable?: Record<number, string>, deployTip?: string|null, recentTrains?: object[], landJobs?: Array<{ runId: number, job: object }>, now?: number }} f
 *   open = the open pulls into the deploy branch (list rows); statuses = head statuses page per PR number;
 *   mergeable = mergeable_state per PR number (read for passed, unarmed gates and land PRs outside a train); deployTip = the deploy branch's sha;
 *   recentTrains = recent pulls of any state (train/ heads are picked out); landJobs = jobs of live land.yml runs.
 * @returns {Array<{ kind: "land" | "train" | "queue", line: string }>}
 */
export function stalls({ open = [], statuses = {}, mergeable = {}, deployTip = null, recentTrains = [], landJobs = [], configVoid = {}, waits = {}, tipRed = [], codex = null, now = Date.now() }) {
  const out = [];
  // #12051 fix 1: every confirmed red on the deploy tip gets an owner, first, whatever admit reads.
  for (const r of tipRed) {
    const m = r.at ? minsSince(r.at, now) : NaN;
    out.push({ kind: "tip-red", line: `TIP-RED ${r.workflow} run ${r.runId} ${Number.isFinite(m) ? ageWord(m) : "?"}: open tip-red bulletin on Board #${BOARD}${r.url ? ` (${r.url})` : ""}`, act: tipRedAct(r, open) });
  }
  const openTrains = new Set(open.filter(isTrain).map((p) => p.number));
  const boarded = openTrainCars(open);
  const trainClosedAt = lastTrainClose(recentTrains);
  for (const pr of [...open].sort((a, b) => a.number - b.number)) {
    const l = names(pr);
    if (pr.draft || !l.includes("land") || l.includes("hold")) continue;
    const ms = mergeStatus(statuses[pr.number]);
    const clean = mergeFlags(ms, { deployTip, armed: !!pr.auto_merge, land: true, mergeableState: mergeable[pr.number] || null, now })
      .find((f) => f.startsWith("CLEAN-UNARMED"));
    if (clean) {
      out.push({ kind: "clean", line: `CLEAN-UNARMED #${pr.number} ${clean.slice(14)}: merge gate ${mergeLabel(ms, now)}, mergeable clean, not armed — ${String(pr.title || "").slice(0, 50)}` });
      continue;
    }
    // A car of an open train: the train measures it; its own `gate` text is read by nothing until the train closes.
    if (boarded.has(pr.number)) continue;
    // #12729 R2: a conflict holds the gate still (land.yml skips a conflicting PR), so the gate's age dates it.
    if (mergeable[pr.number] === "dirty") {
      const cm = minsSince(ms.at || pr.updated_at, now);
      if (cm > CONFLICT_STALL_MIN) out.push({ kind: "conflict", line: `CONFLICT-STALL #${pr.number} ${ageWord(cm)}: mergeable dirty, merge gate ${ms.state === "none" ? "none posted" : mergeLabel(ms, now)}; past auto-sync's window — ${String(pr.title || "").slice(0, 50)}`,
        act: `owner or CONTINUE PR #${pr.number}: sync-pr.mjs and resolve the conflict by hand` });
      continue;
    }
    const idle = staleGate(ms, { openTrains, trainClosedAt, now });
    if (idle != null) {
      out.push({ kind: "stale-gate", line: `STALE-GATE #${pr.number} parked ${ageWord(idle)}: merge gate ${mergeLabel(ms, now)} says a train is in flight, but none has been open for ${ageWord(idle)}; nothing measures this PR until land.yml re-gates it — ${String(pr.title || "").slice(0, 50)}` });
      continue;
    }
    const at = ms.at || pr.updated_at;
    const m = minsSince(at, now);
    if (!(m > UNMOVED_MIN)) continue;
    const gate = ms.state === "none" ? "no merge gate posted" : `merge gate ${mergeLabel(ms, now)}${ms.rows.length ? ` (${ms.rows.map((r) => `${r}=FAIL`).join(" ")})` : ""}`;
    out.push({ kind: "land", line: `LAND-STALL #${pr.number} unmoved ${ageWord(m)}: ${gate}${pr.auto_merge ? "; armed" : ""} — ${String(pr.title || "").slice(0, 50)}` });
  }
  const newest = newestTrain(open, recentTrains);
  const dropAge = newest ? minsSince(newest.created_at, now) : 0;
  const drops = Number.isFinite(Date.parse(newest?.created_at || "")) && dropAge >= EXCLUDE_MIN
    ? new Map(trainDrops(newest.body).map((d) => [d.pr, d.why])) : new Map();
  for (const pr of [...open].sort((a, b) => a.number - b.number)) {
    if (!drops.has(pr.number)) continue;
    if (out.some((s) => s.line.startsWith(`CLEAN-UNARMED #${pr.number} `) || s.line.startsWith(`EXCLUDED #${pr.number} `))) continue;
    const l = names(pr);
    if (pr.draft || !l.includes("land") || l.includes("hold")) continue;
    if (boarded.has(pr.number)) continue;
    const idx = out.findIndex((s) => s.line.startsWith(`LAND-STALL #${pr.number} `) || s.line.startsWith(`STALE-GATE #${pr.number} `));
    if (idx >= 0) out.splice(idx, 1);
    out.push({ kind: "excluded", line: `EXCLUDED #${pr.number} ${ageWord(dropAge)}: ${drops.get(pr.number)}` });
  }
  const trainOpen = open.some(isTrain);
  const cars = open.filter((p) => trainBoardable({ draft: p.draft, land: names(p).includes("land"), hold: names(p).includes("hold"), armed: !!p.auto_merge, branch: p.head?.ref }));
  if (!trainOpen && cars.length >= MIN_CARS) {
    const newest = [...recentTrains, ...open].filter(isTrain).map((p) => p.created_at).filter(Boolean).sort().at(-1) || null;
    const m = newest ? minsSince(newest, now) : Infinity;
    if (m > TRAIN_IDLE_MIN) {
      const shown = cars.map((p) => `#${p.number}`).slice(0, 8).join(" ") + (cars.length > 8 ? ` +${cars.length - 8}` : "");
      out.push({ kind: "train", line: `TRAIN-IDLE ${newest ? ageWord(m) : `> ${TRAIN_IDLE_MIN}m`}: no train opened since ${newest || "the recent page"} with ${cars.length} boardable car(s) (${shown}); read land.yml train-screen logs for \`= merge-train idle\``, act: trainIdleAct(landJobs) });
    }
  }
  // #9184 row 8: a green car waiting with no train open. One line for every such car, each with its minutes.
  if (!trainOpen) {
    const named = (n) => out.some((s) => new RegExp(`^[A-Z-]+ #${n} `).test(s.line));
    const idle = cars.filter((p) => !named(p.number))
      .map((p) => ({ n: p.number, m: idleMinutes(statuses[p.number], trainClosedAt, now) }))
      .filter((c) => c.m != null && c.m > STALL_IDLE_MIN).sort((a, b) => b.m - a.m || a.n - b.n);
    if (idle.length) out.push({ kind: "idle", line: `STALL-IDLE ${ageWord(idle[0].m)}: no train open; ${idle.length} green car(s) waiting > ${STALL_IDLE_MIN}m: ${idle.map((c) => `#${c.n} ${ageWord(c.m)}`).join(", ")}` });
  }
  // #9184 row 6b: the cars waiting on Bryce's config-ok, for one Board / Needs line.
  const cfg = open.filter((p) => !p.draft && names(p).includes("land") && !names(p).includes("hold"))
    .map((p) => ({ n: p.number, m: configWaitMinutes(statuses[p.number], now) })).filter((c) => c.m != null).sort((a, b) => b.m - a.m || a.n - b.n);
  if (cfg.length) out.push({ kind: "config", line: `CONFIG-WAIT ${cfg.length} car(s) at config=FAIL, waiting on Bryce's config-ok: ${cfg.map((c) => `#${c.n} ${ageWord(c.m)}`).join(", ")}` });
  // #16210: a parked gate says nothing about labels, so #16245 sat unread behind trains while it needed Bryce's tap.
  for (const p of open.filter((x) => waits[x.number]?.length && !boarded.has(x.number) && parkedGate(mergeStatus(statuses[x.number]))).sort((a, b) => a.number - b.number)) {
    const m = parkedMinutes(statuses[p.number], now), w = waits[p.number];
    const shown = (f) => f.slice(0, 3).join(", ") + (f.length > 3 ? ` +${f.length - 3}` : "");
    out.push({ kind: "config", line: `CONFIG-WAIT #${p.number} ${m != null ? ageWord(m) : "?"}: parked, needs ${w.map((x) => `${x.label} (${shown(x.files)})`).join(" and ")}`,
      act: w.map((x) => `${x.who}: ${x.who === "Bryce" ? "" : "read the diff, "}${x.stale ? "remove and re-add" : x.who === "Bryce" ? "tap" : "add"} ${x.label}`).join("; ") });
  }
  // #9444 row 1: a sync voided config-ok and no session owns the re-tap (configVoid = config-carry decisions).
  for (const p of open.filter((x) => configVoid[x.number] && !x.draft && names(x).includes("land") && !names(x).includes("hold")).sort((a, b) => a.number - b.number)) {
    if (ownerWorking(p.body, now)) continue;
    const lease = leaseState({ ...handoffLease(p.body), labels: names(p) }, now);
    const d = configVoid[p.number], m = configWaitMinutes(statuses[p.number], now);
    out.push({ kind: "config-void", line: `CONFIG-VOID #${p.number} ${m != null ? ageWord(m) : "?"}: config-ok void on ${String(d.head || "").slice(0, 8)} (${d.why}); lease ${lease} ${configVoidAct(d)}` });
  }
  // #12729 R3: a car that keeps riding red trains may be their cause.
  const rides = redRides(recentTrains);
  for (const p of open.filter((x) => !x.draft && !isTrain(x) && names(x).includes("land") && !names(x).includes("hold")).sort((a, b) => a.number - b.number)) {
    const r = rides.get(p.number) || [];
    if (r.length >= RED_FOLD_MIN) out.push({ kind: "red-fold", line: `RED-FOLD #${p.number} ${r.length}: rode red trains ${r.map((t) => `#${t}`).join(" ")} — ${String(p.title || "").slice(0, 50)}`,
      act: "owner: read those trains' failed specs against this diff (the car may be the culprit)" });
  }
  // #13080 R8: a land PR unboarded on one head past LAND_AGE_MIN; a CONFLICT-STALL already names its cause.
  for (const p of open.filter((x) => !x.draft && !isTrain(x) && !boarded.has(x.number) && names(x).includes("land") && !names(x).includes("hold")).sort((a, b) => a.number - b.number)) {
    if (out.some((s) => s.line.startsWith(`CONFLICT-STALL #${p.number} `))) continue;
    const m = landAgeMinutes(statuses[p.number], now);
    if (m != null && m > LAND_AGE_MIN) out.push({ kind: "land-age", line: `LAND-AGE #${p.number} ${ageWord(m)}: land PR unboarded on this head past ${ageWord(LAND_AGE_MIN)} (first gate ${ageWord(m)} ago) — ${String(p.title || "").slice(0, 50)}` });
  }
  for (const { runId, job } of landJobs) {
    if (job?.status !== "queued") continue;
    const m = minsSince(job.created_at, now);
    if (m > QUEUE_MIN) out.push({ kind: "queue", line: `LAND-QUEUE run ${runId} "${job.name}" queued ${ageWord(m)}: land.yml control job waiting for a runner` });
  }
  const silent = codexSilent(codex, now);
  if (silent) out.push(silent);
  return out;
}

/** TRAIN-IDLE's act (routines.md §LIGHT 2): a live `merge train screen` job means wait, since each dispatch queues
 *  another ~12 min serial screen in `land-train-screen`; none means ONE land.yml `stale=true` dispatch. Pure. */
export const SCREEN_JOB = "merge train screen";
export function trainIdleAct(landJobs = []) {
  const live = landJobs.find(({ job }) => job?.name === SCREEN_JOB && job.status !== "completed");
  return live ? `screen in flight: run ${live.runId} — wait, never dispatch` : "no screen: dispatch ONE land.yml stale=true";
}

/** A stall's printed line: its act, when it has one, after ` → `. Pure. */
export const printLine = (s) => (s.act ? `${s.line} → ${s.act}` : s.line);

/** The footer. Pure. */
export function footer(list) {
  if (!list.length) return "= land-stall none";
  const n = (k) => list.filter((s) => s.kind === k).length;
  const ex = n("excluded");
  return `= land-stall ${list.length} stall(s) (${n("tip-red") ? `${n("tip-red")} tip red, ` : ""}${n("land")} land unmoved, ${n("clean")} clean-unarmed, ${n("stale-gate")} stale-gate, ${ex ? `${ex} excluded, ` : ""}${n("train") ? "train idle" : "trains ok"}, ${n("idle") ? "cars idle, " : ""}${n("config") ? "config wait, " : ""}${n("config-void") ? `${n("config-void")} config void, ` : ""}${n("conflict") ? `${n("conflict")} conflict, ` : ""}${n("red-fold") ? `${n("red-fold")} red-fold, ` : ""}${n("land-age") ? `${n("land-age")} land-age, ` : ""}${n("queue")} queued${n("codex") ? ", codex silent" : ""})`;
}

/** The CLI's printed text and exit code for a measured verdict. Pure. `--exit-zero` keeps the verdict, exits 0.
 *  An unread Board is a finding on stdout (routines read that, not stderr) and exit 1 without --exit-zero (#16364). */
export function cliResult(v, argv = []) {
  const unread = v.boardUnread || null;
  const unreadLine = unread ? `BOARD-UNREAD #${BOARD}: ${unread} — TIP-RED not checked` : null;
  const foot = unread ? `${footer(v.stalls)}; Board #${BOARD} unread` : footer(v.stalls);
  const text = argv.includes("--json")
    ? JSON.stringify({ stalls: v.stalls, requests: v.requests, ...(unread ? { boardUnread: unread } : {}) }, null, 2)
    : [...v.stalls.map(printLine), ...(unreadLine ? [unreadLine] : []), foot].join("\n");
  return { text, code: (v.stalls.length || unread) && !argv.includes("--exit-zero") ? 1 : 0 };
}

/** Gather the facts (GET only) and evaluate. `request` / `snapshot` injectable for tests. */
export function measure(opts = {}) {
  const snap = opts.snapshot || createSnapshot({ request: opts.request, run: opts.run, env: opts.env, gh: opts.gh });
  const list = snap.openPrs();
  if (list.error) return { ok: false, error: list.error };
  const open = list.json || [];
  const landing = open.filter((p) => names(p).includes("land") && !p.draft);
  const statusPath = (sha) => `commits/${sha}/statuses?per_page=100`;
  const recentPath = RECENT_PULLS;
  // https://docs.github.com/en/rest/actions/workflow-runs#list-workflow-runs-for-a-workflow
  // in_progress first: the 30-run job cap below must never let queued runs crowd out a live screen (#11420 m2).
  const runPaths = ["in_progress", "queued"].map((s) => `actions/workflows/land.yml/runs?status=${s}&per_page=30`);
  const now = opts.now ?? Date.now();
  const board = boardPath(now);
  snap.prefetch([recentPath, ...runPaths, ...landing.map((p) => statusPath(p.head?.sha))]);
  const statuses = {};
  for (const p of landing) {
    const r = snap.get(statusPath(p.head?.sha));
    if (r.error) return { ok: false, error: `PR #${p.number} statuses: ${r.error}` };
    statuses[p.number] = r.json;
  }
  // mergeable_state is only on pulls/{n}: read it for passed, unarmed gates (the CLEAN-UNARMED candidates) and for
  // every land PR outside an open train (CONFLICT-STALL, #12729 R2).
  const mergeable = {};
  const cars = openTrainCars(open);
  const readMergeable = landing.filter((p) => !isTrain(p) && !cars.has(p.number) || (!p.auto_merge && mergeStatus(statuses[p.number]).state === "passed"));
  snap.prefetch([`branches/${encodeURIComponent(DEPLOY)}`, ...readMergeable.map((p) => `pulls/${p.number}`)]);
  for (const p of readMergeable) {
    const d = snap.pr(p.number);
    if (!d.error) mergeable[p.number] = d.json?.mergeable_state || null;
  }
  const tipR = snap.get(`branches/${encodeURIComponent(DEPLOY)}`);
  const deployTip = tipR.error ? null : tipR.json?.commit?.sha || null;
  const recent = snap.get(recentPath);
  if (recent.error) return { ok: false, error: `recent pulls: ${recent.error}` };
  const runs = [];
  for (const rp of runPaths) {
    const r = snap.get(rp);
    if (r.error) return { ok: false, error: `land.yml runs: ${r.error}` };
    // A deny-listed run (tests/data/stuck-runs.json, #13805) never leaves queued and cannot be cancelled: no LAND-QUEUE.
    runs.push(...dropStuckRuns(r.json?.workflow_runs || []));
  }
  const landJobs = [];
  for (const run of runs.slice(0, 30)) {
    const j = snap.jobs(run.id);
    if (j.error) return { ok: false, error: `land.yml run ${run.id} jobs: ${j.error}` };
    for (const job of j.json || []) landJobs.push({ runId: run.id, job });
  }
  // A Board read failure only loses the TIP-RED lines, never the land stalls: note it on stderr and on the
  // verdict so cliResult can put it on stdout (#16364: stderr alone looked like a clean pass).
  const bc = listAll(board, snap.get, (j) => j, BOARD_PAGES);
  const boardUnread = bc.error || null;
  if (boardUnread) console.error(`land-stall: Board #${BOARD} comments unread (${boardUnread}): TIP-RED not checked`);
  const tipRed = boardUnread ? [] : tipReds(bc.rows, { pulls: recent.json || [] });
  // Likewise a bus read failure only loses CODEX-SILENT.
  const bus = listAll(busPath(now), snap.get, (j) => j, BUS_PAGES);
  if (bus.error) console.error(`land-stall: bus #${BUS} comments unread (${bus.error}): CODEX-SILENT not checked`);
  const codex = bus.error ? null : codexHeartbeat(bus.rows);
  // config-carry's core, only for land PRs whose gate refuses config (GET only).
  const configVoid = {};
  for (const p of landing) if (gateVoidsConfig(statuses[p.number])) { const d = judge(p, snap.get); if (d) configVoid[p.number] = d; }
  // Which labels the parked cars still need (#16210). A failed read prints no line for that PR and says so on stderr.
  const waits = {};
  const parked = landing.filter((p) => !isTrain(p) && !cars.has(p.number) && !names(p).includes("hold") && parkedGate(mergeStatus(statuses[p.number])));
  snap.prefetch(parked.map((p) => `pulls/${p.number}/files?per_page=100&page=1`));
  for (const p of parked) {
    const w = labelWaits(p, snap.get);
    if (w.error) console.error(`land-stall: #${p.number} label needs unread (${w.error}): CONFIG-WAIT not checked`);
    else waits[p.number] = w.waits;
  }
  snap.save();
  return { ok: true, stalls: stalls({ open, statuses, mergeable, deployTip, recentTrains: recent.json || [], landJobs, configVoid, waits, tipRed, codex, now }), requests: snap.stats(), boardUnread };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const argv = process.argv.slice(2);
  exitIfHelp(argv, `usage: node tools/ci/land-stall.mjs [--json] [--exit-zero]

One line per land stall (#7837 F3), then \`= land-stall none|<k> stall(s) (…)\`:
  LAND-STALL #<n>   an open, ready \`land\` PR whose newest \`gate\` status is older than ${UNMOVED_MIN} min
  TRAIN-IDLE        no train open, >= ${MIN_CARS} boardable cars, no train/ PR opened in ${TRAIN_IDLE_MIN} min; ends
                    \`→ screen in flight: run <id> — wait\` or \`→ no screen: dispatch ONE land.yml stale=true\`
  CLEAN-UNARMED #<n>  gate passed, mergeable clean, unarmed > 30 min or on a moved tip
  STALE-GATE #<n>   the \`gate\` is parked behind "a train in flight" and no train has been open for ${PARK_IDLE_MIN} min
  (a car of an open train gets no LAND-STALL or STALE-GATE line: the train measures it)
  STALL-IDLE        no train open; green car(s) waiting more than ${STALL_IDLE_MIN} min, each with its minutes (#9184)
  CONFIG-WAIT       one line: the land cars at config=FAIL waiting on Bryce's config-ok, with minutes (#9184)
  CONFIG-WAIT #<n>  a parked land PR still needs config-ok or ratchet-raise: the files and who adds it (#16210)
  CONFIG-VOID #<n>  a sync voided config-ok, no live owner: config-carry's verdict and who acts (#9444)
  CONFLICT-STALL #<n>  mergeable dirty and the gate unmoved > ${CONFLICT_STALL_MIN} min: past auto-sync, needs a hand (#12729)
  RED-FOLD #<n>     the PR rode >= ${RED_FOLD_MIN} red trains in the recent pulls (#12729)
  LAND-AGE #<n>     a land PR unboarded on this head > ${LAND_AGE_MIN} min since its first gate (#13080)
  LAND-QUEUE        a land.yml job queued more than ${QUEUE_MIN} min
  TIP-RED           an open tip-red: bulletin on Board #${BOARD}; ends \`→ fix in flight: #<n>\` or
                    \`→ launch ONE DEPLOY-RED <run> fixer …; exempt from admit 0\` (#12051)
  CODEX-SILENT      the newest Codex heartbeat on bus #${BUS} says active and is older than ${CODEX_SILENT_MIN} min (#12860)
Read-only (GET). Exit 0 none, 1 a stall or an unread Board, 2 bad args, 3 API/token. --exit-zero: exit 0 on a stall too (routines).`);
  const bad = argv.find((a) => a !== "--json" && a !== "--exit-zero");
  if (bad) { console.error(`land-stall: unknown arg: ${bad}`); process.exit(2); }
  const v = measure();
  if (!v.ok) { console.error(`land-stall: ${v.error}`); process.exit(3); }
  const r = cliResult(v, argv);
  console.log(r.text);
  process.exit(r.code);
}
