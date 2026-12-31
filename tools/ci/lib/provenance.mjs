// provenance.mjs — "did Bryce decide this": a GitHub label event or comment is the owner's only when its actor is the
// owner AND it was not performed through a GitHub App. byAgent names the other kind (owner login through the Claude
// app), which only the config row's routine paths accept (#5455).
// @doc Provenance of GitHub label events and comments: byOwner (owner, no app), byAgent, decision: comments, label events.
// @section runner
// @skill steward
//
// Why (docs/plans/2026-11-03-agent-surface-reset.md §4.3): every agent in this repo writes to GitHub as `brycejmurrin`
// through the Claude GitHub App, so the login alone proves nothing. The one field that separates Bryce's own click on
// GitHub Mobile from an agent's write is `performed_via_github_app`: null on his clicks, the app object (`claude`) on
// agent writes. Verified on this repo's events 2026-11-03 (plan §4.1 "Platform facts"). A grant is therefore a label
// event or a `decision:` comment that passes `byOwner`; a quoted relay of his words in a PR body or comment is not.
//
// Reader: tools/ci/merge-gate.mjs (the `hold`, `config` and `base` rows). Issue events and issue comments share the fields read
// here: the actor (`actor` on an event, `user` on a comment) and `performed_via_github_app`.
//   https://docs.github.com/en/rest/issues/events#list-issue-events
//   https://docs.github.com/en/rest/issues/comments#list-issue-comments
// Every function is pure except readIssueEvents / readIssueComments, which take the GitHub client as an argument.
import { api as githubApi, REPO } from "../github-api.mjs";

/** The repository owner whose clicks and `decision:` comments are grants. tools/ci/dispatch.json `owner` overrides. */
export const OWNER = "brycejmurrin";
/** Rows per list page; a page shorter than this is the last one. */
export const PAGE_SIZE = 100;
/** `decision:` at the start of a comment (case-insensitive, leading whitespace allowed): Bryce's one-channel answer. */
export const DECISION_RE = /^\s*decision:/i;

/** The login that performed an event or wrote a comment (`actor` on an event, `user` on a comment). Pure. */
export const actorOf = (evt) => evt?.actor?.login ?? evt?.user?.login ?? null;

/** Did `owner` perform this event or write this comment, in person (no GitHub App)? The API always sends
 *  `performed_via_github_app`; a row without the field (or with any non-null value) is not the owner's. Pure. */
export function byOwner(evt, owner = OWNER) {
  if (!evt || !owner) return false;
  return actorOf(evt) === owner && Object.hasOwn(evt, "performed_via_github_app") && evt.performed_via_github_app === null;
}

/** The GitHub App slug every agent in this repo writes through (the Claude GitHub App). */
export const AGENT_APP_SLUG = "claude";

/** Did an agent perform this event: the owner's login AND `performed_via_github_app.slug` is AGENT_APP_SLUG? GitHub
 *  cannot tell one Claude session from another (the orchestrator, a PR's own worker), so this proves "an agent", not
 *  which one. Only merge-gate's config row reads it, for ROUTINE config paths (#5455). Pure. */
export function byAgent(evt, owner = OWNER) {
  if (!evt || !owner) return false;
  const app = evt.performed_via_github_app;
  return actorOf(evt) === owner && !!app && typeof app === "object" && app.slug === AGENT_APP_SLUG;
}

/** The GitHub App slug a Codex thread writes through (the ChatGPT Codex connector; docs/notes/GATE-PROVENANCE-2026-12-03.md). */
export const CODEX_APP_SLUG = "chatgpt-codex-connector";
/** The orchestrator bus issue (other-hosts.md §Orchestrator bus). */
export const BUS_ISSUE = 8679;
/** How long (ms) a Codex orchestrator's `ACTIVE` / `FALLBACK` on the bus stays live for a routine `config-ok` (D-083 (3)):
 *  12 h, one working session. A fresh `ACTIVE` re-opens it; a `HANDBACK` closes it. */
export const CODEX_ORCH_WINDOW_MS = 12 * 3_600_000;

