// lease.mjs — the PR owner lease (skill `steward` §Lane 3): the Hand-off `owner:` grammar and the lease states.
// @doc The Hand-off `owner:` lease: its parser, the seven lease states and the adopted-unleased check.
//
// Grammar of the ```handoff block's `owner:` line (#5847, #6887 phases 3 and 4):
//   owner: <host>:<session> until <ISO UTC>    a live lease (at most 4 h ahead)
//   owner: landing <host>:<session> until <ISO UTC>   the owner added `land` and ended (steward §Land 4): GitHub lands
//                                              it; `lapsed` once the until-time passes (#8075 row 1). An older
//                                              `owner: landing …` with no until-time still reads `landing`.
//   owner: released <host>:<session>          the owner handed it back with a `releases PR #<n>` comment; both in one
//                                              call: `gh-body.mjs --release --pr <n>` (#11992: a parked cloud lease
//                                              ahead reads `live` to ownerLiveness, so a park with code left releases)
//   owner: none                                 nobody holds it
// A PR body written before the two new words still reads right: a `releases PR #<n>` comment newer than every
// `adopts PR #<n>` comment is `released`; else a PR carrying `land` is `landing` (11-26 fixture, #7050), `lapsed`
// once its owner line's until-time has passed (#7837 F2).
// ADOPTED-UNLEASED (#6887 phase 4): the newest `adopts PR #<n>` comment names a session the owner line does not, and
// no `releases PR #<n>` came after it: the adopter has not written its lease, so its push is refused (ship-pr).
import { ADOPT_RE, RELEASE_RE } from "./gh-rows.mjs";
import { FOREIGN_HOSTS } from "./host-token.mjs";
import { newestLabelEvent, ownerSet } from "./provenance.mjs";
import { ownerKey } from "./write-guard.mjs";

/** Hours a PARKED lease outlives its until-time (skill `steward` §Lane 3). */
export const PARK_GRACE_HOURS = 24;
/** Labels that park a PR: it waits on Bryce or on another PR. */
export const PARK_LABELS = ["needs-decision", "blocked"];
/** Every lease state, for a reader's table. */
export const LEASE_STATES = ["none", "open", "live", "parked", "lapsed", "landing", "released"];
const STATE_WORD = /^(landing|released)\b\s*/i;

/** Read a single field from the PR Hand-off block. Pure. */
export function handoffField(body, key) {
  const m = /```handoff\r?\n([\s\S]*?)```/.exec(String(body || ""));
  const line = m?.[1].split(/\r?\n/).find((l) => l.startsWith(`${key}:`));
  return line?.slice(key.length + 1).trim() || null;
}

/** The `owner:` line of the body's ```handoff block split into the owner and the lease's `until <ISO>`:
 *  { owner: "-" | text, until: ISO | null }. The owner keeps a `landing`/`released` word (leaseWord reads it), so a
 *  reader still finds the session id in it. Pure. */
export function handoffLease(body) {
  // CRLF bodies (#7505 R3) and a note after the until-time (`until <ISO> (renewed)`, R5) still read as the lease.
  const line = handoffField(body, "owner");
  if (!line) return { owner: "-", until: null };
  const u = /\s+until\s+(\S+)(?:\s.*)?$/.exec(line);
  const until = u && Number.isFinite(Date.parse(u[1])) ? u[1] : null;
  return { owner: (u ? line.slice(0, u.index) : line).trim() || "-", until };
}
/** `landing` | `released` when the owner value starts with that word, else null. Pure. */
export const leaseWord = (owner) => STATE_WORD.exec(String(owner || ""))?.[1]?.toLowerCase() || null;

/** The named owner, with the Claude provider and session aliases normalized. Other hosts keep their own ids. */
export function leaseOwnerKey(owner) {
  const token = String(owner ?? "").trim().replace(STATE_WORD, "").split(/\s+/, 1)[0];
  const claude = /^(?:cloud|claude|claude-code|claude-cloud):(.*)$/i.exec(token);
  if (claude) return `cloud:${ownerKey(claude[1])}`;
  if (/^(?:cse|session)_/i.test(token)) return `cloud:${ownerKey(token)}`;
  return token;
}

