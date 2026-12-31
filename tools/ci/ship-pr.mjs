#!/usr/bin/env node
// ship-pr.mjs — the one ready→flip→land route: run ready-gate, then print (or, with --apply, make) the two calls.
// @doc Runs ready-gate on a draft PR; on a pass prints the two `gh api` REST calls that land it, or makes them (--apply).
// @skill steward
//
// Without --apply it prints the literal `gh api` REST lines (the GitHub MCP write route retired 2026-11-30): the
// draft→ready flip `pulls/<n>/ccr/ready_for_review` and the ONE-label `land` POST (skill `steward` §Land). With
// --apply (#8053 R4) it makes them itself, and only after ready-gate exits 0: the flip through `gh api` (the ccr
// route is the cloud proxy's), then `land` through github-api.mjs; each is skipped when already done, and an
// already-ready PR gets the label alone (steward §Land 2: ready-gate refuses it as not-draft). Each write rechecks
// the live head, Plan and lease. It never merges or
// arms; land.yml's `gate` judges the PR. After its own flip --apply reads ci.yml's runs on the head back (#13288 R6:
// #13194 sat ready >1 h with no ready run): it prints the ready run's id, or the re-flip pair (advisory, exit unchanged). A push or Plan edit after the gate passed: re-run this command.
// --apply is OWNER-ONLY (Bryce, 2026-12-01 ~20:40Z, #8078): its two writes pass neither bash-guard.py nor the
// auto-mode classifier, so it first checks that the ```handoff `owner:` line names this session
// (write-guard sessionOwner: `cloud:session_…`; a `landing` word before it is fine, `released` is not). Not the
// owner, off Claude Code cloud (a Cursor `cursor:bc-…` session too, #10655: the ccr flip is the Claude proxy's), or no
// readable owner line: exit 1, nothing written, and the two calls on this host's route are printed for the lease owner. No orchestrator or host exception. It checks the NAME only, not the
// lease's `until` time (a lapsed lease is renewed with gh-body first). A body with two ```handoff fences is refused:
// handoffLease reads the first, which could be an example.
// --handoff (with --apply; #9585 m1) then writes the landing hand-off itself, in ONE PATCH built from gh-body.mjs's
// op functions (applyOps, no copy): it ticks the Plan's `land:` item with `<head8>: land requested`, writes the
// Hand-off `owner: landing <me> until <now+4h>` lease and `head: <head8>`, and prints the exact `UNOWNED #<n> <head7>`
// line to send the orchestrator and each `trig_…` id the body names (the `send_later` check-in to delete_trigger). A
// re-run writes nothing (a live `landing <me>` lease is kept). Owner lines spelled `claude-code-cloud:` read as `cloud:`.
// The authorized head, Plan and owner are checked after the label and again before printing the hand-off.
// After the hand-off it prints `= handoff steps #<n>`: the same sends and deletes as ONE numbered paste-ready block (retro
// R10 D3). Before ready-gate, --apply ticks each open CI-state Plan item (`draft CI green`, `**now:** draft CI green`:
// the exact CI_STATE_PHRASES) with `<sha8>: draft CI green (run <id>)` when the newest ci.yml run on the head is a green
// first attempt, in one expected-body PATCH (retro R10 A2: plan-open refused 3 ships on items only the ship proves).
// --dry-run (retro R10 A6, the lane-contract test) drops --apply, --handoff and --unsubscribed: read-only, the gate
// and the printed calls only.
// --apply also needs --unsubscribed (#8502 row 4: ~240 no-op wakes a day, the owner's own flip and `land` echoing
// back as PR events): a script cannot call the host's unsubscribe_pr_activity, so the owner calls it FIRST and says
// so with the flag; without it --apply refuses before anything runs. A gate that then refuses prints the
// re-subscribe line, since the owner still has work on the PR.
// First it runs closing-refs (#5929): a body line like "fix #5800" naming an OPEN pull request would close that PR on
// merge, so ship refuses until it is reworded (ready-gate is PROTECTED, so the check lives here, a routine path).
// Then the vendor review warning (#8584 m2, retro R P2): a `lane:cursor` or `lane:codex` PR whose diff touches js/,
// css/, index.html or sw.js and whose Plan has no ticked `review:` item gets one advisory line (agent `pr-reviewer`);
// it never refuses. An unreadable file list prints that it could not judge.
// Then the issue link (#13992, #13182 R6: 1 of 104 merged Codex PRs linked an issue): a `lane:codex` PR whose body has
// no closing keyword (`Closes #<n>`) ships only with `--no-issue "<reason>"`, which ship prints; else it refuses.
// Then the lease (#6887 phase 4, lib/lease.mjs): when the newest `adopts PR #<n>` comment names a session the Hand-off
// `owner:` line does not (ADOPTED-UNLEASED: #6849 at 05:52Z, an adoption over `owner: none`), ship refuses until the
// adopter writes its lease (`owner: <host>:<session> until <ISO>`, skill steward §Lane 3). An unreadable PR or
// incomplete adoption history stops the ship attempt.
// Then the stand-down (#12652, D-080): with --apply, when the newest ownership comment is an adopt carrying
// `reason: Bryce standing grant (#12325)` (gh-body.mjs --adopt --foreign-green), the body's adoption marker must still
// pin the live head (lib/lease.mjs standDown), checked before ready-gate and again right before the flip; a head the
// owner moved since the adopt exits 1 and flips nothing.
//
// --review "commit=<sha7> blockers=N nits=M agents=K" (#10558) writes the one fixed line `review: REVIEW <sha7>
// blockers=N nits=M agents=K` into the Hand-off block. `commit=` is the commit the reviewer read (its report's
// `REVIEW #<n> @ <sha7>`); one that is not the live head is refused, so an old review never stamps a newer head (#16030
// R5: ~18 PRs in one night carried a stamp for a commit nobody had read). Alone it runs no gate and flips nothing (owner-only, one
// expected-body PATCH, read back); with --apply --handoff it joins the hand-off PATCH. reviewCovers() is the reader:
// a REVIEW on the current head with 0 blockers covers the ship. The review-line refusal (R10 C1, reviewRefusal): a diff
// touching js/, css/, index.html or sw.js ships only with that same-head blockers=0 line (any lane; ready-gate is
// PROTECTED, so the check lives here); an unreadable file list exits 3.
//
// --send (with --handoff; #13989 m2) then resolves both targets through `brief.mjs send <to> --json` and prints
// `= handoff sends #<n>`: one `send_message: {"session_id":…,"message":…}` line per send, ready to paste (no second
// brief call), or `send-unresolved:` with the brief's verdict and the fallback. Resolving sends nothing itself.
//
//   node tools/ci/ship-pr.mjs --pr <n> [--host claude|cursor] [--review "commit=<sha7> blockers=N nits=M agents=K"] [--apply --unsubscribed [--handoff [--send]]] [--dry-run] [--repo owner/name]
//
// Exit: ready-gate's own (0 pass, 1 refused, 3 no token / API error); closing-refs, the lease and --apply's owner check refuse with 1,
// closing-refs cannot judge with 3; --apply exits 3 when the flip or the label write fails.
import { spawnSync } from "node:child_process";
import { ghSpawn } from "../lib/gh-cli.mjs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { exitIfHelp, prArg } from "../lib/cli-args.mjs";
import { MAX_AGE_MIN, readReceipt, receiptVerdict } from "../lib/gate-receipt.mjs";
import { checkPr, closingRefs } from "./closing-refs.mjs";
import { api, REPO } from "./github-api.mjs";
import { planVerdict, planBodySource, planHash, LAND_ITEM, NOW_ITEM, draftProblem } from "./ready-gate.mjs";
import { ADOPT_RE, RELEASE_RE, getAll, labelsOf } from "./lib/gh-rows.mjs";
import { retriedRun } from "./lib/land-ci-evidence.mjs";
import { ADOPTION_MARKER_RE, adoptedUnleased, FOREIGN_GREEN_REASON, handoffField, handoffLease, leaseOwnerKey as leaseKey, leaseWord, ownerEvents, standDown } from "./lib/lease.mjs";
import { isClaudeOwner, sessionHost, sessionOwner } from "./lib/write-guard.mjs";
import { applyOps, openItems } from "./gh-body.mjs";
import os from "node:os";
import { landDigest } from "./session-transcript.mjs";
import { leaks, redact } from "./transcript-digest.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const USAGE = "usage: node tools/ci/ship-pr.mjs (<n> | --pr <n>) [--host claude|cursor] [--review \"commit=<sha7> blockers=N nits=M agents=K\"] [--apply --unsubscribed [--handoff [--send]]] [--dry-run] [--repo owner/name]\n  Runs ready-gate on the draft PR; on exit 0 prints the flip and `land` steps for this host, or with --apply makes them (flip ready, add `land`).\n  --host: override the printed route (default: sessionHost from the environment).\n  --apply is owner-only: the PR's Hand-off `owner:` line must name this cloud session, else it refuses and writes nothing.\n  --unsubscribed: you called unsubscribe_pr_activity on the PR first (your own flip and `land` would wake you for nothing); --apply refuses without it.\n  --handoff (with --apply): after \`land\`, ONE body PATCH ticks the land: item and writes owner: landing <me> until +4h and head:, then prints the UNOWNED line to send and any trig_ id to delete.\n  --send (with --handoff): resolve the WATCH and UNOWNED targets (brief.mjs send --json) and print each as ready send_message arguments.\n  --no-issue \"<reason>\": ship a lane:codex PR whose body has no \`Closes #<n>\` (else refused, #13992); the reason is printed.\n  --dry-run: drop --apply, --handoff and --unsubscribed (read-only: the gate and the printed calls).\n  --review \"blockers=N nits=M agents=K\": write `review: REVIEW <sha7> …` into the Hand-off on the live head (alone: no gate, owner-only; with --apply --handoff: in its PATCH).";

/** The lease key of an owner token; `claude-code-cloud:` is the Claude cloud host too (#9570 row 1, E8). Pure. */
export const leaseOwnerKey = (owner) => leaseKey(String(owner ?? "").replace(/(^|\s)claude-code-cloud:/i, "$1cloud:"));

/** Hours the --handoff `landing` lease runs (the steward cap). */
export const HANDOFF_LEASE = "4h";

/** The `digest:` line made safe to write (#13317 m1): transcript-digest's redaction, then its leak check; a line that
 *  still leaks, or is not a `digest:` line, becomes `digest: none (redaction refused)`. Pure. */
export function safeDigest(line) {
  const s = redact(String(line ?? "")).replace(/[\r\n]+/g, " ").trim();
  return /^digest: /.test(s) && !leaks(s).length ? s : "digest: none (redaction refused)";
}

/** The --handoff edit of a landed PR's body: { body, changes, ops } through gh-body's applyOps (one PATCH), or
 *  { error }. Ticks an open `land:` item, writes `owner: landing <me> until now+4h` unless a live landing lease of
 *  `me` stands, and `head: <head8>`. `digest` (#13317) adds the numbers-only `digest:` line, written when the body
 *  has none or another line changes, so a re-run still writes nothing. Pure. */
export function handoffEdit(body, { me, head, now, review = null, next = null, digest = null }) {
  const sha8 = String(head || "").slice(0, 8);
  if (!/^[0-9a-f]{8}$/i.test(sha8)) return { error: `no head sha (${JSON.stringify(head)})` };
  const ops = [];
  if (review != null) {
    const r = reviewLine(review, head);
    if (r.error) return { error: r.error };
    if (handoffField(body, "review") !== r.line) ops.push({ flag: "--review", op: "set", value: `review: ${r.line}` });
  }
  if (next != null) {
    const text = String(next);
    if (handoffField(body, "next") !== text) ops.push({ flag: "--next", op: "set", value: `next: ${text}` });
  }
  const land = openItems(body).filter((x) => LAND_ITEM.test(x.text));
  if (land.length === 1) ops.push({ flag: "--tick", op: "tick", value: land[0].text, extra: { evidence: `${sha8}: land requested` } });
  const { owner, until } = handoffLease(body);
  const live = leaseWord(owner) === "landing" && leaseOwnerKey(owner) === leaseOwnerKey(me) && Date.parse(until) > now;
  if (!live) ops.push({ flag: "--lease", op: "lease", value: HANDOFF_LEASE, extra: { owner: `landing ${me}` } });
  if (!String(handoffField(body, "head") || "").startsWith(sha8)) ops.push({ flag: "--head", op: "head", value: true, extra: { sha: head } });
  if (digest != null) {
    const line = safeDigest(digest);
    const had = handoffField(body, "digest");
    if ((had == null || ops.length) && had !== line.slice("digest: ".length)) ops.push({ flag: "--digest", op: "set", value: line });
  }
  if (!ops.length) return { body, changes: [], ops };
  const res = applyOps(body, ops, { now });
  return res.error ? { error: `${res.at}: ${res.error}` } : { ...res, ops };
}

/** The --review spec: exactly `commit=<sha7…40> blockers=N nits=M agents=K`, small integers. */
export const REVIEW_SPEC = /^commit=([0-9a-f]{7,40}) blockers=(\d{1,3}) nits=(\d{1,3}) agents=(\d{1,2})$/i;
/** The Hand-off `review:` value: the one fixed REVIEW line (#10558). */
const REVIEW_FIELD = /^REVIEW ([0-9a-f]{7}) blockers=(\d{1,3}) nits=(\d{1,3}) agents=(\d{1,2})$/i;

/** A --review spec as { commit, blockers, nits, agents }, or { error }. Pure. */
export function reviewSpec(spec) {
  const m = REVIEW_SPEC.exec(String(spec ?? "").trim().replace(/\s+/g, " "));
  return m ? { commit: m[1].toLowerCase(), blockers: +m[2], nits: +m[3], agents: +m[4] }
    : { error: `--review wants exactly "commit=<sha7> blockers=N nits=M agents=K" (commit = the one the reviewer read, its \`REVIEW #<n> @ <sha7>\`), got ${JSON.stringify(spec ?? null)}` };
}

/** `REVIEW <sha7> blockers=N nits=M agents=K` from a --review spec, or { error }: also when the commit the reviewer
 *  read is not `head`, since the line covers a head (#16030 R5). Pure. */
export function reviewLine(spec, head) {
  const r = reviewSpec(spec);
  if (r.error) return r;
  const sha = String(head || "").toLowerCase(), sha7 = sha.slice(0, 7);
  if (!/^[0-9a-f]{7}$/.test(sha7)) return { error: `no head sha (${JSON.stringify(head)})` };
  if (!sha.startsWith(r.commit)) return { error: `the review read ${r.commit.slice(0, 7)}, but the head is ${sha7}: have agent \`pr-reviewer\` read ${r.commit.slice(0, 7)}..${sha7}, then pass commit=${sha7}` };
  return { line: `REVIEW ${sha7} blockers=${r.blockers} nits=${r.nits} agents=${r.agents}` };
}

/** The body's Hand-off REVIEW line as { sha7, blockers, nits, agents }, or null (none or malformed). Pure. */
export function handoffReview(body) {
  const m = REVIEW_FIELD.exec(handoffField(body, "review") || "");
  return m ? { sha7: m[1].toLowerCase(), blockers: +m[2], nits: +m[3], agents: +m[4] } : null;
}

/** True when the body's REVIEW line judged this exact head with 0 blockers: the ship needs no second subagent review
 *  (reviewRefusal; skill steward §Land 1). Pure. */
export function reviewCovers(body, head) {
  const r = handoffReview(body);
  return !!r && r.blockers === 0 && String(head || "").toLowerCase().startsWith(r.sha7);
}

/** The first send after --handoff (#10211 A1: a shipped PR went red at 07:22Z with nobody watching): `WATCH #n <sha8>`
 *  straight to the live PR sentinel, so the PR is held before its owner lets go. No sentinel (`= brief no-sentinel`):
 *  the owner re-subscribes and stays until the ready run concludes, then sends UNOWNED. Pure. */
export function watchSend(pr, head) {
  const head8 = String(head || "").slice(0, 8);
  return `send: WATCH #${pr} ${head8}   (FIRST, to the session \`node tools/ci/brief.mjs send sentinel "WATCH #${pr} ${head8}"\` prints; \`= brief no-sentinel\` → subscribe_pr_activity on #${pr} again, stay until its ready run concludes, then send UNOWNED)`;
}

/** What the owner does by hand after --handoff: the UNOWNED line and each named `trig_…` check-in to delete. Pure. */
export function handoffSends(pr, head, body) {
  const head7 = String(head || "").slice(0, 7);
  const trig = [...new Set(String(body || "").match(/\btrig_[A-Za-z0-9]+/g) || [])];
  return [`send: UNOWNED #${pr} ${head7}   (send_message to the session \`node tools/ci/brief.mjs send orchestrator "UNOWNED #${pr} ${head7}"\` prints)`,
    ...(trig.length ? trig.map((t) => `delete: ${t}   (delete_trigger: the check-in this body names)`) : ["delete: no trig_ id in the body (delete_trigger any send_later you armed)"]),
    "then end the turn; GitHub merges it, not you."];
}

/** Retro R10 D3 (#13426): the hand-off end step was retyped in every PR worker (6 calls, 2 of them MCP). After the
 *  `send:` lines, --handoff prints the same steps once more as ONE paste-ready block, in order: each `brief.mjs send`
 *  command (its output names the session for send_message), each `delete_trigger` id the body names, then the end. Pure. */
export function handoffBlock(pr, head, body) {
  const head7 = String(head || "").slice(0, 7), head8 = String(head || "").slice(0, 8);
  const trig = [...new Set(String(body || "").match(/\btrig_[A-Za-z0-9]+/g) || [])];
  const steps = [
    `node tools/ci/brief.mjs send sentinel "WATCH #${pr} ${head8}"   # then send_message to the id it prints; \`= brief no-sentinel\`: subscribe_pr_activity #${pr} again and stay until the ready run concludes`,
    `node tools/ci/brief.mjs send orchestrator "UNOWNED #${pr} ${head7}"   # then send_message to the id it prints`,
    ...trig.map((t) => `delete_trigger ${t}   # the check-in this body names`),
    ...(trig.length ? [] : ["delete_trigger <the send_later id you armed, if any>"]),
    "end the turn: GitHub merges it, not you (unsubscribe_pr_activity is done: --unsubscribed)",
  ];
  return [`= handoff steps #${pr} (paste in order):`, ...steps.map((x, i) => `  ${i + 1}. ${x}`)];
}

/** A shell-safe single-quoted argument. Pure. */
export const sq = (s) => `'${String(s).replace(/'/g, "'\\''")}'`;

/** The two calls after a passing ready-gate, as lines to print, on the route `host` (write-guard sessionHost) can
 *  make (#10655): "claude" gets the literal `gh api` REST lines (the `ccr` flip is the Claude cloud proxy's) and the
 *  one-call --apply form; "cursor" gets its ManagePullRequest / EditPullRequestLabels tools; any other host (Codex,
 *  local) gets the REST line with the connector form beside it. --apply is Claude-only, so only Claude is offered it. Pure. */
export function nextCalls(pr, repo = REPO, host = "claude") {
  const flipRest = `gh api -X POST repos/${repo}/pulls/${pr}/ccr/ready_for_review`;
  const landRest = `gh api -X POST repos/${repo}/issues/${pr}/labels -f 'labels[]=land'`;
  const flipNote = `(now, on the head ready-gate just judged; receipt good for ${MAX_AGE_MIN} min; a later push: re-run ship-pr)`;
  const landNote = "(after the flip: `land` on a draft does nothing; one issue per call, skill steward references/labels.md)";
  if (host === "claude") return [
    `0. unsubscribe_pr_activity on #${pr} FIRST (host tool): your own flip and \`land\` otherwise wake you for nothing (#8502 row 4)`,
    `1. ${flipRest}   ${flipNote}`,
    `2. ${landRest}   ${landNote}`,
    `or both in one call, after step 0: node tools/ci/ship-pr.mjs --pr ${pr} --apply --unsubscribed (the Hand-off owner only); then node tools/ci/gh-body.mjs --pr ${pr} --set 'owner: landing <host>:<id>'; GitHub merges it, not you.`,
  ];
  const off = "--apply is Claude-cloud only (it refuses here): make both calls yourself, then node tools/ci/gh-body.mjs --pr " + pr + " --set 'owner: landing <host>:<id>'; GitHub merges it, not you.";
  if (host === "cursor") return [
    `0. unsubscribe the PR watches for #${pr} first (skill steward references/host-watch.md §Codex and Cursor)`,
    `1. ManagePullRequest update_pr #${pr} draft:false   ${flipNote}`,
    `2. EditPullRequestLabels #${pr} add land   ${landNote}`,
    off,
  ];
  return [
    `0. stop your own PR watches for #${pr} first (skill steward references/host-watch.md)`,
    `1. ${flipRest}   (connector: ManagePullRequest update_pr draft:false) ${flipNote}`,
    `2. ${landRest}   (connector: EditPullRequestLabels add land) ${landNote}`,
    off,
  ];
}

/** The land-label step when the PR is already ready (ready-gate `not-draft`): no flip, on the route `host` can make. Pure. */
export function nextCallsLandOnly(pr, repo = REPO, host = "claude") {
  const landRest = `gh api -X POST repos/${repo}/issues/${pr}/labels -f 'labels[]=land'`;
  const landNote = "(already ready: flip nothing; add land only)";
  const off = "--apply is Claude-cloud only (it refuses here): add `land` yourself, then node tools/ci/gh-body.mjs --pr " + pr + " --set 'owner: landing <host>:<id>'; GitHub merges it, not you.";
  if (host === "claude") return [
    `0. unsubscribe_pr_activity on #${pr} FIRST (host tool): your own \`land\` otherwise wakes you for nothing (#8502 row 4)`,
    `1. ${landRest}   ${landNote}`,
  ];
  if (host === "cursor") return [
    `0. unsubscribe the PR watches for #${pr} first (skill steward references/host-watch.md §Codex and Cursor)`,
    `1. EditPullRequestLabels #${pr} add land   ${landNote}`,
    off,
  ];
  return [
    `0. stop your own PR watches for #${pr} first (skill steward references/host-watch.md)`,
    `1. ${landRest}   (connector: EditPullRequestLabels add land) ${landNote}`,
    off,
  ];
}

/** True when ready-gate refused only because the PR is already ready (not a draft). Pure. */
export function readyGateLandOnly(pull) {
  return draftProblem(pull)?.state === "not-draft";
}

export const LAND_LINE = "- [ ] land: flip ready → `land` label → land.yml `gate` merges it";

/** The exact Plan body edit for an open Plan, as lines to print; [] when the Plan is closed or absent. Pure.
 *  Each open item: the line as it stands, then its ticked form (head sha prefilled, the evidence left to fill) and
 *  its struck form; a `**now:**` item also gets the fold-into-`land:` form (skill steward §Land 1). The last line is
 *  ONE combined gh-body call that ticks every open item (and appends a missing land: line): one body PATCH, so one
 *  `edited` event for land.yml instead of one per item (#9657, #9633 row 8). */
export function planEdit(body, sha = "", pr = "<n>") {
  const p = planVerdict(body);
  if (p.state !== "open") return [];
  const sha8 = String(sha || "").slice(0, 8) || "<sha>";
  const raw = planBodySource(body).split(/\r?\n/);
  const lineOf = (t) => raw.find((l) => { const m = /^[ \t]*[-*][ \t]+\[ \][ \t]*(.*)$/.exec(l); return m && (m[1].trim() || "(empty item)") === t; }) || `- [ ] ${t}`;
  const gb = `node tools/ci/gh-body.mjs --pr ${pr}`;
  const out = [`Plan edit (${p.open.length} open of ${p.items}): prefer the ONE combined gh-body call at the end (one body PATCH); the per-item lines pick tick or strike per item; then re-run ship-pr.`];
  const ev = sq(`${sha8}: <evidence: the verdict line, test or run that proves it>`);
  const all = [];
  for (const t of p.open) {
    const line = lineOf(t).trimEnd();
    const lead = /^[ \t]*[-*][ \t]+/.exec(line)?.[0] || "- ";
    const text = t === "(empty item)" ? "" : t;
    out.push(`  was:    ${line}`);
    if (!text) { out.push(`  delete: the empty placeholder line, or write the step it stood for and tick it`); continue; }
    const key = sq(text.replace(/^(\*\*)?now:(\*\*)?\s*/i, "").slice(0, 60) || text);
    all.push(`--tick ${key} --evidence ${ev}`);
    out.push(`  tick:   ${gb} --tick ${key} --evidence ${ev}`);
    out.push(`  strike: ${gb} --drop ${key} --why ${sq("<why>")}`);
    if (NOW_ITEM.test(text)) out.push(`  or fold what is left into the land: line: ${LAND_LINE} (after: ${text.replace(/^(\*\*)?now:(\*\*)?\s*/i, "")})`);
  }
  const hasLand = raw.some((l) => { const m = /^[ \t]*[-*][ \t]+\[[ xX~]\][ \t]*(.*)$/.exec(l); return m && LAND_ITEM.test(m[1].trim()); });
  if (!hasLand) { out.push(`  add as the LAST Plan item (it never blocks): ${gb} --append ${sq(LAND_LINE)}`); all.push(`--append ${sq(LAND_LINE)}`); }
  if (all.length) out.push(`  all in ONE call (one PATCH; swap a --tick for --drop <key> --why '<why>' to strike): ${gb} ${all.join(" ")}`);
  return out;
}

const fetchPr = (n) => api(`pulls/${n}`);
const fetchFiles = (n) => { try { return { json: getAll(api, `pulls/${n}/files`) }; } catch (e) { return { error: e.message }; } };

/** Code paths a vendor PR needs a review for (steward §Land 1's pr-reviewer scope). */
export const REVIEW_PATHS = /^(?:js\/|css\/|index\.html$|sw\.js$)/;
const VENDOR_LANES = ["lane:cursor", "lane:codex"];

/** The advisory review warning (#8584 m2): lines for a lane:cursor / lane:codex PR whose `files` touch REVIEW_PATHS
 *  with no ticked `review:` Plan item, else []. `files` null means the list could not be read. Pure. */
export function reviewWarning(pr, prJson, files) {
  const lane = labelsOf(prJson).find((l) => VENDOR_LANES.includes(l));
  if (!lane) return [];
  if (!files) return [`ship warning #${pr}: ${lane} PR, but its file list could not be read to check for a needed review (advisory)`];
  const code = files.map((f) => f?.filename || "").filter((f) => REVIEW_PATHS.test(f));
  if (!code.length) return [];
  const reviewed = planBodySource(prJson?.body || "").split(/\r?\n/).some((l) => /^[ \t]*[-*][ \t]+\[[xX]\][ \t]*(?:\*\*)?review:/i.test(l));
  if (reviewed) return [];
  return [`ship warning #${pr}: ${lane} PR touches ${code.length} code file(s) (${code.slice(0, 3).join(", ")}${code.length > 3 ? ", …" : ""}) and its Plan has no ticked \`review:\` item — run agent \`pr-reviewer\` on the diff before \`land\` (advisory, not a refusal)`];
}
/** The issue-link refusal (#13992, #13182 R6): { code, lines }, code 1 refusing a `lane:codex` PR whose body has no closing keyword
 *  (`Closes #<n>`, closing-refs' reading) and no `--no-issue "<reason>"`; else code 0. With a reason it is one
 *  printed line, never a refusal. Other lanes: no lines (open-pr writes their Closes line from --issue). Pure. */
export function issueLinkRefusal(pr, prJson, noIssue = null) {
  if (!labelsOf(prJson).includes("lane:codex")) return { code: 0, lines: [] };
  if (closingRefs(prJson?.body || "").length) return { code: 0, lines: [] };
  if (noIssue != null && String(noIssue).trim()) return { code: 0, lines: [`ship #${pr}: lane:codex PR with no Closes #<n> — --no-issue: ${String(noIssue).trim()}`] };
  return { code: 1, lines: [`ship refused #${pr}: lane:codex PR whose body has no \`Closes #<n>\` line (#13992: a Codex PR links the issue it fixes).`,
    `  add \`Closes #<n>\` to the PR body (gh api -X PATCH repos/${REPO}/pulls/${pr} -F body=@<file>), or re-run ship-pr with --no-issue "<why no issue>"`] };
}
/** The review-line refusal (R10 C1, #13426: review happens at ship time, whoever ships): a PR
 *  whose `files` touch REVIEW_PATHS ships only with a same-head `review: REVIEW <sha7> blockers=0` Hand-off line
 *  (reviewCovers), or a `--review "commit=<head> blockers=0 …"` riding this --apply --handoff call (`pending`, written on this head).
 *  Every lane, not just vendors. `files` null (unreadable) → { code: 3 }; covered or no code file → null. Pure. */
export function reviewRefusal(pr, body, head, files, { pending = null } = {}) {
  if (!files) return { code: 3, lines: [`ship could not read #${pr}'s file list to check for a needed review line: re-run ship-pr`] };
  const code = files.map((f) => f?.filename || "").filter((f) => REVIEW_PATHS.test(f));
  if (!code.length || reviewCovers(body, head)) return null;
  if (pending && !reviewLine(pending, head).error && reviewSpec(pending).blockers === 0) return null;
  const r = handoffReview(body), sha7 = String(head || "").slice(0, 7);
  const why = !r ? "has no `review:` Hand-off line" : r.blockers ? `has \`review: REVIEW ${r.sha7} blockers=${r.blockers}\`` : `has a review of ${r.sha7}, not the head ${sha7}`;
  return { code: 1, lines: [`ship refused #${pr}: the diff touches ${code.length} code file(s) (${code.slice(0, 3).join(", ")}${code.length > 3 ? ", …" : ""}) and the PR ${why}.`,
    `  run agent \`pr-reviewer\` on head ${sha7}, fix or answer each blocker, then: node tools/ci/ship-pr.mjs --pr ${pr} --review "commit=${sha7} blockers=0 nits=<n> agents=<k>" (or pass that --review with --apply --unsubscribed --handoff), then re-run ship-pr`] };
}
const fetchComments = (n) => { try { return { json: getAll(api, `issues/${n}/comments`) }; } catch (e) { return { error: e.message }; } };

/** The refusal lines for an adopted-unleased PR, else []. Pure. */
export function leaseRefusal(pr, body, comments) {
  const u = adoptedUnleased(body, comments, pr);
  if (!u) return [];
  return [`ship refused #${pr}: adopted-unleased — ${u.session} adopted at ${u.at || "?"} but the Hand-off owner: line does not name it.`,
    `  write the lease first: node tools/ci/gh-body.mjs --pr ${pr} --set ${sq(`owner: ${u.session} until <ISO UTC, at most 4 h ahead>`)} (skill steward §Lane 3), then re-run ship-pr`];
}

/** Retro R10 A2 (#13426): Plan items only the ship can prove ("draft CI green", "**now:** draft CI green") refused the
 *  ship with `plan-open` in 3 sessions, each re-shipped after 9–11 min. An exact phrase list, so the gate's plan row
 *  stays strict: the item text (a `now:` prefix, bold, backticks and a trailing stop dropped) must be one of these. */
export const CI_STATE_PHRASES = Object.freeze(["draft ci green", "ci green", "draft ci run green", "draft ci green on this head",
  "wait for draft ci green", "await draft ci green", "draft ci passes", "ci green on the draft"]);
export const ciStateText = (t) => String(t || "").replace(/[*`]/g, "").replace(/^\s*now:\s*/i, "").replace(/[.;:]+\s*$/, "").replace(/\s+/g, " ").trim().toLowerCase();
export const isCiStateItem = (t) => CI_STATE_PHRASES.includes(ciStateText(t));

/** The green ci.yml pull_request run on `head` from a workflow-runs payload: the newest run on that exact head, when it
 *  completed with success on its first attempt (merge-gate refuses a green whose earlier attempt was red), else null.
 *  With `request`, a later attempt counts too when ci-freeze only paused every earlier one (retriedRun, #15704). */
export function greenRun(runs, head, request = null) {
  const mine = (Array.isArray(runs) ? runs : []).filter((r) => r?.head_sha === head && r.event === "pull_request" &&
    String(r.path || "").replace(/@.*$/, "") === ".github/workflows/ci.yml" && r.id > 0).sort((a, b) => b.id - a.id);
  const r = mine[0];
  return r && r.status === "completed" && r.conclusion === "success"
    && ((r.run_attempt ?? 1) === 1 || (request && !retriedRun(r, request).retried)) ? { id: r.id, url: r.html_url || "" } : null;
}

/** The body edit that ticks each open CI-state Plan item with `<sha8>: draft CI green (run <id>)`: { body, ticked } via
 *  gh-body applyOps (one PATCH), { ticked: [] } when none is open, or { error }. Pure. */
export function ciTickEdit(body, head, runId) {
  const items = openItems(body).filter((x) => isCiStateItem(x.text));
  if (!items.length) return { body, ticked: [] };
  const ev = `${String(head).slice(0, 8)}: draft CI green (run ${runId})`;
  const res = applyOps(body, items.map((x) => ({ flag: "--tick", op: "tick", value: x.text, extra: { evidence: ev } })));
  return res.error ? { error: `${res.at}: ${res.error}` } : { body: res.body, ticked: items.map((x) => x.text) };
}

/** --apply is owner-only: the refusal lines (the two manual calls on `host`'s route included) unless the Hand-off
 *  `owner:` line names `me` (sessionOwner) as a lease or `landing <me>`, else []. `claudeOnly` (the default, --apply)
 *  also refuses a non-Claude `me` such as `cursor:bc-…` (#10655); --review passes false: any lease owner writes it. Pure. */
export function applyOwnerRefusal(pr, body, me, { host = "claude", claudeOnly = true } = {}) {
  const { owner } = handoffLease(body);
  const word = leaseWord(owner);
  const named = owner === "-" ? null : owner.replace(/^(landing|released)\b\s*/i, "").split(/\s+/)[0];
  let why = null;
  if (!me) why = "this is not a cloud session (CLAUDE_CODE_REMOTE_SESSION_ID unset), so it cannot hold the lease";
  else if (claudeOnly && !isClaudeOwner(me)) why = `--apply runs on Claude Code cloud only, whose proxy serves the ccr flip (this session is ${me})`;
  else if (!named) why = "the PR body has no ```handoff block with an owner: line";
  else if ((String(body).match(/```handoff\r?\n/g) || []).length > 1) why = "the PR body has more than one ```handoff block; keep only the real one";
  else if (word === "released") why = `the lease is released (owner: ${owner}); adopt it and write your lease first (skill steward §Lane 3)`;
  else if (leaseOwnerKey(named) !== leaseOwnerKey(me)) why = `the Hand-off owner is ${named}, not this session (${me})`;
  if (!why) return [];
  return [`ship --apply refused #${pr}: owner-only — ${why}. Nothing written.`,
    "  the lease owner makes the two calls (after ready-gate exits 0):",
    ...nextCalls(pr, REPO, host).slice(1, 3).map((l) => `  ${l}`)];
}

/** The --apply stand-down under the standing grant (#12652): refusal lines when the newest ownership comment is an adopt
 *  carrying FOREIGN_GREEN_REASON and the body's adoption marker no longer pins `head` (or is missing), else []. Pure. */
export function foreignGreenStandDown(pr, body, head, comments) {
  const last = ownerEvents(comments, pr).at(-1);
  if (last?.kind !== "adopt") return [];
  const adopt = [...(comments || [])].filter((c) => Number(ADOPT_RE.exec(String(c?.body || ""))?.[1]) === Number(pr))
    .sort((a, b) => Date.parse(a?.created_at || 0) - Date.parse(b?.created_at || 0)).at(-1);
  if (!String(adopt?.body || "").split(/\r?\n/).some((l) => l.trim() === `reason: ${FOREIGN_GREEN_REASON}`)) return [];
  const s = standDown(body, head);
  return s.ok ? [] : [`ship --apply refused #${pr}: ${s.error} (a --foreign-green adopt under ${FOREIGN_GREEN_REASON}; D-080). Nothing flipped.`];
}

/** #12758: refusal lines when the body carries gh-body's adoption marker but no `adopts PR #<n> — … (receipt <id>)`
 *  comment records it (the adopt PATCHed the lease, then printed "No adopt comment posted."), else []. Without the
 *  comment the lease ledger cannot show who owned the head at land, so nothing ships until --adopt posts it. Pure. */
export function adoptReceiptRefusal(pr, body, comments) {
  const m = ADOPTION_MARKER_RE.exec(String(body || ""));
  if (!m) return [];
  const has = (comments || []).some((c) => {
    const line = String(c?.body || "").split(/\r?\n/, 1)[0];
    return Number(ADOPT_RE.exec(line)?.[1]) === Number(pr) && line.includes(`(receipt ${m[3]})`);
  });
  if (has) return [];
  // #13401 R6: the exact re-adopt call, owner included off Claude, so the caller copies it instead of reading --help.
  const key = leaseKey(handoffLease(body).owner);
  const ownerArg = /^[a-z][a-z-]*:\S+$/i.test(key) && !/^cloud:/i.test(key) ? ` --owner ${key}` : "";
  return [`ship --apply refused #${pr}: the body's adoption marker (head ${m[1].slice(0, 7)}, receipt ${m[3]}) has no adopt comment, so the ownership history is unverified. Nothing flipped.`,
    `  re-adopt (it posts only the missing receipt, re-marking a renewed or lapsed lease of yours): node tools/ci/gh-body.mjs --adopt --pr ${pr} --lease 4h${ownerArg}`,
    "  then re-run ship-pr; a refusal naming a moved head prints its release-and-re-adopt pair"];
}

const ghFlip = (n) => {
  const r = ghSpawn(["api", "-X", "POST", `repos/${REPO}/pulls/${n}/ccr/ready_for_review`]);
  return r.status === 0 ? { json: null } : { error: (r.stderr || r.error?.code || "gh failed").trim() };
};
const addLand = (n) => api(`issues/${n}/labels`, { method: "POST", body: { labels: ["land"] } });

/** Reads of the ready-run read-back (#13288 R6) and the wait between them: about 20 s in all, one shot per ship. */
export const READY_RUN_TRIES = 4;
export const READY_RUN_WAIT_MS = 5000;
/** Seconds of clock skew a ready run's created_at may sit before the local flip time and still count. */
const READY_RUN_SKEW_S = 60;

/** The ci.yml `pull_request` runs on `head` (the REST list, newest first): { json: runs[] } or { error }. */
const fetchCiRuns = (head) => {
  const r = api(`actions/workflows/ci.yml/runs?head_sha=${head}&event=pull_request&per_page=20`);
  return r.error ? { error: r.error } : { json: r.json?.workflow_runs || [] };
};
const sleepMs = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

/** The ready-event run among ci.yml `runs` on `head`: a `pull_request` run created at or after the flip (`since`, ms;
 *  a minute's skew allowed), newest first, else null. Pure. */
export function readyRunOf(runs, head, since) {
  const floor = since - READY_RUN_SKEW_S * 1000;
  return (runs || []).filter((r) => r && r.head_sha === head && r.event === "pull_request" && Date.parse(r.created_at || "") >= floor)
    .sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at))[0] || null;
}

/** The re-flip pair for a ready flip that started no ci.yml run (#13194: a ready PR waited >1 h): back to draft,
 *  then ready again, which fires a fresh `ready_for_review` event. Pure. */
export function reflipLines(pr, head, repo = REPO) {
  return [`ship --apply: NO ready run on ci.yml for #${pr} ${String(head).slice(0, 8)} yet (read back ${READY_RUN_TRIES}× over ~${Math.round((READY_RUN_TRIES - 1) * READY_RUN_WAIT_MS / 1000)} s; #13288 R6)`,
    `  re-check in 5 min: node tools/ci/ci-watch.mjs --pr ${pr} --once; still none → re-flip (send the orchestrator \`NO-READY-RUN #${pr} ${String(head).slice(0, 7)}\` if you have ended):`,
    `  gh api -X POST repos/${repo}/pulls/${pr}/ccr/convert_to_draft`,
    `  gh api -X POST repos/${repo}/pulls/${pr}/ccr/ready_for_review`];
}

/** #13288 R6: after the flip, read ci.yml's runs on the head back until a ready run shows; print its id, else the
 *  re-flip lines. Advisory: it never changes the exit code. */
function readBackReadyRun(pr, head, since, { ciRuns, wait, log }) {
  let err = null;
  for (let i = 0; i < READY_RUN_TRIES; i++) {
    if (i) wait(READY_RUN_WAIT_MS);
    const r = ciRuns(head);
    if (r?.error) { err = r.error; continue; }
    const run = readyRunOf(r?.json, head, since);
    if (run) { log(`ship --apply: ready run ${run.id} on ci.yml for #${pr} ${String(head).slice(0, 8)} (${run.status || "queued"})${run.html_url ? ` ${run.html_url}` : ""}`); return run; }
  }
  if (err) log(`ship --apply: could not read ci.yml runs for #${pr} (${err})`);
  reflipLines(pr, head).forEach((l) => log(l));
  return null;
}

function checkLease(pr, p, getComments, log, { apply = false } = {}) {
  const cs = getComments(pr);
  if (cs?.error || !Array.isArray(cs?.json) || cs.json.length < (p.comments ?? 0) || cs.json.some((c) => typeof c?.body !== "string" ||
      ((ADOPT_RE.test(c.body) || RELEASE_RE.test(c.body)) && !Number.isFinite(Date.parse(c.created_at))))) {
    log(`ship could not check adoption comments for #${pr} (${cs?.error || "incomplete comment data"})`);
    return 3;
  }
  if (apply && ownerEvents(cs.json, pr).at(-1)?.kind === "release") {
    log(`ship --apply refused #${pr}: the latest ownership comment releases the PR`);
    return 1;
  }
  const refusal = [...leaseRefusal(pr, p.body, cs.json), ...(apply ? [...adoptReceiptRefusal(pr, p.body, cs.json), ...foreignGreenStandDown(pr, p.body, p.head?.sha, cs.json)] : [])];
  refusal.forEach(log);
  return refusal.length ? 1 : 0;
}

const fetchRuns = (sha) => api(`actions/workflows/ci.yml/runs?head_sha=${encodeURIComponent(sha)}&event=pull_request&per_page=30`);

/** --apply, before ready-gate: tick the open CI-state Plan items when the draft ci.yml run on this head is green, in one
 *  expected-body PATCH read back on the same head. { pr } (the re-read PR) after a tick, {} when nothing to do or CI is
 *  not green yet (ready-gate then names it), { code } when the write could not be verified. */
function ciTick(pr, p, { getRuns, getJobs, getPr, patch, log }) {
  if (!openItems(p.body || "").some((x) => isCiStateItem(x.text))) return {};
  const head = p.head?.sha;
  const runs = getRuns(head);
  const green = runs?.error ? null : greenRun(runs?.json?.workflow_runs, head, getJobs);
  if (!green) { log(`ship --apply: #${pr} has an open CI-state Plan item, but no green first-attempt ci.yml run on ${String(head).slice(0, 7)} yet (${runs?.error || "not green"}); ready-gate judges it`); return {}; }
  const e = ciTickEdit(p.body, head, green.id);
  if (e.error) { log(`ship --apply: #${pr} CI-state tick refused: ${e.error}`); return {}; }
  const w = patch(pr, e.body, p.body);
  const back = getPr(pr);
  if (w?.error || back?.json?.body !== e.body || back?.json?.head?.sha !== head) {
    log(`ship --apply: #${pr} CI-state tick PATCH unverified (${w?.error || "the saved body or head differs"}); nothing flipped, re-run ship-pr`);
    return { code: 3 };
  }
  e.ticked.forEach((t) => log(`ship --apply: ticked "${t}" — ${String(head).slice(0, 8)}: draft CI green (run ${green.id})`));
  return { pr: back.json };
}

const patchBody = (n, body, expectedBody) => api(`pulls/${n}`, { method: "PATCH", body: { body }, expectedBody });

/** --review alone (no gate, no flip): write the Hand-off `review: REVIEW <sha7> …` line in one
 *  expected-body PATCH, owner-only like --apply, and read it back. */
function writeReview(pr, spec, { getPr, patch, me, log }) {
  const got = getPr(Number(pr));
  const p = got.json;
  if (got.error || !p || typeof p.body !== "string") { log(`ship --review could not read #${pr} (${got.error || "missing PR body"}). Nothing written.`); return 3; }
  const refuse = applyOwnerRefusal(Number(pr), p.body, me, { claudeOnly: false }).map((l) => l.replace(/^ship --apply refused/, "ship --review refused"));
  if (refuse.length) { log(refuse[0]); return 1; }
  const r = reviewLine(spec, p.head?.sha);
  if (r.error) { log(`ship --review refused #${pr}: ${r.error}`); return 1; }
  if (handoffField(p.body, "review") === r.line) { log(`ship --review: #${pr} already carries ${r.line} (no PATCH)`); return 0; }
  const res = applyOps(p.body, [{ flag: "--review", op: "set", value: `review: ${r.line}` }]);
  if (res.error) { log(`ship --review refused #${pr}: ${res.error}`); return 1; }
  const w = patch(Number(pr), res.body, p.body);
  const back = getPr(Number(pr)).json;
  if (w?.error || back?.body !== res.body || back?.head?.sha !== p.head.sha) {
    log(`ship --review: #${pr} PATCH unverified (${w?.error || "the saved body or head differs"}); re-run on the current head`);
    return 3;
  }
  log(`ship --review: #${pr} Hand-off now carries ${r.line}`);
  return 0;
}

/** #13989 m2 (#13152 Cand 3): the two hand-off sends as ready `send_message` arguments. `resolve(to, msg)` runs
 *  `brief.mjs send <to> --json <msg>` and returns { session_id, message } or { code, line } (`no-sentinel`, a Board
 *  read error). One line per send: `send_message: {json}` to paste, or `send-unresolved: <to> …` with the brief's own
 *  verdict and the fallback (WATCH: re-subscribe and stay; UNOWNED: run the printed brief command). Pure given resolve. */
export function resolvedSends(pr, head, resolve) {
  const head7 = String(head || "").slice(0, 7), head8 = String(head || "").slice(0, 8);
  const sends = [["sentinel", `WATCH #${pr} ${head8}`, `subscribe_pr_activity #${pr} again and stay until its ready run concludes, then send UNOWNED`],
    ["orchestrator", `UNOWNED #${pr} ${head7}`, `run node tools/ci/brief.mjs send orchestrator "UNOWNED #${pr} ${head7}" and send what it prints`]];
  return sends.map(([to, msg, fallback]) => {
    let r;
    try { r = resolve(to, msg); } catch (e) { r = { line: e.message }; }
    if (r?.session_id) return `send_message: ${JSON.stringify({ session_id: r.session_id, message: r.message || msg })}   (${to})`;
    return `send-unresolved: ${to} "${msg}" — ${String(r?.line || "no session").split("\n")[0].slice(0, 160)}; ${fallback}`;
  });
}

/** The CLI's --send resolver: `brief.mjs send <to> --json "<msg>"`, its JSON line or its first verdict line. */
export function briefResolve(to, msg) {
  const r = spawnSync(process.execPath, [path.join(ROOT, "tools/ci/brief.mjs"), "send", to, "--json", msg], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
  const out = String(r.stdout || "").trim();
  if (r.status === 0) { try { return JSON.parse(out.split("\n")[0]); } catch { /* fall through */ } }
  return { code: r.status ?? 3, line: out.split("\n").find((l) => l.startsWith("= brief")) || out.split("\n")[0] || String(r.stderr || "").trim() };
}

/** --handoff after a landed apply: confirm authorization on both sides of the one expected-body PATCH. */
function handoff(pr, { recheck, patch, head, me, now, log, review = null, next = null, digest = () => null, send = null }) {
  const checked = recheck({ landing: true });
  if (checked.code) {
    log(`ship --handoff: #${pr} reached the land-label step, but the live PR could not be revalidated. No hand-off PATCH or send.`);
    return checked.code;
  }
  const cur = checked.pr.body;
  let dl;
  try { dl = digest(); } catch { dl = "digest: none (unreadable transcript)"; }   // m2: the digest never blocks the land
  const e = handoffEdit(cur, { me, head, now: now(), review, next, digest: dl });
  if (e.error) { log(`ship --handoff refused #${pr}: ${e.error}; land stands, nothing written`); return 1; }
  // The WATCH send prints just above the verdict line, so the verdict and the UNOWNED tail keep their places.
  if (e.body === cur) { log(watchSend(pr, head)); log(`ship --handoff: #${pr} hand-off already written (no PATCH)`); }
  else {
    const w = patch(Number(pr), e.body, cur);
    const back = recheck({ landing: true, expectedPlan: planHash(e.body) });
    if (back.code || back.pr.body !== e.body) {
      log(`ship --handoff: #${pr} PATCH unverified (${w.error || (back.code ? "live PR could not be revalidated" : "saved body differs")}). No hand-off send. Re-run ship-pr --handoff on the current PR.`);
      return back.code || 3;
    }
    for (const c of e.changes) { if (c.was !== null) log(`- ${c.was}`); log(`+ ${c.now}`); }
    log(watchSend(pr, head));
    log(`ship --handoff: #${pr} hand-off written in one PATCH (${e.changes.length} line${e.changes.length === 1 ? "" : "s"})`);
  }
  handoffSends(pr, head, cur).forEach((l) => log(l));
  handoffBlock(pr, head, cur).forEach((l) => log(l));
  if (send) { log(`= handoff sends #${pr} (resolved; WATCH first):`); resolvedSends(pr, head, send).forEach((l) => log(`  ${l}`)); }
  return 0;
}

/** After the ready flip, read back the current PR before adding land. */
function apply(pr, p, { recheck, flip, label, log, handoffNext = false, ciRuns = fetchCiRuns, wait = sleepMs, now = Date.now }) {
  let flippedAt = null;
  if (p.draft !== false) {
    flippedAt = now();
    const f = flip(Number(pr));
    if (f.error) { log(`ship --apply: the ready flip of #${pr} failed: ${f.error} (nothing labelled)`); return 3; }
    log(`ship --apply: #${pr} flipped ready (pulls/${pr}/ccr/ready_for_review)`);
    const next = recheck();
    if (next.code || next.pr.draft !== false) { log(`ship --apply: #${pr} ready transition could not be verified for this landing request. Nothing labelled.`); return next.code || 3; }
    p = next.pr;
  } else log(`ship --apply: #${pr} is already ready (no flip)`);
  if (labelsOf(p).includes("land")) log(`ship --apply: #${pr} already carries land`);
  else {
    const l = label(Number(pr));
    if (l.error) { log(`ship --apply: adding land to #${pr} failed: ${l.error}; add it: gh api -X POST repos/${REPO}/issues/${pr}/labels -f 'labels[]=land'`); return 3; }
    log(`ship --apply: land added to #${pr}`);
  }
  if (flippedAt != null && ciRuns) readBackReadyRun(pr, p.head?.sha, flippedAt, { ciRuns, wait, log });
  if (!handoffNext) log(`land requested on #${pr}: refresh the Hand-off (node tools/ci/gh-body.mjs --pr ${pr} --set 'owner: landing <host>:<id>'), send UNOWNED #${pr} <head7>, end the turn; GitHub merges it, not you.`);
  return 0;
}

export function main(argv, { run = (a) => spawnSync(process.execPath, [path.join(ROOT, "tools/ci/ready-gate.mjs"), ...a], { stdio: "inherit" }).status ?? 3, log = console.log, closing = checkPr, getPr = fetchPr, getComments = fetchComments,
  getReceipt = (pr) => readReceipt(ROOT, "ready", pr), flip = ghFlip, label = addLand, patch = patchBody, getFiles = fetchFiles, getRuns = fetchRuns, getJobs = api, now = Date.now, env = process.env, digest = () => null,
  // An injected flip (a fixture) reads no live ci.yml runs unless ciRuns is injected too: no network, no wait in tests.
  ciRuns = flip === ghFlip ? fetchCiRuns : null, wait = sleepMs, resolveSend = briefResolve } = {}) {
  exitIfHelp(argv, USAGE);
  // The PR-argument contract (#13315): a bare <n> is --pr <n>, --k=v reads as --k v, an unknown flag is refused.
  const parsed = prArg(argv, { values: ["--host", "--review", "--next", "--repo", "--no-issue"], bools: ["--apply", "--handoff", "--unsubscribed", "--dry-run", "--send"] });
  if (parsed.error) { log(`ship refused: ${parsed.error}\n${USAGE}`); return 1; }
  argv = parsed.argv;
  const dry = argv.includes("--dry-run");
  if (dry) {
    argv = argv.filter((a) => !["--dry-run", "--apply", "--handoff", "--unsubscribed", "--send"].includes(a));
    log("ship --dry-run: read-only (no flip, label or body write)");
  }
  const pr = parsed.pr;
  if (!/^\d{1,7}$/.test(pr || "")) { log(USAGE); return 1; }
  const doApply = argv.includes("--apply"), doHandoff = argv.includes("--handoff");
  if (doHandoff && !doApply) { log(`ship refused #${pr}: --handoff writes the landing hand-off after --apply; run --apply --unsubscribed --handoff`); return 1; }
  if (argv.includes("--send") && !doHandoff) { log(`ship refused #${pr}: --send resolves the --handoff sends; run --apply --unsubscribed --handoff --send`); return 1; }
  const ri = argv.indexOf("--review"), review = ri >= 0 ? (argv[ri + 1] ?? "") : null;
  const ni = argv.indexOf("--next");
  const nextHandoff = ni >= 0 ? (argv[ni + 1] ?? "") : null;
  if (ni >= 0 && !doHandoff) { log(`ship refused #${pr}: --next updates the Hand-off \`next:\` line in --handoff; run --apply --unsubscribed --handoff --next "<text>"`); return 1; }
  if (review != null) {
    const spec = reviewSpec(review);
    if (spec.error) { log(`ship refused #${pr}: ${spec.error}`); return 1; }
    if (doApply && !doHandoff) { log(`ship refused #${pr}: --review with --apply needs --handoff (one PATCH); or run --review alone before the ship`); return 1; }
    if (!doApply && dry) { log(`ship --dry-run: would write the Hand-off review: line on #${pr} (nothing written)`); return 0; }
    if (!doApply) return writeReview(pr, review, { getPr, patch, me: sessionOwner(env), log });
  }
  const j = argv.indexOf("--repo");
  // The gate (ready-gate, closing-refs) reads REPO from the protected github-api.mjs: a foreign --repo would only change
  // the printed calls while every check ran against this repository (#7505 R11), so refuse it.
  if (j >= 0 && argv[j + 1] !== REPO) { log(`ship refused: --repo ${argv[j + 1] ?? "(missing)"} — the gate judges ${REPO} only (REPO is fixed in github-api.mjs); drop --repo`); return 1; }
  const hI = argv.indexOf("--host");
  const hostArg = hI >= 0 ? (argv[hI + 1] ?? "") : null;
  if (hostArg != null) {
    if (hostArg !== "claude" && hostArg !== "cursor") { log(`ship refused: --host ${hostArg || "(missing)"} (claude or cursor)`); return 1; }
  }
  let p0 = null;
  const me = doApply ? sessionOwner(env) : null;
  const host = hostArg || sessionHost(env);
  if (doApply) {
    p0 = getPr(Number(pr));
    const refuse = p0.error ? [`ship --apply refused #${pr}: owner-only, and the PR could not be read to check its Hand-off owner (${p0.error}). Nothing written.`]
      : applyOwnerRefusal(Number(pr), p0.json?.body || "", me, { host });
    if (refuse.length) { refuse.forEach((l) => log(l)); return 1; }
    if (!argv.includes("--unsubscribed")) {
      log(`ship --apply refused #${pr}: call unsubscribe_pr_activity on #${pr} first, then re-run with --apply --unsubscribed (your own flip and \`land\` would otherwise wake you for nothing, #8502 row 4). Nothing written.`);
      return 1;
    }
  }
  const c = closing(Number(pr));
  if (c.error) { log(`closing-refs could not judge #${pr} (${c.error}): re-run ship-pr`); return 3; }
  if (!c.ok) { c.lines.forEach((l) => log(l)); log(`ship refused #${pr}: reword the closing keyword(s) above in the PR body (gh api -X PATCH repos/${REPO}/pulls/${pr} -F body=@<file>), then re-run ship-pr`); return 1; }
  p0 ??= getPr(Number(pr));
  if (p0.error || !p0.json) { log(`ship could not read #${pr} (${p0.error || "missing PR data"})`); return 3; }
  const nii = argv.indexOf("--no-issue");
  const il = issueLinkRefusal(pr, p0.json, nii >= 0 ? (argv[nii + 1] ?? "") : null);
  il.lines.forEach((l) => log(l));
  if (il.code) return il.code;
  const lease = checkLease(Number(pr), p0.json, getComments, log, { apply: doApply });
  if (lease) return lease;
  const fl = getFiles(Number(pr)), files = fl?.error || !Array.isArray(fl?.json) ? null : fl.json;
  const stale = review != null && doApply ? reviewLine(review, p0.json.head?.sha).error : null;   // before any write
  if (stale) { log(`ship refused #${pr}: ${stale}`); log(`ship --apply: nothing flipped; subscribe_pr_activity on #${pr} again before you end the turn`); return 1; }
  const rv = reviewRefusal(pr, p0.json.body || "", p0.json.head?.sha, files, { pending: doApply && doHandoff ? review : null });
  if (rv) { rv.lines.forEach((l) => log(l)); if (doApply) log(`ship --apply: nothing flipped; subscribe_pr_activity on #${pr} again before you end the turn`); return rv.code; }
  if (labelsOf(p0.json).some((l) => VENDOR_LANES.includes(l))) reviewWarning(pr, p0.json, files).forEach((l) => log(l));
  if (doApply && p0.json.draft !== false) {
    const ticked = ciTick(Number(pr), p0.json, { getRuns, getJobs, getPr, patch, log });
    if (ticked.code) return ticked.code;
    if (ticked.pr) p0 = { json: ticked.pr };
  }
  const alreadyReady = doApply && p0.json.draft === false;
  const head = p0.json.head?.sha;
  const plan = doApply ? planHash(p0.json.body) : null;
  const started = Date.now();
  let code = alreadyReady ? 0 : run(["--pr", pr]);
  if (code === 0 && doApply) {
    const receipt = alreadyReady ? null : getReceipt(Number(pr));
    const recheck = ({ landing = false, expectedPlan = plan } = {}) => {
      const got = getPr(Number(pr));
      const p = got.json;
      if (got.error || !p || !/^[0-9a-f]{40}$/i.test(p.head?.sha || "") || typeof p.body !== "string") {
        log(`ship --apply could not verify the live head or body of #${pr} (${got.error || "missing PR head or body"})`);
        return { code: 3 };
      }
      if (p.state !== "open" || p.merged_at || p.merged || labelsOf(p).includes("hold")) {
        log(`ship --apply refused #${pr}: the PR is closed, merged or on hold`);
        return { code: 1 };
      }
      if (p.head.sha !== head || expectedPlan !== planHash(p.body) || ((alreadyReady || landing) && p.draft !== false)) {
        log(`ship --apply refused #${pr}: the head, Plan or Ready state changed; re-run ship-pr on the current PR`);
        return { code: 1 };
      }
      if (landing && !labelsOf(p).includes("land")) {
        log(`ship --handoff refused #${pr}: the PR no longer carries land`);
        return { code: 1 };
      }
      const refusal = applyOwnerRefusal(Number(pr), p.body, me, { host });
      if (refusal.length) { refusal.forEach(log); return { code: 1 }; }
      // The ready receipt covers the original Plan. Handoff readback checks the
      // planned land tick against the edited Plan and still pins the same head.
      if (!alreadyReady && !landing) {
        const gate = receiptVerdict(receipt, { pr, head: p.head.sha, plan });
        if (!gate.ok || receipt.head !== p.head.sha || Date.parse(receipt.at) < started) {
          log(`ship --apply refused #${pr}: ${gate.why || "the gate did not record a fresh receipt for this exact head"}`);
          return { code: 1 };
        }
      }
      return { code: checkLease(Number(pr), p, getComments, log, { apply: true }), pr: p };
    };
    const checked = recheck();
    const landed = checked.code || apply(pr, checked.pr, { recheck, flip, label, log, handoffNext: doHandoff, ciRuns, wait, now });
    return landed || !doHandoff ? landed : handoff(pr, { recheck, patch, head, me, now, log, review, next: nextHandoff, digest, send: argv.includes("--send") ? resolveSend : null });
  }
  if (code !== 0 && doApply) log(`ship --apply: nothing flipped; you unsubscribed for the flip, so subscribe_pr_activity on #${pr} again before you end the turn`);
  if (code === 0) nextCalls(pr, REPO, host).forEach((l) => log(l));
  else if (code === 1 && !doApply && readyGateLandOnly(p0.json)) {
    nextCallsLandOnly(pr, REPO, host).forEach((l) => log(l));
    log(`ship #${pr}: ready-gate status not-draft — PR already ready; add \`land\` only (flip nothing)`);
    return 0;
  } else if (code === 1) {
    const r = getPr(Number(pr));
    if (!r.error) planEdit(r.json?.body || "", r.json?.head?.sha || "", pr).forEach((l) => log(l));
    log(`ready-gate refused #${pr}: fix what its \`= ready-gate\` line names, then re-run ship-pr (no flip, no \`land\` yet)`);
  } else log(`ready-gate could not judge #${pr} (exit ${code}): re-run ship-pr`);
  return code;
}

/** The CLI's --handoff `digest:` reader (#13317): this session's own local transcript, or the none line. Never throws. */
export const sessionDigest = (env = process.env, home = os.homedir()) => landDigest(env.CLAUDE_CODE_SESSION_ID, { root: ROOT, home });

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) process.exitCode = main(process.argv.slice(2), { digest: () => sessionDigest() });
