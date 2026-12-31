// roles.mjs — fleet roles, not environment ids (#6887 phases 2 and 5, #7049).
// @doc Fleet roles → env ids (tests/data/fleet-roles.json), env-literal scan, rotation-block parser, routine reaper.
// @section runner
// @skill dispatcher
//
// WHY. Skills and briefs carried literal `env_…` ids; a rebuilt environment left stale ids in three files and a
// launch into the wrong one. A skill names a ROLE (`worker`, `orchestrator`); tests/data/fleet-roles.json is the one
// place an id lives, and `resolveRole` turns the role into { role, name, id, permissionMode }.
//
// Rotation (phase 5). An orchestrator that hands off writes a fenced ```orchestrator block (skill `handoff`,
// Orchestrator ending) on the orchestration issue: its successor's session, account tag, environment ROLE and the
// standing-routine trigger ids. `parseOrchestratorBlocks` reads every such block from comment bodies; `reapActs`
// is the FULL routine's step 0: one `disable trig_…` act per enabled trigger the newest block does not own.
//
// Lineage (#8019). A rotation breaks the parent chain `list_sessions {children:true}` follows: `lineageSessions` lists
// the live sessions under ANY orchestrator the blocks name, and `lineage: n/8` records the create_session depth so the
// hand-off asks for a fresh root before the platform cap (`freshRootNeed`).
//
// Anchor rotation (D-081). A block's `anchor:` line names an idle depth-1 session (and a backup) that spawns
// every successor on `SPAWN ORCH <url>`, so each orchestrator sits at anchor depth + 1 (`nextDepth`) and the lineage
// never reaches FRESH_ROOT_AT. Anchors are orchestrators of the chain (never workers), and never reaped or archived.
//
// Readers: tools/ci/brief.mjs (role, reap, orchestrator, lineage), tools/ci/child-health.mjs (--blocks),
// tests/unit/brief.test.mjs. Every function is pure except
// loadRoles, which reads the data file.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const ROLES_FILE = path.join(path.dirname(fileURLToPath(import.meta.url)), "../../../tests/data/fleet-roles.json");
/** A literal cloud-environment id (the platform's form: `env_` and a long base62 tail). */
export const ENV_LITERAL_RE = /\benv_[A-Za-z0-9]{20,}\b/g;
export const SESSION_RE = /^session_[A-Za-z0-9]+$/;
/** D-083 (#12917): a Codex orchestrator's block names `session: codex:<thread-or-task-id>`. It is never a Claude session:
 *  no send_message, no create_session child, no routine; it is reached through GitHub (a PR comment, bus #8679). */
export const CODEX_SESSION_RE = /^codex:[A-Za-z0-9][\w.-]{0,199}$/;
/** An Antigravity orchestrator's block names `session: antigravity:<id>`. Reached through GitHub (bus #8679). */
export const ANTIGRAVITY_SESSION_RE = /^antigravity:[A-Za-z0-9][\w.-]{0,199}$/;
/** The host of a block's (or a bare) session id: "codex" for `codex:…`, "antigravity" for `antigravity:…`, else "claude". Pure. */
export const sessionHost = (id) => {
  const s = String(id || "");
  if (s.startsWith("codex:")) return "codex";
  if (s.startsWith("antigravity:")) return "antigravity";
  return "claude";
};
export const TRIGGER_RE = /^trig_[A-Za-z0-9]+$/;

/** Which account's roles to use (2026-12-07, Bryce: "mention both depending on which Claude account"). Each Claude
 *  account has its own environments, and an id from the other is "not found". Order: an explicit key, APEX_ACCOUNT,
 *  the account one of whose role ids (orchestrator or worker, #11616 m1) equals APEX_ORCH_ENV (the orchestrator
 *  environment sets it to its own id), the file's `default`. A blank or whitespace value falls through, never throws.
 *  Returns { key, why } or null when the file has no `accounts`. Pure (env passed in). */
export function pickAccount(j, { account = "", env = {} } = {}) {
  const accts = j?.accounts;
  if (!accts) return null;
  const keys = Object.keys(accts);
  for (let [k, why] of [[account, "--account"], [env.APEX_ACCOUNT, "APEX_ACCOUNT"]]) {
    k = String(k ?? "").trim();
    if (!k) continue;
    if (!accts[k]) throw new Error(`account "${k}" (${why}) is not in tests/data/fleet-roles.json (${keys.join(" | ")})`);
    return { key: k, why };
  }
  const orch = String(env.APEX_ORCH_ENV || "").trim();
  const hit = orch && keys.find((k) => Object.values(accts[k].roles || {}).some((r) => r.id === orch));
  if (hit) return { key: hit, why: "APEX_ORCH_ENV" };
  return { key: accts[j.default] ? j.default : keys[0], why: "default" };
}

