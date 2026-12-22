# Harness and environment fix plan (2026-12-07)

Summary: plan (nothing applied) for the fleet's cloud environments, their variables and setup scripts, and the routes to Cursor, Grok, Codex and the second Claude account; 9 decisions for Bryce

Kind: plan · Was due: 2026-12-21

Archived 2026-12-21 (#14323), not re-measured: the plan was answered on 2026-12-07 (§Decisions taken) and nothing cites it. The figures keep their original date.

Ask: Bryce, 2026-12-07 19:56Z: "So with this info let's use a fable planning session for fixing our environments
cars setups connections to other harnesses". Written by a planner session in environment W
(`cloud:session_017Yzwxz4hYd58CE2cV8pToZ`) on deploy tip `ae551598`. Nothing here was applied: no
`update_environment`, `create_environment` or `request_credential` call was made. Probes are HTTP codes, header
names and variable NAMES only.

## What changed from the launch facts

Three of the facts this plan started from were re-measured and come out differently.

1. **W's `GH_TOKEN` is not what writes to GitHub.** W holds a real-shaped fine-grained PAT in `GH_TOKEN` (93
   chars, `github_pat_` form; value never printed). But the session's HTTPS proxy replaces the credential on every
   call to `api.github.com`: `GET /user` answers 200 with the PAT, 200 with a bogus token and 200 with no
   `Authorization` header at all, and the response carries `X-Oauth-Client-Id` and a
   `Github-Authentication-Token-Expiration` a few hours ahead, which is a GitHub App user token, not the PAT.
   So a W worker's `gh api` writes go through the Claude GitHub App, like any other cloud session.
2. **The "mixed" provenance evidence is not mixed.** #9088 `labeled land` 18:37:50Z reads `app=claude` (an app
   write). #6559 `unlabeled claimed` 19:30:50Z reads `app=null` because GitHub records no app on ANY `unlabeled`
   event (110 of 110, `docs/notes/GATE-PROVENANCE-2026-12-03.md`; `tools/ci/lib/provenance.mjs:112-120`). The
   provenance rule in AGENTS.md §Coordination is therefore intact for labels added and comments posted from W.
   The PAT is still a problem: it is an owner secret stored in plain text that nothing uses (cure: decision D1).