const byTime = (comments) => [...(comments || [])].sort((a, b) => Date.parse(a?.created_at || 0) - Date.parse(b?.created_at || 0));

/** The owner-change comments on PR `number`, oldest first: { kind: "adopt" | "release", session, at }. Pure. */
export function ownerEvents(comments, number) {
  const out = [];
  for (const c of byTime(comments)) {
    const body = String(c?.body || "");
    const a = ADOPT_RE.exec(body);
    if (a && Number(a[1]) === Number(number)) { out.push({ kind: "adopt", session: a[2], at: c.created_at || null }); continue; }
    const r = RELEASE_RE.exec(body);
    if (r && Number(r[1]) === Number(number)) out.push({ kind: "release", session: null, at: c.created_at || null });
  }
  return out;
}

/** The lease state for an owner line, the PR's labels and (optional) its comments. Pure. First match wins:
 *  the `landing`/`released` word → it (a `landing` lease past its until-time → lapsed); no owner → none (or released when the newest owner act is a release);
 *  newest owner act a release → released; `land` label → landing (lapsed past its until-time); no until-time → open; a park label → parked
 *  (up to PARK_GRACE_HOURS past the until-time) or lapsed; else live until the until-time, then lapsed. */
export function leaseState({ owner, until, labels = [], comments = null, number = null }, now = Date.now()) {
  const w = leaseWord(owner);
  // #8075 row 1: a landing lease lapses like any other once its until-time passes (8 landing leases with no until-time
  // sat on the 2026-12-03 board); one written before the until-time existed keeps reading `landing`.
  if (w === "landing" && until && now >= Date.parse(until)) return "lapsed";
  if (w) return w;
  const evs = comments && number != null ? ownerEvents(comments, number) : [];
  if (evs.length && evs[evs.length - 1].kind === "release") return "released";
  // #7837 F2: a `land` label does not keep a lease whose until-time has passed (#7780 read `landing` 5 h after its
  // owner's lease expired, its session archived): it reads `lapsed`, so the board shows nobody is watching.
  if (labels.includes("land")) return until && now >= Date.parse(until) ? "lapsed" : "landing";
  if (!owner || owner === "-" || /^none\b/i.test(owner)) return "none";
  if (!until) return "open";
  const end = Date.parse(until);
  if (labels.some((l) => PARK_LABELS.includes(l))) return now < end + PARK_GRACE_HOURS * 3600e3 ? "parked" : "lapsed";
  return now < end ? "live" : "lapsed";
}

/** ADOPTED-UNLEASED: { session, at } of the newest adoption when the owner line does not name its session and no
 *  release followed it, else null. Claude aliases refer to the same provider; other owners match by the full token. Pure. */
export function adoptedUnleased(body, comments, number) {
  const evs = ownerEvents(comments, number);
  const last = evs[evs.length - 1];
  if (!last || last.kind !== "adopt") return null;
  // #9259 R8 / #9317: `cse_X` and `session_X` name one session under any Claude host spelling; other providers stay
  // distinct, and the whole first token decides (#7505 R4: `session_1` is not `session_12`).
  const id = leaseOwnerKey(last.session);
  return id && id === leaseOwnerKey(handoffLease(body).owner) ? null : { session: last.session, at: last.at };
}

/** Minutes a head commit or an owner comment keeps a non-Claude owner live (#10861). */
export const OWNER_RECENT_MIN = 30;
/** Minutes of quiet (no head commit, no owner comment) after which a non-`cloud:` owner reads `gone` even while its
 *  lease `until` is ahead (#11975): Codex, Cursor and Grok threads write 3-4 h leases and often end without shipping,
 *  and no `get_session` can ask them. */
export const OWNER_LEASE_QUIET_MIN = 60;

const ownerComment = (id, comments) => byTime(comments).reverse().find((x) => id && String(x?.body || "").includes(id));

