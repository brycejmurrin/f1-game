// host-token.mjs — the host stamp a non-Claude writer puts first in every GitHub comment (R10 E5, #13426).
// @doc Host tokens (`DAD:`, `cursor:bc-…`, `codex:…`, `grok:…`): which writer posted a comment made with Bryce's token.
// @section runner
// @skill steward
//
// DAD, Cursor workers (GH_TOKEN) and the Codex connector all write as `brycejmurrin` with no app marker, so the login
// alone cannot tell Bryce's own `decision:` from a relay (retro R10 E row F7: 108 of 135 comments on open PRs).
// Every non-Claude writer starts its comment with its host token (steward references/vendors.md §Every non-Claude
// host), and `isDecision` (gh-comments.mjs) refuses a `decision:` body that carries one, a `request-id:` line or an
// agent footer anywhere in it. Mirrors .claude/hooks/github_rules.py HOST_TOKEN once its guard patch lands
// (tests/unit/host-token.test.mjs checks parity then). Pure.

/** The non-Claude hosts, read by lease.mjs, child-health.mjs, pr-ci-relay.mjs and open-pr.mjs (#15967); pr-board.mjs
 *  keeps its own copy. */
export const FOREIGN_HOSTS = ["cursor", "codex", "grok", "antigravity"];
const HOSTS = FOREIGN_HOSTS.join("|");

const FOREIGN_OWNER_RE = new RegExp(String.raw`^(?:(?:landing|released)\s+)?(?:${HOSTS}):`, "i");
/** Is this Hand-off `owner` on a non-Claude host, bare or behind a `landing` / `released` word? Pure. */
export const isForeignOwner = (owner) => FOREIGN_OWNER_RE.test(String(owner ?? ""));

/** A host token at the start of a line: `DAD:`, or `<host>:<id>` for cursor / codex / grok / antigravity (`cursor:bc-…`). */
export const HOST_TOKEN_SRC = String.raw`^[ \t>]*(?:DAD:|(?:${HOSTS}):[A-Za-z0-9])`;
export const HOST_TOKEN_RE = new RegExp(HOST_TOKEN_SRC, "im");
/** `(posted by grok:DAD)` and the like: DAD's relays name the writer mid-line. */
const POSTED_BY_RE = new RegExp(String.raw`\bposted by (?:DAD|(?:${HOSTS}):[A-Za-z0-9])`, "i");
/** A request line (other-hosts.md §Cross-host requests): an ask, never an answer. */
const REQUEST_LINE_RE = new RegExp(String.raw`^[ \t>]*(?:(?:DAD:|(?:${HOSTS}):\S+)[ \t]+)?request[ -]id[ \t]*:`, "im");
/** Any host's footer (write-guard.mjs FOOTER_HOSTS; provenance.mjs AGENT_SIGNATURE_RE's footer arm). */
const FOOTER_RE = /Generated (?:by|with) \[?(?:Claude Code|Cursor|Codex|Grok|Antigravity)/i;

const LEADING_RE = new RegExp(String.raw`^\s*(DAD:|(?:${HOSTS}):[^\s·,;]+)`, "i");
/** The host token a body starts with (`DAD`, `cursor:bc-12`, …), else null. Pure. */
export function leadingHostToken(body) {
  const m = LEADING_RE.exec(String(body ?? ""));
  return m ? m[1].replace(/:$/, "") : null;
}

/** Does this body carry an agent's mark: a host token at a line start, `posted by <host>`, a `request-id:` line or
 *  an agent footer? Such a body is never Bryce's own `decision:`. Pure. */
export const carriesHostToken = (body) => {
  const b = String(body ?? "");
  return HOST_TOKEN_RE.test(b) || POSTED_BY_RE.test(b) || REQUEST_LINE_RE.test(b) || FOOTER_RE.test(b);
};