/** The roles table of one account from tests/data/fleet-roles.json (or `file`); `opts` as pickAccount, env defaults
 *  to process.env. A file with a flat `roles` (no `accounts`) is read as is. */
export function loadRoles(file = ROLES_FILE, opts = {}) {
  return loadAccount(file, opts).roles;
}

/** { key, why, label, roles } for the picked account; key null for a flat file. */
export function loadAccount(file = ROLES_FILE, { account = "", env = process.env } = {}) {
  const j = JSON.parse(fs.readFileSync(file, "utf8"));
  const pick = pickAccount(j, { account, env });
  if (!pick) return { key: null, why: "flat", label: "", roles: j.roles || {} };
  const a = j.accounts[pick.key];
  return { ...pick, label: a.label || "", roles: a.roles || {} };
}

/** Every account key in the file, for a hint line. */
export function accountKeys(file = ROLES_FILE) {
  return Object.keys(JSON.parse(fs.readFileSync(file, "utf8")).accounts || {});
}

/** Every env-id literal in a text, once each, in order. Pure. */
export function findEnvLiterals(text) {
  return [...new Set(String(text || "").match(ENV_LITERAL_RE) || [])];
}

/** A role key, or an environment's display name, to its row; null when unknown. A literal id is never resolved:
 *  briefs and skills name the role. Pure. */
export function resolveRole(nameOrRole, roles = loadRoles()) {
  const k = String(nameOrRole ?? "").trim();
  if (!k || findEnvLiterals(k).length) return null;
  const hit = roles[k] ? [k, roles[k]] : Object.entries(roles).find(([, r]) => r.name === k);
  return hit ? { role: hit[0], name: hit[1].name, id: hit[1].id, permissionMode: hit[1].permissionMode || "auto" } : null;
}

/** Bryce's design B (2026-12-12): every launched fleet role loads ONE skill, `fleet`, then reads its own page
 *  `.claude/skills/fleet/references/<page>.md`; the brief carries only per-launch facts. The page per role. */
export const FLEET_SKILL = "fleet";
export const FLEET_PAGES = Object.freeze({ sentinel: "sentinel", shepherd: "shepherd", sync: "sync", planner: "planner", hunter: "hunter", groomer: "groomer", retro: "retro" });
/** `skill fleet references/<page>.md`, for a page key of FLEET_PAGES (a report line or a `next:` act); null for any
 *  other key. Pure. */
export const fleetRef = (key) => (Object.hasOwn(FLEET_PAGES, key) ? `skill ${FLEET_SKILL} references/${FLEET_PAGES[key]}.md` : null);
/** A brief's line 2 for a fleet role: load the skill, then read the role page; `extra` is one clause appended after
 *  the page (e.g. the shepherd's lease pointer). Pure. */
export const fleetLoadLine = (key, extra = "") =>
  `Load skill \`${FLEET_SKILL}\` (Skill tool) first, then read its references/${FLEET_PAGES[key]}.md and follow it${extra}; they and AGENTS.md bind; this brief adds only per-launch facts.`;

/** #10211: the standing fleet roles a launch tag names, matched by PREFIX so a successor's numbered slug counts too
 *  (`apex:task-pr-sentinel`, `apex:task-pr-sentinel-2`; `apex:task-pr-shepherd`, `apex:task-pr-shepherd-2`). The bare
 *  `apex:task-pr-reviewer` is a ONE-OFF review task, not the standing shepherd (#10478). A title is the fallback for a
 *  row saved without tags (`PR sentinel <account> · <k>`, `PR shepherd <account> · <k>`; skill fleet §Session names).
 *  Readers: child-health (isSentinel, roleLiveness), status-board roleOf, orch-launch archiveSkip.
 *  Back-compat for one rotation (the shepherd was role `pr-review-ship` until 2026-12-12): the old tags
 *  `apex:task-pr-review-ship[-k]`, `apex:task-pr-reviewer-<k>` and a `PR reviewer` title still read as the shepherd;
 *  drop after 2026-12-26. */
export const SENTINEL_RE = /\bapex:task-pr-sentinel|\bpr[- ]sentinel\b/i;
export const SHEPHERD_RE = /\bapex:task-pr-shepherd\b|\bpr[- ]shepherd\b|\bapex:task-pr-review(?:-ship|er-\d+)\b|(?<![-:])\bpr[- ]reviewer\b/i;
/** "Sentinel", "Shepherd" or null for a list_sessions row: its launch tags when it has an `apex:` tag (a worker on an
 *  issue ABOUT the sentinel, titled so, is no sentinel), else its title. Pure. */