/** Whole minutes since the owner's newest activity: the head commit `headAt` or a comment naming its id; null when
 *  neither is known. The quiet measure of the non-cloud rule in ownerLiveness (#11975). Pure. */
export function ownerQuietMin({ owner, headAt = null, comments = [] }, now = Date.now()) {
  const key = leaseOwnerKey(owner);
  const id = key && key.includes(":") ? key.slice(key.indexOf(":") + 1) : "";
  const times = [headAt, ownerComment(id, comments)?.created_at].map((t) => (t ? Date.parse(t) : NaN)).filter(Number.isFinite);
  return times.length ? Math.floor((now - Math.max(...times)) / 60e3) : null;
}

/** The Board issue Bryce's `host-out:<host>` labels sit on (#14319). */
export const HOST_OUT_ISSUE = 1780;
/** Hosts a `host-out:<host>` label can void; never `cloud`, whose sessions get_session can ask. */
export const HOST_OUT_HOSTS = FOREIGN_HOSTS;

/** #14319: the `labeled` event of `host-out:<host>` when Bryce set it in person and it still stands on the Board issue,
 *  else null. `labels` and `events` are #1780's; events null (unread) → null. ownerSet only, never scriptedShadow:
 *  agents comment on #1780 all day, so a shadow test would void most of his real taps (#13459). Pure. */
export function hostOutEvent(labels, events, host) {
  const h = String(host || "").toLowerCase();
  if (!HOST_OUT_HOSTS.includes(h)) return null;
  const label = `host-out:${h}`;
  return ownerSet(labels, events, label) ? newestLabelEvent(events, label) : null;
}

/** The one-line cause a voided lease is reported with. Pure. */
export const hostOutWhy = (evt) => `${evt.label.name} set by Bryce ${evt.created_at} (#${HOST_OUT_ISSUE}, event ${evt.id})`;

/** The one owner-liveness test for every host (#10861, #11975; steward lease.md §When to adopt, skill fleet
 *  references/shepherd.md). Input: the Hand-off `owner`/`until` (handoffLease), the head commit's ISO time `headAt`,
 *  the PR's comments and, for a `cloud:` owner, its `get_session` status when the caller read it. → { host, verdict,
 *  why }. A lease `until` that is ahead keeps a `cloud:` owner `live`; a non-`cloud:` owner (FOREIGN_HOSTS) it
 *  keeps `live` only while the head commit or an owner comment (one naming its id) is under OWNER_LEASE_QUIET_MIN old,
 *  else `gone` ("lease until <t> but quiet <N> min (non-cloud)"). With no lease ahead: `live` when the head commit or
 *  an owner comment is under OWNER_RECENT_MIN old, or a `cloud:` owner's session reads `working`; `session` for a
 *  `cloud:` owner that failed the rest and whose session was not read (read `get_session`, then ask again); else
 *  `gone`. `released`, `landing` and no owner read `gone`. `hostOut` (#14319) is a hostOutEvent: an owner on that
 *  event's host reads `gone` whatever its lease or activity; absent, nothing changes. Pure. */