/** Did a Codex thread perform this event: the owner's login AND `performed_via_github_app.slug` is CODEX_APP_SLUG? Pure. */
export function byCodex(evt, owner = OWNER) {
  if (!evt || !owner) return false;
  const app = evt.performed_via_github_app;
  return actorOf(evt) === owner && !!app && typeof app === "object" && app.slug === CODEX_APP_SLUG;
}

/** A bus comment's ```bus block → { from, kind, at } (FROM lower-cased, KIND upper-cased), or null. Pure. */
export function busBlock(c) {
  const m = /^\s*```bus[ \t]*\r?\n([\s\S]*?)\r?\n[ \t]*```/.exec(String(c?.body || ""));
  if (!m) return null;
  const f = Object.fromEntries([...m[1].matchAll(/^[ \t]*(FROM|KIND)[ \t]*:[ \t]*(\S+)/gim)].map(([, k, v]) => [k.toUpperCase(), v]));
  return f.FROM && f.KIND ? { from: f.FROM.toLowerCase(), kind: f.KIND.toUpperCase(), at: msOf(c) } : null;
}

/** D-083 (3): is a `config-ok` labeled event a live Codex orchestrator's? It must be byCodex, and the bus (#8679's
 *  comments, `bus`) must hold an `ACTIVE` or `FALLBACK` FROM `codex:*`, written through the Codex connector, posted
 *  at most CODEX_ORCH_WINDOW_MS before the event, with no `HANDBACK` from that same orchestrator between it and the
 *  event. `bus` null/undefined (unread) is no grant. → { ok, evidence }. Pure. */
export function codexOrchestratorLive(evt, bus, owner = OWNER, windowMs = CODEX_ORCH_WINDOW_MS) {
  if (!byCodex(evt, owner)) return { ok: false, evidence: `not a Codex connector write (${describeActor(evt)})` };
  if (!Array.isArray(bus)) return { ok: false, evidence: `the #${BUS_ISSUE} bus could not be read` };
  const t = msOf(evt);
  if (!t) return { ok: false, evidence: "the label event has no time" };
  const msgs = bus.filter((c) => byCodex(c, owner)).map(busBlock)
    .filter((b) => b && b.from.startsWith("codex:") && b.at && b.at <= t).sort((a, b) => a.at - b.at);
  const open = msgs.filter((b) => b.kind === "ACTIVE" || b.kind === "FALLBACK").at(-1);
  if (!open) return { ok: false, evidence: `no Codex orchestrator ACTIVE or FALLBACK on #${BUS_ISSUE} before it` };
  const iso = (ms) => new Date(ms).toISOString();
  const back = msgs.find((b) => b.kind === "HANDBACK" && b.from === open.from && b.at >= open.at);
  if (back) return { ok: false, evidence: `${open.from} posted HANDBACK on #${BUS_ISSUE} at ${iso(back.at)}, after its ${open.kind} at ${iso(open.at)}` };
  if (t - open.at > windowMs) return { ok: false, evidence: `${open.from}'s ${open.kind} on #${BUS_ISSUE} at ${iso(open.at)} expired (${windowMs / 3_600_000} h window)` };
  return { ok: true, evidence: `${open.from} ${open.kind} on #${BUS_ISSUE} at ${iso(open.at)}` };
}

/** Was this comment edited after it was posted (`updated_at` later than `created_at`)? Pure. */
export const isEdited = (c) => !!c?.updated_at && (Date.parse(c.updated_at) || 0) > (Date.parse(c.created_at || "") || 0);

/** Why an event is not the owner's, for a gate's evidence line: "<login> via app <slug>" / "not the owner". Pure. */
export function describeActor(evt) {
  const who = actorOf(evt) || "unknown";
  const app = evt?.performed_via_github_app;
  return app ? `${who} via app ${app.slug || app.name || "?"}` : who;
}