export function fleetRole(row) {
  const tags = (row?.tags || []).join(" "), title = String(row?.title || "");
  for (const t of /\bapex:/.test(tags) ? [tags] : [title]) {
    if (SENTINEL_RE.test(t)) return "Sentinel";
    if (SHEPHERD_RE.test(t)) return "Shepherd";
  }
  return null;
}

/** The id form two session ids compare by: `cse_x`, `session_x` and `claude:session_x` are one session. Pure. */
export const fleetKey = (id) => String(id ?? "").trim().replace(/^[a-z][a-z-]*:/i, "").replace(/^(?:cse|session)_/i, "");
/** Retro R10 B1 (#13426): THE fleet predicate, shared by `brief.mjs reap` (fleetKept) and child-health (roleLiveness,
 *  roleContext). "Sentinel", "Shepherd" or null for a list_sessions row: a recorded sentinel id (`recorded`, state.json),
 *  then the newest block's `sentinel:` / `shepherd:` line (`fleet`: fleetIds of that block), then the row's own launch
 *  tag or title (fleetRole). The block line goes stale at every rotation (B1: it named shepherd 4 while 6 was live), so
 *  the tag keeps a rotated successor's backstop routine. Archived-ness is the caller's test. Pure. */
export function sessionFleetRole(row, { fleet = new Map(), recorded = new Set() } = {}) {
  const k = fleetKey(row?.id);
  if (k && [...recorded].some((r) => fleetKey(r) === k)) return "Sentinel";
  for (const [id, role] of fleet) if (k && fleetKey(id) === k) return role === "sentinel" ? "Sentinel" : "Shepherd";
  return fleetRole(row);
}

const FENCE_RE =/^[ \t]*```orchestrator[ \t]*\n([\s\S]*?)^[ \t]*```[ \t]*$/gm;
const KEYS = Object.freeze(["session", "account", "env-role", "triggers", "at"]);

/** The standing routine triggers one Claude orchestrator holds (routines.md: FULL, LIGHT and the two REQUESTS scans;
 *  retro R10 B7: one number, the docs agree). A block's `triggers:` lists all of them, or `none` before they exist. */
export const ROUTINE_TRIGGERS = 4;

/** `= routines k/4 armed`: how many of the newest block's trigger ids are on the saved list_triggers {enabled:true}
 *  page (`triggers`: [{ id, enabled }]). null without a block or a page. Pure. */
export function routinesArmed(block, triggers) {
  if (!block || !Array.isArray(triggers)) return null;
  const on = new Set(triggers.filter((t) => t?.enabled !== false).map((t) => t.id));
  const k = (block.triggers || []).filter((id) => on.has(id)).length;
  return { k, of: ROUTINE_TRIGGERS, line: `= routines ${k}/${ROUTINE_TRIGGERS} armed (the newest block's ids on the enabled list_triggers page)` };
}

/** The block lint (retro R10 B6): what `brief.mjs lint --block` refuses in one block beyond the parse problems: a
 *  Claude block with no `anchor:` (D-081: every successor carries it forward), and a partial `triggers:` list (all
 *  ROUTINE_TRIGGERS ids, or `none` before they exist), an `account:` that is no fleet-roles key and an `at:` past the
 *  clock (#15020 R20). A Codex block (D-083) is exempt from all four. `raw` is the
 *  fence's text. Pure. */
/** How far past the clock a block's `at:` may sit before the lint refuses it (clock skew between hosts). */
export const AT_SKEW_MS = 5 * 60 * 1000;
/** The account keys the block lint checks against; null (no check) when the roles file is unreadable or flat. */
const lintAccounts = () => { try { const k = accountKeys(); return k.length ? k : null; } catch { return null; } };
/** Each ```orchestrator fence's inner text in `text`, in order (the `raw` blockLint takes). Pure. */
export const orchestratorFences = (text) => [...String(text || "").replace(/\r\n?/g, "\n").matchAll(FENCE_RE)].map((m) => m[1]);