export function ownerLiveness({ owner, until = null, headAt = null, comments = [], sessionStatus = undefined, hostOut = null }, now = Date.now()) {
  const word = leaseWord(owner);
  const key = leaseOwnerKey(owner);
  if (!key || key === "-" || /^none$/i.test(key)) return { host: null, verdict: "gone", why: "no owner" };
  const host = key.includes(":") ? key.slice(0, key.indexOf(":")).toLowerCase() : null;
  if (word) return { host, verdict: "gone", why: `owner ${word}` };
  if (hostOut && HOST_OUT_HOSTS.includes(host) && hostOut.label?.name === `host-out:${host}`) return { host, verdict: "gone", why: hostOutWhy(hostOut) };
  const id = key.slice(key.indexOf(":") + 1);
  const c = ownerComment(id, comments);
  if (until && now < Date.parse(until)) {
    if (host === "cloud") return { host, verdict: "live", why: `lease until ${until}` };
    // #11975: a non-cloud lease holds only while its owner shows activity; the newest of head and owner comment counts.
    const quiet = ownerQuietMin({ owner, headAt, comments }, now);
    // No head time and no owner comment: nothing to measure quiet by, so the lease stands (a caller passes headAt).
    if (quiet === null || quiet < OWNER_LEASE_QUIET_MIN) return { host, verdict: "live", why: `lease until ${until}` };
    return { host, verdict: "gone", why: `lease until ${until} but quiet ${quiet} min (non-cloud)` };
  }
  const fresh = (iso) => iso && now - Date.parse(iso) < OWNER_RECENT_MIN * 60e3;
  if (fresh(headAt)) return { host, verdict: "live", why: `head commit ${headAt}` };
  if (c && fresh(c.created_at)) return { host, verdict: "live", why: `owner comment ${c.created_at}` };
  if (host === "cloud") {
    if (sessionStatus === undefined) return { host, verdict: "session", why: `get_session ${id}` };
    if (sessionStatus === "working") return { host, verdict: "live", why: "get_session working" };
  }
  const quiet = `no activity in ${OWNER_RECENT_MIN} min${host === "cloud" ? `, get_session ${sessionStatus || "missing"}` : ""}`;
  return { host, verdict: "gone", why: until ? `lease lapsed ${until}, ${quiet}` : `no lease, ${quiet}` };
}

// FOREIGN-GREEN (#12638, D-080): Bryce's standing grant (relayed on #12325, 2026-12-15 22:36 PT) lets the PR shepherd
// adopt, flip and `land` a green Codex or Cursor draft even while its owner's lease is live. Opt-in only
// (`gh-body.mjs --adopt --foreign-green`); a newer push by the owner makes the shepherd stand down (standDown).
/** Owner hosts the standing grant covers; `cloud:` and `grok:` owners still refuse a live-lease adopt. */
export const FOREIGN_GREEN_HOSTS = ["codex", "cursor"];
/** The `reason:` line the adopt comment carries under the grant. */
export const FOREIGN_GREEN_REASON = "Bryce standing grant (#12325)";
/** Check-run conclusions that count as green (a pending, cancelled or failed run does not). */
export const GREEN_CONCLUSIONS = ["success", "neutral", "skipped"];
/** The adoption marker gh-body writes with the lease PATCH: <!-- adoption: <head sha> <state hash> <receipt id> [red:…] -->. */
export const ADOPTION_MARKER_RE = /^<!-- adoption: ([a-f0-9]+) ([a-f0-9]{64}) ([a-f0-9-]{36})(?: red:(\S+))? -->$/m;

/** Whether the standing grant lets an adopter take this PR: { ok: true, host } or { error }. Input: the Hand-off
 *  `owner`, the leaseState `state`, the PR's labels, `draft`, the head's check runs and ready-gate's exit code on that
 *  head. Refuses a non-codex/cursor owner, a `landing` word or state, `hold`, `land` or a park label, a parked lease,
 *  a ready (non-draft) PR, a head with no check runs or any run not completed green, and a ready-gate exit other than 0.
 *  Pure. */
export function foreignGreenCheck({ owner, state, labels = [], draft, checkRuns = [], readyGateExit } = {}) {
  const key = leaseOwnerKey(owner);
  const host = key && key.includes(":") ? key.slice(0, key.indexOf(":")).toLowerCase() : null;
  const no = (why) => ({ host, error: `--foreign-green refused: ${why} (${FOREIGN_GREEN_REASON} covers green codex/cursor drafts only). Nothing written.` });
  if (!FOREIGN_GREEN_HOSTS.includes(host)) return no(`owner ${key || "-"} is not a codex: or cursor: session`);
  if (leaseWord(owner) || ["landing", "parked"].includes(state)) return no(`the lease is ${leaseWord(owner) || state}`);
  const bad = labels.filter((l) => ["hold", "land", ...PARK_LABELS].includes(l));
  if (bad.length) return no(`label ${bad.join(", ")}`);
  if (draft !== true) return no("the PR is not a draft");
  const runs = Array.isArray(checkRuns) ? checkRuns : [];
  if (!runs.length) return no("no check runs on the head");
  const notGreen = runs.filter((c) => c?.status !== "completed" || !GREEN_CONCLUSIONS.includes(c?.conclusion));
  if (notGreen.length) return no(`head checks not green: ${notGreen.map((c) => `${c?.name} (${c?.conclusion || c?.status})`).join(", ")}`);
  if (readyGateExit !== 0) return no(`ready-gate exited ${readyGateExit ?? "?"} on the head`);
  return { ok: true, host };
}