/** An unedited comment by the owner in person whose body starts with `decision:`. Pure. */
export const isDecisionComment = (c, owner = OWNER) => byOwner(c, owner) && !isEdited(c) && DECISION_RE.test(String(c?.body || ""))
  && !AGENT_SIGNATURE_RE.test(String(c?.body || ""));   // an unmarked connector's post with an agent footer is not his

/** The `labeled` / `unlabeled` events for one label, in the order given (the API lists oldest first). Pure. */
export const labelEvents = (events, label) => (events || [])
  .filter((e) => (e?.event === "labeled" || e?.event === "unlabeled") && e.label?.name === label);

/** The label events for `label` the owner performed in person. Pure. */
export const ownerLabelEvents = (events, owner = OWNER, label) => labelEvents(events, label).filter((e) => byOwner(e, owner));

/** The newest `labeled` / `unlabeled` event for `label` (by created_at, then list order), or null. Pure. */
export function newestLabelEvent(events, label) {
  const t = (e) => Date.parse(e?.created_at || "") || 0;
  let best = null;
  for (const e of labelEvents(events, label)) if (!best || t(e) >= t(best)) best = e;
  return best;
}

/** Is `label` currently on `labels` AND was it last ADDED by the owner in person? A label with no fetched events
 *  (`events` null/undefined) is not honoured: provenance unknown is not a grant. Pure. */
export function ownerSet(labels, events, label, owner = OWNER) {
  const names = (labels || []).map((l) => (typeof l === "string" ? l : l?.name)).filter(Boolean);
  if (!names.includes(label)) return false;
  const e = newestLabelEvent(events, label);
  return !!e && e.event === "labeled" && byOwner(e, owner);
}

const pathFor = (repo, tail) => (!repo || repo === REPO ? tail : `https://api.github.com/repos/${repo}/${tail}`);

/** Every page of a list endpoint through the repo's GitHub client → { rows } | { error }. A full last allowed page
 *  is an error: rows past it (the newest, on an oldest-first list) would be unseen. */
function readAll(pathQs, { request = githubApi, maxPages = 10 } = {}) {
  const rows = [];
  for (let page = 1; page <= maxPages; page++) {
    const r = request(`${pathQs}${pathQs.includes("?") ? "&" : "?"}per_page=${PAGE_SIZE}&page=${page}`);
    if (r?.error) return { error: r.error };
    const batch = Array.isArray(r?.json) ? r.json : [];
    rows.push(...batch);
    if (batch.length < PAGE_SIZE) return { rows };
  }
  return { error: `more than ${maxPages} pages of ${PAGE_SIZE}: the list is truncated` };
}

/** The issue/PR's events (labeled, unlabeled, closed, … oldest first), every page. { events } | { error }. */
export function readIssueEvents(repo, n, opts = {}) {
  const r = readAll(pathFor(repo, `issues/${n}/events`), opts);
  return r.error ? r : { events: r.rows };
}

/** The issue/PR's comments (oldest first), every page. { comments } | { error }. */
export function readIssueComments(repo, n, opts = {}) {
  const r = readAll(pathFor(repo, `issues/${n}/comments`), opts);
  return r.error ? r : { comments: r.rows };
}

// ── Corroboration (gate provenance, 2026-12-03 measurement: docs/notes/GATE-PROVENANCE-2026-12-03.md) ────────────────
// byOwner alone is not proof: GitHub records NO app on any `unlabeled` event (110 of 110 in 48 h), and writers that
// hold an owner token instead of an app installation (land.yml's LAND_TOKEN train builder, Cursor's gh, Grok/DAD's
// connector, a Claude session in an environment carrying a PAT) write `labeled` events and comments with
// `performed_via_github_app: null`, the same as his own click. scriptedShadow names the evidence that an owner-looking
// write was an agent's; a shadowed write is never a grant (fail closed: he can click again outside the window).

/** An agent's signature in a comment body: a host footer, a relay prefix, or a lane protocol line. A Cursor worker
 *  writes through GH_TOKEN (owner login, no app) and starts every comment `cursor:bc-<id>` (vendors.md §Cursor,
 *  #10799); the colon keeps a plain "Cursor …" sentence of Bryce's his. The line-start alternatives anchor to the
 *  body's first line (no `m` flag, #11486): a `decision: …` of his whose LATER line starts "orchestrator" or "Grok"
 *  stays his. The footer alternative matches anywhere. */
