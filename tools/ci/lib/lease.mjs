// lease.mjs — the PR owner lease (skill `steward` §Lane 3): the Hand-off `owner:` grammar and the lease states.
// @doc The Hand-off `owner:` lease: its parser, the seven lease states and the adopted-unleased check.
//
// Grammar of the ```handoff block's `owner:` line (#5847, #6887 phases 3 and 4):
//   owner: <host>:<session> until <ISO UTC>    a live lease (at most 4 h ahead)
//   owner: landing <host>:<session> until <ISO UTC>   the owner added `land` and ended (steward §Land 4): GitHub lands
//                                              it; `lapsed` once the until-time passes (#8075 row 1). An older
//                                              `owner: landing …` with no until-time still reads `landing`.
//   owner: released <host>:<session>          the owner handed it back with a `releases PR #<n>` comment
//   owner: none                                 nobody holds it
// A PR body written before the two new words still reads right: a `releases PR #<n>` comment newer than every
// `adopts PR #<n>` comment is `released`; else a PR carrying `land` is `landing` (11-26 fixture, #7050), `lapsed`
// once its owner line's until-time has passed (#7837 F2).
// ADOPTED-UNLEASED (#6887 phase 4): the newest `adopts PR #<n>` comment names a session the owner line does not, and
// no `releases PR #<n>` came after it: the adopter has not written its lease, so its push is refused (ship-pr).
import { ADOPT_RE, RELEASE_RE } from "./gh-rows.mjs";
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