export function blockLint(block, raw = "", { accounts = lintAccounts(), now = Date.now() } = {}) {
  if (block?.host === "codex" || block?.host === "antigravity") return [];
  const out = [];
  // #15020 R20: `account:` is the fleet-roles key; any other tag silently counts as the default account's (blockAccount),
  // so a typo routes the other account's workers here. A future `at:` wins newestBlock until the clock passes it.
  if (accounts?.length && block?.account && !accounts.includes(block.account)) out.push(`account "${block.account}" is not a tests/data/fleet-roles.json account key (${accounts.join(" | ")}; \`brief.mjs role orchestrator\` prints yours)`);
  const at = Date.parse(block?.at || "");
  if (Number.isFinite(at) && Number.isFinite(now) && at > now + AT_SKEW_MS) out.push(`at "${block.at}" is in the future (a later \`at:\` pins routing to this block; write the UTC time now)`);
  if (!block?.anchor) out.push("no `anchor:` line (D-081: name the anchor session and its backup; carry it forward unchanged)");
  const none = /^\s*triggers\s*:\s*none\b/im.test(raw);
  const n = (block?.triggers || []).length;
  if (!none && n !== ROUTINE_TRIGGERS) out.push(`\`triggers:\` lists ${n} id(s), not ${ROUTINE_TRIGGERS} (FULL, LIGHT, two REQUESTS; write \`triggers: none\` before they exist)`);
  return out;
}
/** The platform's lineage cap: a session at depth 8 cannot create_session, create_trigger or send_later (#8019
 *  drop 5, measured 2026-12-01 16:22Z). At FRESH_ROOT_AT the hand-off asks Bryce for a fresh root instead. */
export const LINEAGE_CAP = 8;
export const FRESH_ROOT_AT = 6;
const LINEAGE_RE = /^(\d+)\s*\/\s*(\d+)$/;
const SESSION_TOKEN_RE = /\bsession_[A-Za-z0-9]+\b/;

/** Every ```orchestrator block in one or more texts (comment bodies, oldest first). A block reads
 *      session: session_…        account: <tag>        env-role: orchestrator
 *      triggers: trig_…, trig_…  at: <ISO UTC>
 *  and optionally `anchor: session_… (depth 1; …); backup session_…` (D-081: `anchor`, `anchorBackup`, `anchorDepth`),
 *  `lineage: <n>/8` (the session's depth in its create_session chain), `watch: #n, #m` (the PRs the
 *  predecessor was subscribed to and handed to the sentinel), `predecessor: session_…`, and `sentinel: session_…` /
 *  `shepherd: session_…` (the live PR sentinel and PR shepherd; `brief.mjs send sentinel|shepherd` resolves from them;
 *  a `reviewer:` line still reads as `shepherd:`, drop after 2026-12-26). A parenthesised note after
 *  a trigger id and words after the env role are ignored (the blocks of 2026-12-01 carry both).
 *  Returns { blocks: [{ session, account, envRole, triggers, at, lineage, watch, predecessor, sentinel, shepherd, index }], problems }; a
 *  block with a problem is still listed (its problem names its index). Pure. */