/** A `Claude-Session:` commit trailer: the session id it names (group 1); global, so matchAll only. */
const SESSION_TRAILER_RE = /^Claude-Session:[ \t]*\S*?\b(session_\w+)[ \t]*$/gim;

/** #13797 part 2: whether every commit a compare (`GET compare/<adopted>...<head>`, its json) lists after the adopted
 *  head is the adopter's own push: the adopted head is an ancestor (`status` "ahead", nothing behind), the list is whole
 *  (`ahead_by` rows) and each commit carries at least one `Claude-Session:` trailer, all naming `owner`'s session.
 *  Only a cloud: adopter can prove it (no other host writes the trailer). → { ok: true, count } or { error }. Pure. */
export function ownPushOnly(compare, owner) {
  const key = leaseOwnerKey(owner);
  if (!/^cloud:session_\w+$/i.test(key)) return { error: `the adopter ${key || "-"} is not a cloud: session, so no Claude-Session trailer can prove its push` };
  const rows = Array.isArray(compare?.commits) ? compare.commits : null;
  if (compare?.status !== "ahead" || compare?.behind_by) return { error: `the adopted head is not an ancestor of the new head (compare ${compare?.status ?? "unread"})` };
  if (!rows?.length || rows.length !== compare.ahead_by) return { error: `the compare lists ${rows?.length ?? 0} of ${compare?.ahead_by ?? "?"} new commits` };
  const foreign = rows.filter((c) => {
    const ids = [...String(c?.commit?.message ?? "").matchAll(SESSION_TRAILER_RE)].map((m) => leaseOwnerKey(m[1]));
    return !ids.length || ids.some((id) => id !== key);
  });
  if (foreign.length) return { error: `${foreign.length} of ${rows.length} new commit(s) lack ${key}'s Claude-Session trailer (${foreign.map((c) => String(c?.sha || "?").slice(0, 7)).join(", ")}): another writer pushed` };
  return { ok: true, count: rows.length };
}

/** The stand-down test before a flip under the grant: the body's adoption marker pins the head the adopter judged; a
 *  head that moved since (the owner pushed) stands the adopter down. `compare` (#13797), the compare json from the
 *  marked head to `headSha`, keeps a head the adopter itself pushed adopted (ownPushOnly, the lease owner's trailer
 *  on every new commit); a foreign commit still stands it down. → { ok: true, sha, ownPush? } or { error }. Pure. */
export function standDown(body, headSha, { compare = null } = {}) {
  const m = ADOPTION_MARKER_RE.exec(String(body || ""));
  if (!m) return { error: "no adoption marker in the body: adopt first (gh-body.mjs --adopt)" };
  const head = String(headSha || "");
  if (!/^[a-f0-9]{7,40}$/.test(head)) return { error: `no head sha (${JSON.stringify(headSha)})` };
  if (head === m[1]) return { ok: true, sha: head };
  const moved = `stand down: the head moved since the adopt (${m[1].slice(0, 7)} → ${head.slice(0, 7)})`;
  if (!compare) return { error: `${moved}; the owner pushed, flip nothing` };
  const own = ownPushOnly(compare, handoffLease(body).owner);
  if (own.error) return { error: `${moved}: ${own.error}; flip nothing` };
  return { ok: true, sha: head, ownPush: own.count };
}