3. **`APEX_ACCOUNT` has a reader and W needs it.** `tools/ci/lib/roles.mjs:40` reads it (`pickAccount`: `--account`,
   else `APEX_ACCOUNT`, else the account whose ids include `APEX_ORCH_ENV` at `:45-47`, else the file's `default`).
   Measured in this W session: with `APEX_ACCOUNT=w-i`, `node tools/ci/brief.mjs role worker` prints W's id; with
   it emptied it prints Full Access's id (`default`), which is "not found" on this account. The ENV W session's
   "nothing reads it" came from a stale read.

Confirmed as given: env variables reach only sessions started after the change; W's setup script is `npm ci` +
`ensure-built`; W's `AWS_*` are platform placeholders (14-char placeholder strings, not in W's variable list);
Grok Build 1.0.104 has no `cloud` command (#9100).

## 1. Environments

Account `w-i` was read with `list_environments` / `get_environment` at 19:58Z. Account `fullaccess-h` cannot be read
from this account ("not found" across accounts), so its two rows come from
`docs/notes/CLOUD-ENVIRONMENTS-2026-12-01.md` and are marked unverified; agent act A7 fills them.

| | I (orchestrator, w-i) | W (worker, w-i) | H (orchestrator, fullaccess-h) | Full Access (worker, fullaccess-h) |
|---|---|---|---|---|
| id | `fleet-roles.json` `w-i.orchestrator` | `w-i.worker` | `fullaccess-h.orchestrator` | `fullaccess-h.worker` |
| network | unrestricted | unrestricted | unrestricted (unverified) | unrestricted (unverified) |
| setup script | Codex, Grok, Cursor CLI installs, then `npm ci` + `ensure-built` (#9103 note; text not readable from W) | `npm ci` + `ensure-built` (read) | vendor CLIs, then `npm ci` (unverified) | `npm ci` (unverified) |
| network secrets | none | none | unknown | unknown |
| plan | keep script; prove it on a fresh container (A2) | no change | read it, then match I (A7) | read it, then match W (A7) |

A third environment, `Default` (limited network, no script), exists on `w-i`. The fleet does not use it: no change.

### Variables

Reader = the line on `ae551598` that reads the name. "no reader" = no code reads it on the tip.

| variable | on | reader on the deploy tip | verdict |
|---|---|---|---|
| `APEX_ROLE` | I | `.claude/hooks/github_rules.py:26`, `.claude/hooks/session-start.sh:117`, `.claude/hooks/session-ctx.mjs:59` | keep on I; never on W |
| `APEX_ORCH_ENV` | I | `.claude/hooks/github_rules.py:38`, `session-start.sh:117`, `tools/ci/lib/roles.mjs:45-47` | keep on I |
| `APEX_ACCOUNT` | I, W | `tools/ci/lib/roles.mjs:40` | keep on both (`w-i`); add `fullaccess-h` on H and Full Access (D2) |
| `APEX_CTX_SOFT` | I | `.claude/hooks/context-cap.py:100-101` | keep |
| `APEX_AGENT_WEBHOOK_URL` | I | `tools/ci/cursor-agents.mjs:392` (MCP host allowlist), `:384` (launch env allowlist) | keep while Cursor launches use the webhook |
| `APEX_AGENT_WEBHOOK_AUTH` | I | `tools/ci/cursor-agents.mjs:384`, `:407-412` | keep; it is a secret in plain text (D8) |
| `CURSOR_API_KEY` | I | `tools/ci/cursor-agents.mjs:91`, `tools/mcp/apex-harness-sessions.mjs:60-61`, `tools/ci/vendor-doctor.mjs:30` | keep on I; not on W (D3) |
| `GROK_API_KEY` | I | `tools/ci/vendor-doctor.mjs:34` (second name after `XAI_API_KEY`) | keep on I; not on W (D4) |
| `BROWSERSTACK_USERNAME`, `BROWSERSTACK_ACCESS_KEY` | I | `tools/mcp/browserstack-mcp.sh:53,58`, `tools/mcp/mcp-smoke.mjs:161` | D9: the `browserstack` MCP server fails to connect in W for want of them |
| `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY`, `AWS_DEFAULT_REGION` | I (set), W (platform placeholders) | only `AWS_DEFAULT_REGION` by name, `tools/perf/devicefarm-iphone.mjs:45`; the `aws` CLI it spawns (`:53-55`) reads the keys (AWS Device Farm iPhone runs, `docs/notes/AWS-DEVICE-FARM-IPHONE-2026-10-23.md`) | on I they were real saved keys, not placeholders (20 and 40 chars, measured by length and prefix only by the orchestrator). Keep them. They were removed at 20:14Z under D9 b and restored the same minute (B10, done). W: nothing to do |
| `GH_TOKEN` | W | `tools/ci/github-token.mjs:42`, the `gh` CLI; the proxy overrides it (above) | replace the PAT with a non-secret placeholder (D1): `gh` refuses to start with no token, and the proxy ignores its value |
| `GITHUB_TOKEN` | nowhere | `tools/ci/github-token.mjs:42` (fallback) | leave unset |

Names waiting on PRs (none is set anywhere today):

| variable | reader on the tip | arrives with | goes on |
|---|---|---|---|
| `APEX_HARNESS_ACCOUNTS` | no reader (0 matches) | #9101 (`tools/mcp/apex-harness-accounts.mjs`) | I |
| `CURSOR_API_KEY_B` | no reader (0 matches) | #9101, as an alias binding named in `APEX_HARNESS_ACCOUNTS` | I |
| `APEX_CURSOR_WRITE_API_KEY` | no reader (0 matches) | #8973 (ready, `land`, `config-ok`) | I |
| `APEX_GROK_WRITE_API_KEY`, `APEX_GROK_ENVIRONMENT_ID` | no reader (0 matches) | #9070 (draft) | I |
| `APEX_CLAUDE_B_OAUTH_TOKEN` | `tools/ci/vendor-doctor.mjs:115`, written to the child as `CLAUDE_CODE_OAUTH_TOKEN` at `:131` | on the tip already; the CLI control lands with #9027 | I |
| `OPENAI_API_KEY` | `tools/ci/vendor-doctor.mjs:32`, `tools/gen/voice-audition.mjs:50` | on the tip; Bryce said "Later" | I, later |
| `APEX_CODEX_AUTH_JSON_B64` + `APEX_CODEX_HOME` | `tools/ci/vendor-doctor.mjs:23`, `:116` | on the tip; the alternative to `OPENAI_API_KEY` | I, later |
| `ANTHROPIC_API_KEY`, `APEX_CLAUDE_AGENT_ID` | `tools/mcp/apex-harness-sessions.mjs:55-56` | removed by #9106 | never add |

Rule for all of the above: a key goes on I only. Workers do not launch or steer another harness (AGENTS.md
§Coordination: the orchestrator launches workers), so W and Full Access hold no vendor key.

## 2. Harnesses

Probes from this W session (20:00Z): `api.cursor.com`, `api.x.ai` and `api.openai.com` each answer 401 with no key,
so all three hosts are reachable. Keyed codes are the orchestrator's 18:20–19:45Z survey; W holds no key to repeat
them.

| harness | how a session reaches it | works today | blocked by | unblocked by |
|---|---|---|---|---|
| Cursor, account 1 | `cursor-agent` CLI (I's setup script); `CURSOR_API_KEY` → `api.cursor.com` (`tools/ci/cursor-agents.mjs`, `apex_cursor_agents`, `apex_harness_sessions` provider `cursor-cloud`) | key reads 200 in a fresh I session, 401 in the orchestrator started before the key change; reads only | weekly usage spent (Bryce 18:28Z, relayed on #9073); API launches need prepaid credit; no write tool on the tip | usage reset or credit (B4); #8973 for launch/steer, then `APEX_CURSOR_WRITE_API_KEY` (B5) |
| Cursor, account 2 | same route, a second key | nothing: no variable, no reader | #9101 unmerged (red draft CI on `66cda6b`) | #9101, then `CURSOR_API_KEY_B` + `APEX_HARNESS_ACCOUNTS` (B6) |
| Grok | `grok` CLI 1.0.104 (I); `GROK_API_KEY` → `api.x.ai`; cloud work only through Cursor agents (Grok Bot / DAD) | key 200, CLI signed in by key once #9103's doctor alias lands; `grok-cloud` provider reports a version error | weekly usage spent; CLI 1.0.x has no `cloud`; API launch refused for prepaid balance (#9070 body) | #9103 (ready, `land`); #9100; #9070, then `APEX_GROK_WRITE_API_KEY` + `APEX_GROK_ENVIRONMENT_ID` (B7) |
| Codex | `codex` CLI 0.174.0 (I); `OPENAI_API_KEY` → `api.openai.com`, or a saved `auth.json`; Codex's own cloud tasks write through the `chatgpt-codex-connector` app | CLI present, not signed in; Codex lanes run from Bryce's own tool and are healthy (#9101, #9107, #9108 are live Codex PRs) | no key; Bryce: "Later" | D5; nothing now |
| Second Claude account | `claude` CLI with `CLAUDE_CODE_OAUTH_TOKEN` from `APEX_CLAUDE_B_OAUTH_TOKEN` (`vendor-doctor.mjs:131`); `apex_claude_agents` reads | nothing: the variable is unset; each account sees only its own environments | token not minted; write control unmerged | B8 (`claude setup-token` on the other account); #9027 (ready, `land`) for start/follow-up |
| AWS Lightsail (two instances, per Bryce via the orchestrator 20:12Z) | SSH from Codex with its own key, renewed 2 h at a time; no cloud environment holds that key | reachable from Codex only | no reader on the tip (0 matches for `lightsail`), no route from a Claude session | nothing planned; write it down in `CLOUD-ENVIRONMENTS-2026-12-01.md` with A6 |
| Orchestrator bus | `apex_harness_inbox` → `gh api` on issue #8679 | works in cloud sessions (proxy auth) | the hosted MCP has no `gh` (`cli_unavailable`, #9108 body) | #9107 (ready, `land`) |

### #9106 and #9101

Both edit `tools/mcp/apex-harness-sessions.mjs`, `tools/ci/claude-agents.mjs`, `tools/mcp/apex-claude-agents.mjs`,
`docs/AGENT-SURFACE.md` and `tests/unit/apex-tools-mcp-agents.test.mjs`, so the second to land resolves a conflict.

**#9106 lands first.** It is Bryce's direct order ("Yes remove it", 19:10Z), 10 files, floor green, waiting only
on draft CI and `config-ok`. #9101 is 19 files with a red draft run. #9101 then syncs once and drops: the
`claude-managed` alias binding in `apex-harness-accounts.mjs`, the managed branch it extends in
`apex-harness-sessions.mjs` (10 mentions in its patch), the `ANTHROPIC_API_KEY*` / `APEX_CLAUDE_AGENT_ID` fixtures
in its tests, and the three `claude-managed` lines it adds to `docs/AGENT-SURFACE.md`. Its named Claude Code login
profiles (`claude-code-profile.mjs`, `apex-claude-auth.mjs`) stay. This plan does not push to either PR; the note
goes to #9101 as one comment (A4).

## 3. Fix list, in order

### Bryce's own acts

| # | act | Done when |
|---|---|---|
| B1 | Answer D1–D9 on this PR with `decision:` comments | each decision has his comment |
| B2 | If D1 = b or c: W → Edit → set `GH_TOKEN` to a non-secret placeholder such as `proxy-supplies-auth` (do not delete the variable: `gh` will not start without one); then revoke that PAT at GitHub → Settings → Developer settings → Fine-grained tokens (skip the revoke if it is the same token as the `LAND_TOKEN` repository secret) | a fresh W session's `GH_TOKEN` is the placeholder and `gh api user` still answers; A1's proof run passes |
| B3 | If D2 = add: set `APEX_ACCOUNT=fullaccess-h` on H and Full Access | A7's session reads it in both lists |
| B4 | Cursor: wait for the weekly reset, or add prepaid credit for API launches | a launch through #8973's tool returns an agent id, not a balance refusal |
| B5 | After #8973 merges: mint a repository-scoped Cursor write key; save as `APEX_CURSOR_WRITE_API_KEY` on I | fresh I session: the lifecycle tool's dry run reports the write binding configured |
| B6 | After #9101 merges: save the second Cursor key as `CURSOR_API_KEY_B` and the alias map as `APEX_HARNESS_ACCOUNTS` on I | fresh I session: `apex_harness_sessions` with the second alias lists that account's sessions |
| B7 | After #9070 merges and the xAI balance allows: `APEX_GROK_WRITE_API_KEY` + `APEX_GROK_ENVIRONMENT_ID` on I | fresh I session: a Grok start returns a receipt |
| B8 | Second Claude account: run `claude setup-token` signed in to the other account; save as `APEX_CLAUDE_B_OAUTH_TOKEN` on I | fresh I session: `node tools/ci/vendor-doctor.mjs` second-Claude row reads logged in |
| B9 | Start a fresh orchestrator in I after each batch of key changes (a running session never sees them) | the new session's `vendor-doctor` shows the new rows; the old one hands off (skill `handoff`) |
| B10 | Restore `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY` and `AWS_DEFAULT_REGION` on I (removed 20:14Z under D9 b; an agent cannot re-enter a secret) | a fresh I session lists the three names. **Done ~20:14Z**: Bryce re-entered the two keys, the orchestrator restored the region |

Each save is a plain variable today; D8 decides whether they become network secrets instead.

### Agent acts

| # | act | who | Done when |
|---|---|---|---|
| A1 | Label proof run: in a fresh W session (after B2), add and remove a scratch label on this PR and read both events | one worker, 5 minutes | `labeled` reads `app=claude`; the result is one comment here. The half already measured: this PR's own create, label and comment events (see Verified in the PR body) |
| A2 | Prove I's setup script on a fresh container: `command -v codex grok cursor-agent` and `vendor-doctor` | the next fresh I orchestrator | three paths printed; one line added to `CLOUD-ENVIRONMENTS-2026-12-01.md`. **Passed 20:09Z** (orchestrator's report): codex 0.174.0, grok 1.0.104, cursor-agent 2026.12.04 present; Cursor and Grok keys 200; Codex no key; roles resolve to W and I. The note line rides with A6 |
| A3 | Land #9103, #9107, #8973, #9027 (all ready with `land`; the train owns them) | orchestrator watches | each reads `merged_at` |
| A4 | #9106 first, then #9101: orchestrator adds `config-ok` on #9106's final head; one comment on #9101 naming what its sync drops (§2) | orchestrator; #9101's Codex owner syncs | #9106 merged; #9101 green with no `claude-managed` in its diff |
| A5 | #9100: `grok-cloud` on CLI 1.0.x reports `unsupported` as a clean `next:` line | one worker (issue is `ready`) | the issue's Done-when |
| A6 | Correct the record after #9103 merges (same file): add to `CLOUD-ENVIRONMENTS-2026-12-01.md` the proxy-auth finding, the `APEX_ACCOUNT` reader, and "keys on the orchestrator environment only" | one docs worker | docs-integrity green; the note cites this plan |
| A7 | Read H and Full Access from a session on account `fullaccess-h` (`get_environment` for both) and fill §1's two unverified columns | a worker launched on that account | the table has no "unverified" cell |
| A8 | `fleet-roles.json`: I's `purpose` still says its script "runs npm ci and ensure-built"; add the vendor CLIs. The file is outside this plan's scope | one worker, with A6 | `tests/unit/brief.test.mjs` green |
| A9 | Guard: `session-start.sh` prints one warning line when a cloud session's env holds a PAT-shaped `GH_TOKEN` or any vendor key while `APEX_ROLE` is not `orchestrator` | one worker (hook path: needs `config-ok`) | a unit test pins the line; no value is printed |

Ready now, with no decision needed: A2, A3, A4, A5, A7. A6 and A8 wait for #9103. A1 and A9 wait for D1.

## 4. Decisions for Bryce

Answer each on the PR as `decision: D<n> <option>`. The six questions the ENV W session
(`session_017YzwxxWZzVwBR7vtbfndcE`) holds are D1–D6; they are not asked a second time.

| # | question | options | pick |
|---|---|---|---|
| D1 | W's `GH_TOKEN` (your fine-grained PAT) | a: keep · b: swap the PAT for a placeholder on W · c: swap and revoke the PAT | **c**. Measured by the ENV W session at 20:05Z: `gh api user` works with a dummy `GH_TOKEN`, and `gh` refuses to start with none. The proxy authenticates every GitHub call, so nothing uses it; it is an owner token in plain text that a tool bypassing the proxy could use as you |
| D2 | `APEX_ACCOUNT` | a: keep on W and I only · b: also set it on H and Full Access · c: remove it | **b**. W needs it (without it a W session resolves Full Access); H and Full Access work by the default today, and naming the account makes that explicit |
| D3 | Cursor key on workers | a: main key · b: `_B` key · c: none | **c**. Workers launch nothing; both keys live on I |
| D4 | Grok on workers | a: key + CLI on W · b: none | **b**. Same reason; Grok cloud work goes through Cursor agents anyway |
| D5 | Codex key | a: `OPENAI_API_KEY` on I now · b: saved `auth.json` on I · c: later | **c**, as you said. Codex lanes run from your own tool and are landing PRs today |
| D6 | Label proof run (A1) | a: run it after D1 · b: skip | **a**. Five minutes; it turns the proxy finding into a recorded event |
| D7 | #9106 or #9101 first | a: #9106 first, #9101 drops Managed Agents · b: #9101 first, #9106 removes more | **a** (§2) |
| D8 | Vendor keys as plain variables on I (`CURSOR_API_KEY`, `GROK_API_KEY`, `APEX_AGENT_WEBHOOK_AUTH`, the new ones) | a: leave as variables · b: move to the environment's network secrets (the proxy injects them; the variable becomes a dummy) after #8973 and #9101 land · c: move now | **b**. A variable is readable by every tool in the session; moving now would collide with two PRs that change how the keys are read |
| D9 | `BROWSERSTACK_*` and `AWS_*` on I | a: leave · b: drop `AWS_*`, keep BrowserStack on I · c: drop both · d: copy BrowserStack to W so workers' `browserstack` MCP connects | **b**. No setup script installs `aws`; BrowserStack is a device-check tool the orchestrator can run, and workers do not start browsers on devices |

## Decisions taken (2026-12-07 20:12Z)

Bryce answered all nine at 12:12 PM PT ("Maybe now / Do all"), relayed by the orchestrator on PR #9110 (comment
7494665561): every pick. A relay picks among the posted options; an act only his own tap makes still waits for it.

| # | taken | who applies it |
|---|---|---|
| D1 | c: swap W's PAT for a placeholder, revoke the PAT | the ENV W session (`update_environment` on W, his approval card). **Applied 20:11Z**: W's `GH_TOKEN` is the non-secret text `proxy-auth-placeholder`. Left for Bryce: revoke the PAT on github.com (safe now that D6 passed) |
| D2 | b: `APEX_ACCOUNT` also on H and Full Access | a session on account `fullaccess-h`, or Bryce in Settings |
| D3 | c: no Cursor key on workers | no change |
| D4 | b: no Grok on workers | no change |
| D5 | c: Codex key later | no change |
| D6 | a: label proof run | the ENV W session, after D1. **Passed 20:14Z** in a fresh W session: `GH_TOKEN` is the placeholder, `gh api user` answers `brycejmurrin` with push access, `git ls-remote` works, and on #9110 the `documentation` label was added at 20:14:42Z (app `claude`) and removed at 20:14:47Z (no app recorded, as on every `unlabeled` event) |
| D7 | a: #9106 first | orchestrator (`config-ok` on #9106); #9101's owner drops Managed Agents at its sync |
| D8 | b: keys to network secrets later | after #8973 and #9101 merge |
| D9 | b: drop `AWS_*` on I, keep BrowserStack | applied by the orchestrator on I at 20:14Z, then found wrong: the keys were real and feed the Device Farm tool. This plan's pick was mistaken (it reasoned from "no setup script installs `aws`"). Restored ~20:14Z: Bryce re-entered the two keys and the orchestrator restored `AWS_DEFAULT_REGION`, so I's AWS set is as before |

## Not done here

- No environment was changed and no credential was requested.
- H and Full Access were not read (other account).
- Keyed vendor probes were not repeated from W (no keys there, by design).
- I's setup script text was not read (only the session running in an environment can read its script).