export function parseOrchestratorBlocks(texts, roles = null) {
  const blocks = [], problems = [];
  for (const t of [].concat(texts || [])) {
    for (const m of String(t || "").replace(/\r\n?/g, "\n").matchAll(FENCE_RE)) { // CRLF comments too (#11469 m2)
      const kv = {};
      for (const line of m[1].split("\n")) {
        const mm = /^\s*([a-z-]+)\s*:\s*(.*?)\s*$/.exec(line);
        if (mm) kv[mm[1]] = mm[2];
      }
      const index = blocks.length;
      const host = sessionHost(kv.session);
      const lin = LINEAGE_RE.exec(kv.lineage || "");
      const b = { session: kv.session || "", account: kv.account || "", envRole: (kv["env-role"] || "").split(/\s/)[0],
        triggers: /^none\b/i.test(kv.triggers || "") ? [] : (kv.triggers || "").replace(/\([^)]*\)/g, " ").split(/[,\s]+/).filter(Boolean), at: kv.at || "",
        lineage: lin ? { depth: Number(lin[1]), cap: Number(lin[2]) } : null,
        watch: [...String(kv.watch || "").matchAll(/#(\d+)/g)].map((x) => Number(x[1])),
        predecessor: (SESSION_TOKEN_RE.exec(kv.predecessor || "") || [""])[0],
        index };
      // D-083: only non-Claude blocks carry `host` (a Claude block keeps its old shape).
      if (host === "codex" || host === "antigravity") b.host = host;
      // `sentinel:` / `shepherd:` only when the block names one, so a block without them keeps its old shape. The old
      // `reviewer:` line reads as `shepherd:` (back-compat for one rotation; drop after 2026-12-26).
      for (const [k, from] of [["sentinel", ["sentinel"]], ["shepherd", ["shepherd", "reviewer"]]]) {
        const id = from.map((f) => (SESSION_TOKEN_RE.exec(kv[f] || "") || [""])[0]).find(Boolean);
        if (id) b[k] = id;
      }
      // Anchor rotation (D-081): `anchor: session_… (depth 1; …); backup session_…` names the idle depth-1 session
      // that spawns every successor; only when the block names one, so a block without it keeps its old shape.
      const anchor = parseAnchor(kv.anchor);
      if (anchor.anchor) Object.assign(b, anchor);
      const bad = (why) => problems.push(`block ${index}: ${why}`);
      // Codex and Antigravity orchestrators hold no Claude routines (D-083): their blocks may leave out `triggers:`.
      for (const k of KEYS) if (!(k in kv) && !((host === "codex" || host === "antigravity") && k === "triggers")) bad(`missing ${k}:`);
      if (b.session && host === "claude" && !SESSION_RE.test(b.session)) bad(`session "${b.session}" is not a session_… id`);
      if (host === "codex" && !CODEX_SESSION_RE.test(b.session)) bad(`session "${b.session}" is not a codex:<thread-or-task-id> id`);
      if (host === "antigravity" && !ANTIGRAVITY_SESSION_RE.test(b.session)) bad(`session "${b.session}" is not an antigravity:<id> id`);
      if (findEnvLiterals(m[1]).length) bad("names an env_… id: write the role (env-role: orchestrator)");
      else if (b.envRole && roles && !roles[b.envRole]) bad(`env-role "${b.envRole}" is not a role in tests/data/fleet-roles.json`);
      for (const tr of b.triggers) if (!TRIGGER_RE.test(tr)) bad(`trigger "${tr}" is not a trig_… id`);
      if (b.at && Number.isNaN(Date.parse(b.at))) bad(`at "${b.at}" is not a timestamp`);
      if ("lineage" in kv && !lin) bad(`lineage "${kv.lineage}" is not <n>/${LINEAGE_CAP}`);
      if ("watch" in kv && !b.watch.length && !/^none\b/i.test(kv.watch)) bad(`watch "${kv.watch}" lists no #n (write \`watch: none\` when empty)`);
      blocks.push(b);
    }
  }
  return { blocks, problems };
}

/** An `anchor:` line's value → { anchor, anchorBackup, anchorDepth }: the first session token, the token after
 *  `backup`, and the `depth <n>` note (null when unstated). Empty fields for a blank or tokenless line. Pure. */
export function parseAnchor(value) {
  const v = String(value || "");
  const anchor = (SESSION_TOKEN_RE.exec(v) || [""])[0];
  if (!anchor) return { anchor: "", anchorBackup: "", anchorDepth: null };
  const backup = (/\bbackup\b[^\n]*?\b(session_[A-Za-z0-9]+)\b/i.exec(v) || [])[1] || "";
  const d = /\bdepth\s*(\d+)\b/i.exec(v);
  return { anchor, anchorBackup: backup !== anchor ? backup : "", anchorDepth: d ? Number(d[1]) : null };
}

/** Comment bodies from a saved file: a JSON array of comments or strings ({comments|data:[…]} too), else plain text. Pure. */
export function blockTexts(raw) {
  let j = null;
  try { j = JSON.parse(raw); } catch { /* a plain text file of comment bodies */ }
  return j == null ? [String(raw)] : (Array.isArray(j) ? j : j.comments || j.data || []).map((c) => (typeof c === "string" ? c : c.body || ""));
}

/** #10511 H5-1: the logins whose Board comments may carry a routing ```orchestrator block. Every agent and Bryce post
 *  as the repo owner (lib/provenance.mjs OWNER; #1780 read 2026-12-10: all 8 blocks on the last page). */
export const BOARD_LOGINS = Object.freeze(["brycejmurrin"]);
/** Is a Board comment's author trusted to route? An unknown author (a saved file of bare bodies) is the caller's own
 *  input: trusted. Pure. */
export const trustedAuthor = (login, logins = BOARD_LOGINS) => !login || logins.includes(String(login));

/** #10511 H5-1: the blocks a router may follow. Drops every block of a comment whose `authors[i]` is not a trusted
 *  login and every block with a problem (a malformed or unparsable record), so one forged or broken comment never
 *  steers or stalls routing; each drop is a `skipped` line. `authors` parallels `texts` (null: all trusted). Pure. */
export function routableBlocks(texts, { authors = null, roles = null, logins = BOARD_LOGINS } = {}) {
  const items = [].concat(texts || []), skipped = [], kept = [];
  for (let i = 0; i < items.length; i++) {
    const text = String(items[i] || "").replace(/\r\n/g, "\n");
    const fences = [...text.matchAll(/^[ \t]*```orchestrator[ \t]*$/gm)].length;
    if (!fences) continue;
    const who = authors?.[i];
    if (!trustedAuthor(who, logins)) { skipped.push(`comment ${i}: ${fences} block(s) by @${who}, not a Board login (${logins.join(", ")})`); continue; }
    const { blocks, problems } = parseOrchestratorBlocks([text], roles);
    if (blocks.length < fences) skipped.push(`comment ${i}: ${fences - blocks.length} unterminated \`\`\`orchestrator fence(s)`);
    for (const b of blocks) {
      // Only a routing field disqualifies: a hand-written `triggers: FULL` note (#1780 has six) keeps a retired
      // orchestrator in the lineage chain (lineageOrchestrators, the retired-session redirect).
      const own = problems.filter((p) => p.startsWith(`block ${b.index}:`)).map((p) => p.slice(p.indexOf(":") + 2))
        .filter((p) => !/^(?:trigger |watch |lineage |env-role "[^"]*" is not a role)/.test(p));
      if (!b.session || !b.account || b.envRole !== "orchestrator") own.push("not a complete orchestrator record (session, account, env-role: orchestrator)");
      if (!Number.isFinite(Date.parse(b.at)) && !own.some((p) => p.startsWith("at ") || p === "missing at:")) own.push(`at "${b.at}" is not a timestamp`);
      if (own.length) skipped.push(`comment ${i}: block ${b.session || "?"} skipped: ${own.join("; ")}`);
      else kept.push({ ...b, index: kept.length });
    }
  }
  return { blocks: kept, skipped };
}

/** Which account a block belongs to (Scoped orchestration, 2026-12-10: one orchestrator per Claude account may run in
 *  parallel, Bryce 2026-12-12 "so we can run in parallel"). Its `account:` when that is a fleet-roles account key, else
 *  the file's `default`: every block before 2026-12-12 carries the GitHub login, and they are all the default
 *  account's. Pure. */
export function blockAccount(b, j) {
  const accts = j?.accounts || {};
  return Object.hasOwn(accts, String(b?.account || "")) ? b.account : String(j?.default || "");
}

/** The scope a block reader routes within: the account `pickAccount` resolves (`--account`, APEX_ACCOUNT, APEX_ORCH_ENV,
 *  the default) and the fleet-roles JSON. `{ key: null }` (no filter) when the file is unreadable or flat. An account
 *  that does not resolve (an `--account` or APEX_ACCOUNT that is no key) is `{ key: null, json, error }`: still no
 *  filter for a reader, and a WRITER refuses on `error` (#15020 R21: board-log wrote to the other account's block). */
export function blockScope({ file = ROLES_FILE, account = "", env = process.env } = {}) {
  let json;
  try { json = JSON.parse(fs.readFileSync(file, "utf8")); } catch { return { key: null, json: null }; }
  try { return { key: pickAccount(json, { account, env })?.key || null, json }; }
  catch (e) { return { key: null, json, error: String(e.message).split("\n")[0] }; }
}

/** The blocks of the scope's account, so one account's orchestrator never routes another account's workers, restores
 *  its state or reaps its routines (an id from one account is "not found" on the other). A null scope keeps all. Pure. */
export function scopeBlocks(blocks, scope) {
  if (!scope?.key || !scope.json?.accounts) return [...(blocks || [])];
  return (blocks || []).filter((b) => blockAccount(b, scope.json) === scope.key);
}

/** The newest block: the latest `at`, ties to the later one in the texts. `host` (D-083): "claude" (the default) reads
 *  only Claude blocks, so every send_message / lineage / reap router keeps a Claude session; "codex" only Codex blocks;
 *  "any" every block. Pure. */
export function newestBlock(blocks, { host = "claude" } = {}) {
  let best = null;
  for (const b of blocks || []) {
    if (host !== "any" && (b?.host || "claude") !== host) continue;
    if (!best || (Date.parse(b.at) || 0) >= (Date.parse(best.at) || 0)) best = b;
  }
  return best;
}

/** #15015 m2: `newestBlock` compares `at:` only, so a seat that died without a successor stays "the newest" for days
 *  (a block dated 2026-12-19 resolved on 2026-12-25 to a session that refused messages). A block this old is named
 *  by its routers: an orchestrator re-posts its block at every rotation and FULL routine, well inside a day. */
export const STALE_BLOCK_HOURS = 24;
/** Whole hours since the block's `at:` (never negative); null when `at` is no timestamp. Pure. */
export function blockAgeHours(block, now = Date.now()) {
  const t = Date.parse(block?.at);
  return Number.isFinite(t) ? Math.max(0, Math.floor((now - t) / 3600e3)) : null;
}

/** The depth an anchor that names no `depth <n>` is taken to have: Bryce's anchor is depth 1 (D-081). */
export const ANCHOR_DEPTH = 1;
/** Does the block name an anchor whose successor would stay under FRESH_ROOT_AT? Then rotation never needs a fresh
 *  root: the anchor spawns the successor at anchor depth + 1 (D-081). Pure. */
export const anchorCovers = (block) => !!block?.anchor && (block.anchorDepth ?? ANCHOR_DEPTH) + 1 < FRESH_ROOT_AT;

/** The `lineage:` depth the successor of `block` writes (D-081): its LAUNCHER's depth + 1. With an `anchor:`
 *  line the anchor launches it (anchor depth + 1, 2 for Bryce's depth-1 anchor, whatever this block's depth); without
 *  one this block's session does (its depth + 1). null when neither depth is known. Pure.
 *  @returns {{ depth: number, cap: number, launcher: "anchor" | "predecessor", session: string } | null} */
export function nextDepth(block) {
  const cap = block?.lineage?.cap || LINEAGE_CAP;
  if (block?.anchor) return { depth: (block.anchorDepth ?? ANCHOR_DEPTH) + 1, cap, launcher: "anchor", session: block.anchor };
  const d = block?.lineage?.depth;
  return d == null ? null : { depth: d + 1, cap, launcher: "predecessor", session: block.session || "" };
}

/** The Needs line a hand-off posts instead of a create_session at depth >= FRESH_ROOT_AT, else null (#8019 B1).
 *  A block with no `lineage:` is judged unknown: null. A block whose `anchor:` spawns the successor under
 *  FRESH_ROOT_AT needs no fresh root (D-081): null. Pure. */
export function freshRootNeed(block) {
  const d = block?.lineage?.depth;
  if (d == null || d < FRESH_ROOT_AT || anchorCovers(block)) return null;
  return `start a fresh orchestrator from claude.ai: lineage ${d}/${block.lineage.cap || LINEAGE_CAP} (at ${LINEAGE_CAP} the platform refuses create_session, create_trigger and send_later); its prompt links the newest hand-off on #1780`;
}

/** One line on the lineage's depth for a status page or the reaper, e.g. "lineage 6/8 — fresh root due". Pure. */
export function lineageLine(block) {
  if (!block) return "lineage unknown (no ```orchestrator block)";
  if (!block.lineage) return "lineage unknown (the newest block has no lineage: line)";
  const { depth, cap } = block.lineage;
  const anchor = block.anchor ? `; anchor ${block.anchor} spawns the successor at ${nextDepth(block).depth}` : "";
  return `lineage ${depth}/${cap}${depth >= FRESH_ROOT_AT && !anchorCovers(block) ? " — fresh root due (skill handoff, Orchestrator ending)" : ""}${anchor}`;
}

/** Every orchestrator session the block chain names: each block's session, predecessor, anchor and backup anchor,
 *  so `lineageSessions` never lists an anchor as a worker (D-081). Pure. */
export function lineageOrchestrators(blocks) {
  const ids = new Set();
  for (const b of blocks || []) for (const id of [b.session, b.predecessor, b.anchor, b.anchorBackup]) if (id && SESSION_RE.test(id)) ids.add(id);
  return ids;
}

/** The anchor and backup-anchor ids every block names (D-081): never reaped, archived or listed as a worker. Pure. */
export function anchorIds(blocks) {
  const ids = new Set();
  for (const b of blocks || []) for (const id of [b.anchor, b.anchorBackup]) if (id && SESSION_RE.test(id)) ids.add(id);
  return ids;
}

/** Normalize a provider status bucket or its short form. Pure. */
export const normalizeSessionBucket = (bucket) => String(bucket || "").replace(/^SESSION_STATUS_BUCKET_/i, "").toLowerCase();

/** Does a session row (list_sessions / get_session) read as archived? A live list_sessions row says so in
 *  `session_status: "SESSION_STATUS_ARCHIVED"` while its status_bucket reads COMPLETED (measured 2026-12-01, #8019). Pure. */
export const isArchived = (s) => !!s && (s.archived === true || [s.status, s.session_status, s.status_bucket].some((v) => /archived/i.test(String(v || ""))));

/** FULL routine step 0. One act per ENABLED trigger to disable:
 *   - bound to an archived session (any trigger: nothing can resume there), or
 *   - a RECURRING trigger (cron_expression set) bound to a session other than the newest block's.
 *  One-shot check-ins (`send_later`, run_once_at) on a live session are a worker's own and are left alone, as are
 *  fresh-session triggers (no persistent_session_id). With no block, only the archived rule applies.
 *  `triggers`: list_triggers rows; `sessions`: list_sessions rows (or get_session results). Pure.
 *  @returns {{ trigger: string, session: string, why: string, line: string }[]} */
export function reapActs({ blocks = [], triggers = [], sessions = [], self = "" }) {
  const newest = newestBlock(blocks);
  const byId = new Map((sessions || []).map((s) => [s.id, s]));
  const anchors = anchorIds(blocks);
  const acts = [];
  for (const t of triggers || []) {
    if (!t || t.enabled === false || !t.persistent_session_id) continue;
    const sid = t.persistent_session_id;
    if (anchors.has(sid)) continue; // D-081: an anchor is never reaped, whatever its trigger or state.
    if (self && sid === self) continue; // #15019 R5: the caller never disables its own triggers (reapStop says why).
    let why = "";
    if (isArchived(byId.get(sid))) why = `bound to archived session ${sid}`;
    else if (newest && t.cron_expression && sid !== newest.session) why = `recurring, bound to ${sid}, not the newest orchestrator block's ${newest.session}`;
    if (why) acts.push({ trigger: t.id, session: sid, why, line: `disable ${t.id} (${t.name || "unnamed"}) — ${why}` });
  }
  return acts;
}

/** #15019 R5: why the calling session `self` must not reap, or null. It stops when a block of its own is not the
 *  newest, or when the rules above would disable a trigger bound to it (a hand-started seat with no block yet):
 *  either way another seat's block is newest and its own routines would read as stale. Pure. */
export function reapStop({ blocks = [], triggers = [], sessions = [], self = "" }) {
  const newest = newestBlock(blocks);
  if (!self || !newest || newest.session === self) return null;
  const own = (blocks || []).some((b) => b?.session === self) || reapActs({ blocks, triggers, sessions }).some((a) => a.session === self);
  return own ? `your block is not the newest (${newest.session}, ${newest.at || "?"}): disable nothing from this session; post your own block first (board-log.mjs) if this seat is taking over, else leave the reap to ${newest.session}` : null;
}

/** A session row's parent id (list_sessions `parent_session_id`; get_session may nest it). Pure. */
export const parentOf = (s) => String(s?.parent_session_id || s?.session_context?.parent_session_id || "");

/** #8019 A2: every NON-archived session whose parent is ANY orchestrator in the block chain, not only the current
 *  one. `list_sessions {children:true}` sees a session's own children; a rotation (or a fresh root Bryce starts)
 *  breaks that chain, and 16 live workers under archived orchestrators were invisible on 2026-12-01. The block chain's
 *  own orchestrators are left out (each is a child of its predecessor). `sessions`: list_sessions {mine:true} rows.
 *  #12654: a session the newest block names on its `sentinel:` or `shepherd:` line is `fleet` (that line, not its
 *  parent, is its link: a fleet session outlives the orchestrator that launched it), and is listed even when its parent
 *  is outside the chain; every other row is `worker`.
 *  @returns {{ id, title, parent, bucket, current: boolean, updated_at, role: "worker"|"fleet", fleet?: string }[]}
 *  current = its parent is the newest block's session. Pure. */
export function lineageSessions({ blocks = [], sessions = [] }) {
  const orch = lineageOrchestrators(blocks);
  const nb = newestBlock(blocks);
  const newest = nb?.session || "";
  const fleet = fleetIds(nb);
  const out = [];
  for (const s of sessions || []) {
    if (!s || isArchived(s) || orch.has(s.id)) continue;
    const parent = parentOf(s);
    const role = fleet.get(s.id);
    if (!orch.has(parent) && !role) continue;
    out.push({ id: s.id, title: String(s.title || ""), parent, bucket: normalizeSessionBucket(s.status_bucket) || String(s.status || "-"),
      current: parent === newest, updated_at: s.updated_at || "", role: role ? "fleet" : "worker", ...(role ? { fleet: role } : {}) });
  }
  return out;
}

/** #12654: the newest block's fleet sessions, id → `sentinel` | `shepherd`. Pure. */
export function fleetIds(block) {
  const m = new Map();
  for (const k of ["sentinel", "shepherd"]) if (block?.[k] && SESSION_RE.test(block[k])) m.set(block[k], k);
  return m;
}

/** #12654: the newest block's anchors (D-081) against the saved session rows, primary first. `state` is `live`,
 *  `archived`, `failed`, `disconnected` or `absent` (not in the saved pages). Anchors are orchestrators, so
 *  lineageSessions never lists them; this is their own view. Pure.
 *  @returns {{ id: string, slot: "primary"|"backup", state: string, bucket: string, title: string }[]} */
export function anchorRows({ blocks = [], sessions = [] }) {
  const nb = newestBlock(blocks);
  const byId = new Map((sessions || []).filter((s) => s?.id).map((s) => [s.id, s]));
  const out = [];
  for (const [slot, id] of [["primary", nb?.anchor], ["backup", nb?.anchorBackup]]) {
    if (!id || !SESSION_RE.test(id)) continue;
    const s = byId.get(id);
    const bucket = s ? normalizeSessionBucket(s.status_bucket) || String(s.status || "-") : "-";
    const state = !s ? "absent" : isArchived(s) ? "archived" : bucket === "failed" ? "failed" : s.connection_status === "disconnected" ? "disconnected" : "live";
    out.push({ id, slot, state, bucket, title: String(s?.title || "") });
  }
  return out;
}