export const AGENT_SIGNATURE_RE = /Generated (?:by|with) \[?(?:Claude Code|Cursor|Codex|Grok|Antigravity)|^\s*(?:Grok|DAD|orchestrator|Relayed decision)\b|^\s*cursor:(?:bc-[\w-]+)?|^\s*antigravity:(?:[\w.-]+)?|^\s*(?:claims|releases|adopts PR) #\d+|^\s*UNOWNED #\d+/i;
/** An opening ```bus fence whose FROM: names an agent host (#15967: Grok bus posts carry no footer/app mark).
 *  Anchored to the body's start without `m`, preserving #11486 so a quoted bus fence later in Bryce's comment stays his. */
const OPENING_BUS_FENCE_RE = /^\s*```bus[ \t]*\r?\n([\s\S]*?)\r?\n[ \t]*```/;
const AGENT_BUS_FROM_RE = /^[ \t]*FROM[ \t]*:[ \t]*(?:grok|claude|codex|cursor|antigravity):/im;
/** True when the comment opens with a ```bus fence from an agent host (#15967). Pure. */
export const isAgentBusComment = (c) => {
  const m = OPENING_BUS_FENCE_RE.exec(String(c?.body || ""));
  return !!m && AGENT_BUS_FROM_RE.test(m[1]);
};
/** An agent's comment shadows an owner-looking event from SHADOW_LEAD_MS before it to SHADOW_WINDOW_MS after it: an
 *  agent logs its act right after (or just before) the write, while Bryce often taps a minute after an agent's ask,
 *  which must stay his. Also the window after an app-made create in which a label is the create's script. */
export const SHADOW_WINDOW_MS = 120_000;
export const SHADOW_LEAD_MS = 10_000;
/** How close (ms) an app-marked event must sit to share a burst with an owner-looking one (one script, one second). */
export const BURST_WINDOW_MS = 2_000;

const msOf = (x) => Date.parse(x?.created_at || "") || 0;

/** Is this comment an agent's: written through any app, carrying an agent signature, or opening with an agent bus fence? Pure. */
export const isAgentComment = (c) => !!c && (!!c.performed_via_github_app || AGENT_SIGNATURE_RE.test(String(c.body || "")) || isAgentBusComment(c));

/** The agent's comment that shadows this event (SHADOW_LEAD_MS before it to SHADOW_WINDOW_MS after it), or null. Pure. */
export function shadowComment(evt, comments) {
  const t = msOf(evt);
  return (t && (comments || []).find((x) => { const d = msOf(x) - t; return isAgentComment(x) && !!msOf(x) && d >= -SHADOW_LEAD_MS && d <= SHADOW_WINDOW_MS; })) || null;
}

/** Why an owner-looking event was (likely) an agent's write, or null when nothing shadows it. `ctx`: `events` (the
 *  issue's events), `comments` (its comments; null = unread, which shadows: provenance unknown is not a grant) and
 *  `issue` (the issue/PR object: created through an app shortly before is a scripted create). Pure. */
export function scriptedShadow(evt, ctx = {}) {
  const t = msOf(evt);
  if (!t) return "the event has no time";
  const { events = [], comments, issue = null } = ctx || {};
  if (comments === null) return "the comments could not be read";
  const near = (x, w) => { const u = msOf(x); return !!u && Math.abs(u - t) <= w; };
  const burst = (events || []).find((e) => e !== evt && e?.performed_via_github_app && near(e, BURST_WINDOW_MS));
  if (burst) return `an app write (${describeActor(burst)} ${burst.event || "event"}) at ${burst.created_at} in the same burst`;
  const c = shadowComment(evt, comments);
  if (c) return `an agent's comment (${describeActor(c)}) at ${c.created_at}, ${SHADOW_LEAD_MS / 1000} s before to ${SHADOW_WINDOW_MS / 1000} s after it`;
  const made = msOf(issue);
  if (issue?.performed_via_github_app && made && t >= made && t - made <= SHADOW_WINDOW_MS) {
    return `the issue was created through app ${issue.performed_via_github_app.slug || "?"} at ${issue.created_at} within ${SHADOW_WINDOW_MS / 1000} s`;
  }
  if (isTrainPr(issue)) return "a merge-train PR: its unmarked label writes are land.yml's LAND_TOKEN builder, never his click";
  return null;
}

/** The line every merge-train PR body carries (merge-train.mjs trainBody). */
export const TRAIN_BODY_MARK = "Built by `tools/ci/merge-train.mjs --build`; nobody pushes to this branch.";
/** Is this issue/PR row a merge train (a `train/` head ref on a pulls row, or the builder's body line on an issues
 *  row)? The builder writes with LAND_TOKEN, an owner token with no app marker, so every owner-looking label event on a
 *  train reads as byOwner (#8075 row 16); a train's own events grant nothing. A set `hold` still vetoes it
 *  (merge-gate holdVerdict reads the label, whoever set it). Pure. */
export const isTrainPr = (issue) => !!issue && (String(issue.head?.ref || "").startsWith("train/") || String(issue.body || "").includes(TRAIN_BODY_MARK));

/** scriptedShadow for a `hold` LIFT only (#9703). On a train, scriptedShadow voids every owner-looking event, which is
 *  right for a grant (the builder's LAND_TOKEN labels read as his) but left a train hold no way out: his own lift was
 *  voided too. The builder never writes `hold` (merge-train.mjs reads it, writes only `land`/`train`), so on a train a
 *  lift is weighed on the writer evidence at lift time instead: every non-train shadow (app burst, agent comment, app
 *  create), plus the builder's own traces, which carry no app marker: ANY other event in the same burst, a comment by
 *  the owner login or an agent within the shadow window, or the train created (by the builder) within
 *  SHADOW_WINDOW_MS before it. Grants keep scriptedShadow's blanket train rule. Pure. */
export function holdLiftShadow(evt, ctx = {}, owner = OWNER) {
  const { issue = null } = ctx || {};
  if (!isTrainPr(issue)) return scriptedShadow(evt, ctx);
  const plain = scriptedShadow(evt, { ...ctx, issue: { ...issue, body: "", head: undefined } });
  if (plain) return plain;
  const t = msOf(evt);
  const { events = [], comments = [] } = ctx || {};
  const burst = (events || []).find((e) => e !== evt && msOf(e) && Math.abs(msOf(e) - t) <= BURST_WINDOW_MS);
  if (burst) return `a merge train: another write (${describeActor(burst)} ${burst.event || "event"}${burst.label?.name ? ` ${burst.label.name}` : ""}) at ${burst.created_at} in the same burst is the builder's script`;
  const c = (comments || []).find((x) => { const d = msOf(x) - t; return (actorOf(x) === owner || isAgentComment(x)) && !!msOf(x) && d >= -SHADOW_LEAD_MS && d <= SHADOW_WINDOW_MS; });
  if (c) return `a merge train: a comment by ${describeActor(c)} at ${c.created_at}, ${SHADOW_LEAD_MS / 1000} s before to ${SHADOW_WINDOW_MS / 1000} s after it, may be the builder's`;
  const made = msOf(issue);
  if (!made) return "a merge train whose creation time is unknown";
  if (t >= made && t - made <= SHADOW_WINDOW_MS) return `a merge train created at ${issue.created_at}, within ${SHADOW_WINDOW_MS / 1000} s before it: the builder's script`;
  return null;
}

/** byOwner AND not shadowed by an agent's write (scriptedShadow). `ctx` undefined checks the events burst only (pure
 *  callers without comments); the live gate passes comments. Pure. */
export function byOwnerCorroborated(evt, ctx, owner = OWNER) {
  return byOwner(evt, owner) && !scriptedShadow(evt, { comments: [], ...(ctx || {}) });
}
