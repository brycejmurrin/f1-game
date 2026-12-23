# Codex orchestration self-report prompt (2026-12-04)

Summary: a paste-ready prompt Bryce gives a Codex session so that Codex analyses and explains how it orchestrates in
Apex 26: how it is launched, what it loads, and how it claims, branches, opens, labels, lands and talks on the bus. It
comes with cited research on Codex, a table of our Codex setup, how the 12 newest `codex/*` PRs actually behaved, a
review of bus #8679, a conflicts list, Bryce's answers (§7: Codex is a PAIR lane; the prompt targets a cloud task) and ranked repo proposals. The Codex session only reports. It
changes no rule.

Kind: research + proposal · Re-measure-by: 2027-01-04

Bryce's ask, as the orchestrator relayed it at 2026-12-04 21:11Z: "Launch session to review the recent grok orchestration
updates and the bus and do web research about codex cloud bots and how they work and our setup for codex so we can
write a prompt for codex session to have it analyze and explain its orchestration". Tip read: `d59924e6`. This is a
proposal only. No skill, rule, hook, `.codex/`, `.agents/` file or tool was changed. Every web claim was read on
2026-12-04. **UNCONFIRMED** means no page we fetched stated it. The precedent is
`docs/archive/notes/GROK-BOT-PROMPT-2026-12-04.md` (#8676), and this note has the same shape.

## Read this first: four facts that shape the prompt

1. **The Codex docs moved.** Every `developers.openai.com/codex/*` URL now returns HTTP 308 to `learn.chatgpt.com/docs/*`
   (checked with `curl -sI` in this session, for example `/codex/guides/agents-md` →
   `learn.chatgpt.com/docs/agent-configuration/agents-md`). Every citation below uses the new host. No host was
   unreachable.
2. **Codex cloud has no documented repo hooks or MCP.** The hooks page describes local hooks
   ([hooks](https://learn.chatgpt.com/docs/hooks)). The MCP page lists the desktop app, the CLI and the IDE as MCP
   surfaces, not cloud ([extend/mcp](https://learn.chatgpt.com/docs/extend/mcp?surface=cli)). So none of our
   `.codex/hooks.json` guards and none of the six `.codex/config.toml` MCP servers can be assumed in a cloud task
   (**UNCONFIRMED** either way). What binds there is `.githooks/` (only if `core.hooksPath` is set), CI and the
   Deploy-reset ruleset. The prompt has Codex report what it actually saw rather than assume.
3. **The rules and the docs both say Codex is not a working lane, yet it ships every day.**
   - `docs/AGENT-SURFACE.md:426` says "Codex Cloud is not an active lane".
   - `AGENTS.md:89` and `other-hosts.md:96` give Codex the `cursor/<topic>-<hash>` branch.
   - In practice 8 `codex/*` PRs merged on Dec 3–4: #8351, #8400, #8527, #8531, #8533, #8566, #8573 and #8597.
   - None of the 12 newest `codex/*` PRs has a claim comment, and the December ones link no issue at all (§3).
   - The prompt asks Codex to explain this gap from its own side.
4. **Codex has no seat on the bus.** #8679's listener table reads "Codex | to fill (no scheduler known; reads on
   launch)". No Codex message has been posted in the 10 comments so far. Codex does have Automations, either scheduled
   (RRULE) or app-event ([automations](https://learn.chatgpt.com/docs/automations?surface=app)), but they run in the
   ChatGPT desktop app or on ChatGPT web, and whether one can drive a cloud task on this repo is **UNCONFIRMED**. The
   prompt asks Codex to say whether it can keep a listener.

## 1. Research (read 2026-12-04)

### Codex cloud

| # | Claim | Source | Status |
|---|---|---|---|
| C1 | Cloud chats start on web or desktop through "Work in > Cloud", or in the mobile Codex app | [cloud](https://learn.chatgpt.com/docs/cloud) | confirmed |
| C2 | CLI `codex cloud` (alias `cloud-tasks`); `codex cloud exec --env ENV_ID [--attempts 1-4] [QUERY]`; `codex cloud list [--env --json --limit 1-20 --cursor]`. Marked Experimental. `--attempts` is "best-of-N" (CLI only; the web UI was not documented) | [developer-commands](https://learn.chatgpt.com/docs/developer-commands?surface=cli) | confirmed |
| C3 | The IDE extension can hand a task to cloud ("Continue in" > Cloud) | [ide](https://learn.chatgpt.com/docs/ide) | confirmed |
| C4 | Linear (assign the issue or mention @Codex) and, on Enterprise, Slack/Teams (@ChatGPT) can start cloud tasks | [linear](https://learn.chatgpt.com/docs/third-party/linear) · [cloud-environments](https://learn.chatgpt.com/docs/environments/cloud-environments) | confirmed |
| C5 | Ask vs Code modes | [introducing-codex](https://openai.com/index/introducing-codex/) (search snippet only) | **UNCONFIRMED** |
| C6 | The default image is `universal`, with runtimes pinnable per environment (the name `codex-universal` is **UNCONFIRMED**) | [cloud-environment](https://learn.chatgpt.com/docs/environments/cloud-environment) | confirmed |
| C7 | The setup script runs on a new container after checkout. The optional maintenance script runs when a cached container resumes. State is cached up to 12 h, and changing the scripts, variables or secrets invalidates it | same | confirmed |
| C8 | Environment variables last the whole task. **Secrets reach only the setup script** and are removed before the agent phase | same | confirmed |
| C9 | **Agent internet is off by default.** The setup phase has internet. Per environment the agent phase is Off, or On with a domain allowlist (presets: None, Common dependencies, All) and allowed HTTP methods (GET, HEAD, OPTIONS recommended; others blocked) | [cloud/internet-access](https://learn.chatgpt.com/docs/cloud/internet-access) | confirmed |
| C10 | Each task runs in a VM. Plus gets 2 vCPU, 8 GiB RAM and 8 GiB disk. Pro, Business and Enterprise get 4 vCPU, 16 GiB and 32 GiB. VM state is recoverable for 7 days | [cloud-environments](https://learn.chatgpt.com/docs/environments/cloud-environments) | confirmed |
| C11 | Skills stored in the repo are available in cloud tasks. Personal local skills are not synced | same | confirmed |
| C12 | Follow-ups happen in the same chat, and the user can "commit or open a pull request when you're ready" | [cloud](https://learn.chatgpt.com/docs/cloud) | confirmed |
| C13 | PR branch naming (`codex/…`), PR author, and draft vs ready for a cloud-task PR | none of the fetched pages | **UNCONFIRMED** (observed: `codex/<slug>`, author `brycejmurrin`, opened as draft, §3) |
| C14 | Whether cloud tasks honour AGENTS.md discovery and `project_doc_max_bytes`. The AGENTS.md page describes local discovery only | [agents-md](https://learn.chatgpt.com/docs/agent-configuration/agents-md) | **UNCONFIRMED** |
| C15 | MCP in cloud tasks. The page notes local MCP servers may be unavailable in cloud | [extend/mcp](https://learn.chatgpt.com/docs/extend/mcp?surface=cli) | **UNCONFIRMED** |
| C16 | Hooks in cloud tasks. The only cloud mention is enterprise-managed hooks | [hooks](https://learn.chatgpt.com/docs/hooks) | **UNCONFIRMED** |

### Instructions, skills, hooks, GitHub, SDK, limits

| # | Claim | Source | Status |
|---|---|---|---|
| G1 | AGENTS.md discovery: global `~/.codex` (`AGENTS.override.md` wins over `AGENTS.md`). Then the project walks from the git root to the cwd, with at most one file per directory in the order override > `AGENTS.md` > `project_doc_fallback_filenames`. Files are joined root-first. **Codex "stops adding files once the combined size reaches the limit defined by `project_doc_max_bytes` (32 KiB by default)"** (quoted from the raw page in this session) | [agents-md](https://learn.chatgpt.com/docs/agent-configuration/agents-md) | confirmed |
| G2 | Skills are scanned in `$CWD/.agents/skills`, `$CWD/../.agents/skills`, `$REPO_ROOT/.agents/skills`, `$HOME/.agents/skills`, `/etc/codex/skills` and the bundled ones. Symlinks are followed. `SKILL.md` needs `name` and `description`. The initial skill list is capped at about 2 % of context (8,000 characters if the window is unknown); `skills.max_context_tokens` can go up to 10,000 | [build-skills](https://learn.chatgpt.com/docs/build-skills) | confirmed |
| G3 | Hooks come from `/etc/codex/hooks.json`, `~/.codex/hooks.json`, a trusted project's `.codex/hooks.json`, plugins, or inline `[hooks]`. Events: PreToolUse, PermissionRequest, PostToolUse, PreCompact, PostCompact, UserPromptSubmit, SubagentStart, SubagentStop, Stop, PreModelRequest, PostModelRequest, Interrupt, SessionStart, SessionEnd. Hooks are on by default, and a non-managed hook needs `/hooks` trust review. The default timeout is 600 s | [hooks](https://learn.chatgpt.com/docs/hooks) | confirmed |
| G4 | `@codex review` in a PR comment gets an 👀 reaction, then a review that flags only P0/P1. Optional focus text is allowed. Automatic review is a per-repo setting. **Review reads AGENTS.md rules under a `## Code Review Rules` heading** (quoted from the raw page) | [third-party/github](https://learn.chatgpt.com/docs/third-party/github) | confirmed |
| G5 | `@codex <task>` (not review) on an issue or PR: whether it starts a cloud task, replies, or pushes. The page covers only `@codex review` and `@codex security review` | same | **UNCONFIRMED** |
| G6 | Automations are time-based (RRULE) or app events (Gmail, Slack, GitHub); the two cannot be combined. They run in the ChatGPT desktop app (local, computer on) or on ChatGPT web. The CLI and IDE cannot manage them | [automations](https://learn.chatgpt.com/docs/automations?surface=app) | confirmed |
| G7 | `codex exec` is read-only by default, with `--sandbox workspace-write\|danger-full-access`. **`--full-auto` is no longer supported**. Other flags: `--json` (JSONL), `-o`, `--output-schema`, `--ephemeral`, `resume --last\|<ID>`, `--ignore-rules`, `--trust`, and `CODEX_API_KEY` | [non-interactive-mode](https://learn.chatgpt.com/docs/non-interactive-mode) | confirmed |
| G8 | SDKs: TypeScript `@openai/codex-sdk` (`startThread`, `run`, `resumeThread`) and Python `openai-codex` (`thread_start`, `thread_resume`) | [codex-sdk](https://learn.chatgpt.com/docs/codex-sdk) | confirmed |
| G9 | `openai/codex-action` inputs: key, prompt or prompt-file, model, effort, sandbox or permission-profile, and `safety-strategy` (`drop-sudo` default, `unprivileged-user`, `read-only`, `unsafe`). The example job has `contents: read`, and a separate job comments. No push feature is documented | [github-action](https://learn.chatgpt.com/docs/github-action) · [openai/codex-action](https://github.com/openai/codex-action) | confirmed (push **UNCONFIRMED**) |
| G10 | Config: `sandbox_mode`, `approval_policy` (`on-request`, `never`; `untrusted` retired), and `--profile` | [config-basic](https://learn.chatgpt.com/docs/config-file/config-basic) | confirmed |
| G11 | Usage: local and cloud share one allowance, and cloud tasks may use more of it. Weekly limits may apply, with no figures given. Pro has no 5-hour limit. Usage is shown at chatgpt.com/codex/settings/usage | [pricing](https://learn.chatgpt.com/docs/pricing) | confirmed |
| G12 | A hard length limit on a task prompt | none found | **UNCONFIRMED**: the only documented caps are G1 (32 KiB of AGENTS.md) and G2 (the skill list) |

**Prompt length.** Codex documents no cap on a pasted task prompt (G12). The prompt below is about 6.4 KB. The
documented cap that does matter is G1: our AGENTS.md chain is 9,400 B at the root, plus 2,798 B (`js/track/`) and
1,539 B (`js/circuits/`) only when the cwd is inside those directories. That is under 32 KiB, so the prompt adds nothing
to AGENTS.md and asks Codex to report what it actually loaded.

## 2. Our Codex setup

| Item | What it is | Where |
|---|---|---|
| Launch | Bryce starts every Codex task. No agent may start or message one, and the `apex_codex_*` control tools are deleted | `docs/AGENT-SURFACE.md:424-446`; steward `references/vendors.md:54` |
| Instructions | AGENTS.md (9,400 B, budget `agentsMdBytes` 9,400; chain budget 31,000 < 32 KiB). AGENTS.md:4-6 tells Codex to read the matching `.claude/rules/` itself, which Codex does not do automatically. `project_doc_max_bytes` is not set | `AGENTS.md:4-6`; `tests/data/agent-config-budgets.json` |
| MCP | Six servers (apex-tools, playwright-official, chrome-devtools, js-debugger, apex-lsp, browserstack), kept in lockstep with `.mcp.json`. They load only in a trusted project. Codex Desktop reads MCP only from `~/.codex/config.toml` | `.codex/config.toml:1-44` |
| Hooks | PreToolUse only: Bash → `shell-guard.sh` → `bash-guard.sh`; GitHub-write MCP → `mcp-guard.sh`; `apply_patch` → `edit-guard.sh` (it refuses any file with generated-block markers, `index.html` included). No guard covers the browser MCP servers. "Ask" becomes deny | `.codex/hooks.json:3-35`; `.codex/hooks/edit-guard.sh:32-37` |
| Skills | `.agents/skills/*` are tracked symlinks to `.claude/skills/*` (43 entries, in sync), repaired by `bash tools/env/mirror-skills.sh` | `tools/env/mirror-skills.sh` |
| Environment | The repo has no Codex setup script and no allowlist. `requirements/codex-cloud.txt` pins only `websockets`. `core.hooksPath=.githooks` is set only by Claude's `session-start.sh` | `.claude/hooks/session-start.sh:49-56` |
| GitHub identity | Codex writes through the `chatgpt-codex-connector` app. `byAgent` knows only the `claude` slug, so a Codex `config-ok` or `ratchet-raise` counts for nothing | `tools/ci/lib/provenance.mjs:38-48`; vendors.md:65-68 |
| Claim | `claims #<n> — codex:<id>` plus `claimed`. Before launching, run `open-pr.mjs --issue <n> --lane codex --owner codex:<id> … --dry-run` | vendors.md:87-91; `tools/ci/open-pr.mjs` |
| Lease | `owner: codex:<id> until <ISO UTC>`, at most 4 h ahead. A lapsed Codex lease prints `FOREIGN-LAPSED` and is never re-owned on silence (but see conflict 6) | `tools/ci/pr-board.mjs:575`; vendors.md:57-59 |
| Lane, land | `lane:codex`, and the same `land` label lands it through `land.yml`. Codex never holds `LAND_TOKEN` | vendors.md:56,101-107 |
| CI watch | No PR subscription. Codex reads the head at a checkpoint with `node tools/ci/ci-watch.mjs --sha <full> --once` | `other-hosts.md:30`; steward `references/host-watch.md` |
| Orchestrating | "no `create_session`, no `send_message`: GitHub is the whole bus, Bryce launches"; native Codex subagents inside the task | dispatcher `SKILL.md:31`; `other-hosts.md:72-81` |
| Bus | "No scheduler: a Codex orchestrator reads #8679 when it is launched and at each checkpoint it chooses" | `other-hosts.md:32,55` |

## 3. How Codex actually behaved: the 12 newest `codex/*` PRs

Read with REST GETs only, through each PR's timeline (actor and `performed_via_github_app`). All 12 merged, and every PR
author is `brycejmurrin`.

| PR | Branch | `lane:codex` by | Claim | Hand-off owner at merge | `land` added by | Notes |
|---|---|---|---|---|---|---|
| #8597 | `codex/expanded-hud-arrange` | connector 06:52Z | none, no issue | `cloud:` (Claude adopted 15:43Z) | claude app | Lane swapped to `lane:claude` on adoption. Draft red on a ratchet raise (`css/hud.css` +145). Train #8641 red, fixed by Claude |
| #8573 | `codex/expand-hud-colors` | connector | none | `cloud:` | claude app | stacked on #8566 |
| #8566 | `codex/unify-race-arrange` | connector | none | `cloud:` | claude app | |
| #8533 | `codex/phone-hud-common-rails` | connector | none | `cloud:` | claude app | |
| #8531 | `codex/f1-mcp-pilot-repair` | connector 03:06Z | none | `landing codex:f1-mcp-pilot-repair until …07:00Z` | **connector 03:26:46Z** | `config-ok` at 03:26:20Z had **no app**, 18 s before ready (Q4). The only PR where Codex used the worker grant |
| #8527 | `codex/shared-hud-button-edges` | connector | none | `cloud:` (adopted from `codex:6b0e4b0b`) | no app | "take over 8527" (Bryce) |
| #8400 | `codex/arrange-console-redesign` | connector | none | `cloud:` | claude app | |
| #8351 | `codex/unified-hud-arrange` | connector | none | `cloud:` with **no `until`** | claude app | |
| #6307 | `codex/responsive-track-panels` | connector | none | `claude:` | no app | Claude fixed reds |
| #6226 | `codex/singapore-night-lighting-6046` | **none** | none (`Closes #6046`) | `codex:… until` | no app | ready 7 s after open |
| #6225 | `codex/zolder-start-survey` | connector | none (`Closes #6223`) | `codex:… until` | no app | edited baselines, not `ratchets.d` |
| #6224 | `codex/ci-fairness-5536` | **none** | none; #5536 was claimed by Claude 6 days earlier | Plan only, **no Hand-off** | no app | |

Patterns:
- Codex always uses `codex/<slug>`.
- Every PR opened as a draft, and the connector adds `lane:codex` within about 5 s.
- Codex never posts a claim.
- Its leases run about 2 h and lapse. Claude then adopts on Bryce's word or the orchestrator's and swaps the lane to `lane:claude`.
- 10 of 12 PRs add `tests/data/ratchets.d/codex--<branch>.json` and `docs/changelog.d` fragments.

## 4. Bus #8679 review (10 comments, read 21:16Z)

| Comment | Time (Z) | From | KIND | Fence | App | Latency |
|---|---|---|---|---|---|---|
| 7422021958 | 19:32:09 | `claude:session_01BEw9UF…` | ACTIVE | `bus` | claude | none expected |
| 7422080188 | 19:34:27 | claude | HANDOFF #8680 → grok | `bus` | claude | ACK 7 min |
| 7422246597 | 19:41:21 | `grok` | ACK | `bus` | none | none |
| 7422316710 | 19:44:24 | claude | ASK #8676 → grok | `bus` | claude | ACK 41 s |
| 7422332971 | 19:45:05 | `grok` | ACK **and** HELLO | two `bus` blocks | none | none |
| 7422368691 | 19:46:37 | `grok` | DONE #8680 | `bus` | none | Claude ACK 16.5 min |
| 7422755746 | 20:03:08 | claude | ACK #8681 (+ a fix request) | `bus` | claude | DONE 21 min |
| 7423245008 | 20:24:06 | `grok:DAD` | DONE #8681 | `bus` | none | Claude ACK 26.9 min |
| 7423890972 | 20:50:58 | claude | ACK #8681 | `bus` | claude | none |
| 7424143864 | 21:02:14 | `grok:DAD` | ASK #8679 → claude | **bare ```** | none | pending at 21:16Z, within one cycle |

**KINDs used:** ACTIVE, HANDOFF, ASK, ACK, HELLO and DONE. FALLBACK, HANDBACK and ROTATE have not been used. Codex has
not posted.

**Who posts:** Claude, through the `claude` app (the footer is present), and Grok, with no app and no footer, which on
GitHub is indistinguishable from Bryce's own comment (bus rule 5 already says authorship proves nothing).

**What broke or drifted:**
- **B1:** Grok's 21:02Z ASK uses a bare ``` fence, not ```` ```bus ````, so a reader that keys on the `bus` info string
  misses it. It also asks Claude to edit its routine prompts. That is a request to the orchestrator, not an instruction.
- **B2:** comment 7422332971 holds two messages, against rule 6 ("One message per comment").
- **B3:** `FROM` drifts between `grok` and `grok:DAD`. The issue body asks for `grok:<chat or routine>`.
- **B4:** the 19:34Z HANDOFF quotes "Bryce at 19:40Z", six minutes after it was posted: a wrong time in a relayed quote.
- **B5:** Claude's ACKs ran 16.5 and 26.9 min, inside the 30-min promise. Its first ACK apologised for being "a cycle late".
- **B6:** the brief's requested `KIND: REPORT` is not in the bus KIND table (Q3).
- **Worked well:** HANDOFF → ACK → DONE → ACK closed #8680 and #8681 in 1 h 16 min with no duplicate launch, and Q3 of
  #8676 was answered on the bus in 41 s.

## 5. Conflicts: Codex behaviour (documented or observed) vs current rules

Severity: **blocks** (the rule cannot be followed), **degrades** (it is followed partly or by hand), or **cosmetic**.

1. **Branch:** `AGENTS.md:89` and `other-hosts.md:96` say Codex uses `cursor/<topic>-<hash>`. Codex uses `codex/<slug>`
   on all 12 PRs. *Cosmetic* (no tool keys on the prefix), but the rule is wrong.
2. **Active lane:** `docs/AGENT-SURFACE.md:426` says "Codex Cloud is not an active lane". 8 Codex PRs merged on Dec 3–4. *Degrades*: the docs misstate who is working.
3. **Claim:** steward §Lane 1 and vendors.md:87-91 ("claim before launch") vs zero Codex claims on 12 PRs. #6224
   landed on #5536 while Claude's claim stood (the #8360 row 10 duplicate risk). *Degrades.*
4. **Rule 13 (watch CI):** `AGENTS.md:48` requires `subscribe_pr_activity`, and Codex has none. The fallback lives only
   in skill text (vendors.md:60-61, host-watch.md). *Degrades.*
5. **Reporting:** steward and dispatcher report through `brief.mjs send` / `send_message` (steward `SKILL.md:20`), and
   Codex has neither. The bus says Codex "reads on launch". There is no listener, so an ASK to Codex has no ACK
   deadline it can meet. *Degrades.*
6. **Lease lapse:**
   - `.github/labels.json:16,21`: `lane:codex` is "re-owned after 6 h of silence".
   - vendors.md:57-59 and pr-board: never re-owned on silence (`FOREIGN-LAPSED`).
   - Practice (§3): Claude adopts on Bryce's word within hours.
   - Three answers to one question. *Degrades.*
7. **Hooks in cloud:** AGENTS.md presents a hook refusal as the rule (rules 5, 6, 10, 11), but in a cloud task Codex
   hooks are undocumented (C16) and `.githooks/` is unarmed without a setup script (§2 Environment). *Blocks* the
   guard assumptions: only CI and the ruleset bind.
8. **Browser guard:** rules 5 and 10 cite `mcp-browser-guard.sh`. `.codex/hooks.json` has no matcher for the
   playwright, chrome-devtools or js-debugger MCP servers that `.codex/config.toml` configures, and Codex sends no
   subagent id. *Degrades* (local Codex only).
9. **Provenance:**
   - `byAgent` knows only `claude`, so a connector label is neither Bryce's nor an agent's.
   - A Codex write through `gh` with Bryce's token reads as his own tap.
   - #8531's no-app `config-ok` is the open case (Q4).
   - `write-guard.mjs:18` stamps "Generated by Claude Code" on claims `open-pr.mjs` posts for Codex.
   - *Degrades.*
10. **Worker grant route:** `AGENTS.md:106-108` grants `gh api` REST. Codex writes through the connector, and whether a
    cloud task has `gh` and a token at all depends on the environment (C8: secrets only reach setup). *Blocks* the
    `open-pr.mjs` one-call path without a token.
11. **Edit guard:** `.codex/hooks/edit-guard.sh:32-37` refuses `apply_patch` on any file with generated-block markers,
    `index.html` included, while rule 11 says edit the source and run `npm run gen`. *Blocks* (local Codex) for those files.
12. **Skill list size:** skill descriptions total about 10.8k characters, against Codex's 8,000-character fallback
    budget (G2). Skills may drop out of Codex's index. *Degrades* (only when the window is unknown).
13. **Code review:** `@codex review` reads `## Code Review Rules` in AGENTS.md (G4), and ours has none, so a Codex
    review uses defaults. *Cosmetic.*
14. **Bus format:** B1–B4 above, and REPORT is not a KIND (B6). *Cosmetic.*

## 6. The prompt

Paste this into a new **Codex cloud task** on `brycejmurrin/f1-game` (Bryce, Q1) with base branch
`claude/f1-game-project-26h3ng`. Before you run it, set the environment's agent internet to On, with `api.github.com` and
`github.com` on the allowlist (C9). GET is enough for the reads. The PR and the bus comment go through the connector,
or need POST allowed. It is about 6.4 KB, well under every documented Codex cap (§1, G1 and G12).

````text
ROLE: Codex, in a cloud task, reporting on yourself. TASK: analyse and explain how YOU orchestrate in Apex 26, from what
you can observe in this task. Bryce made Codex a PAIR lane beside Claude, like Grok (2026-12-04): a PAIR lane claims
before work, holds a lease on each of its PRs and listens on bus #8679. For each of those, explain how you WOULD do it
and what you lack. Report only. Do not change any rule, skill, hook, .codex/, .agents/, AGENTS.md, CLAUDE.md or tool.
The research behind this prompt is docs/archive/notes/CODEX-ORCH-PROMPT-2026-12-04.md. Read GitHub with GET only.

READ FIRST (and cite file:line for every claim you make):
1. AGENTS.md (all of it), then the files the Codex host loaded on its own. 2. docs/archive/notes/CODEX-ORCH-PROMPT-2026-12-04.md
§2-§5. 3. .claude/skills/steward/references/vendors.md (sections "Codex thread" and "Every non-Claude host").
4. .claude/skills/dispatcher/references/other-hosts.md (the Codex column and "Orchestrator bus (#8679)").
5. .codex/config.toml, .codex/hooks.json. 6. Issue #8679: the body and every comment (REST GET only).

HARD LIMITS: no labels, no claim comments, no `land`, no ready flip, no merge, no Actions-run act, no browser, and no
comment anywhere except the ONE bus comment below. Never start any comment with "decision:". Never print a token or
secret. If a step needs something you lack (network, gh, a token), write UNKNOWN plus the exact error and carry on.

ANSWER EACH QUESTION. Give evidence for every answer: file:line, a command and its output (trimmed), a run id or a URL.
Mark each answer OBSERVED (you saw it in this task), DOCUMENTED (a repo file or an OpenAI page, cite it) or UNKNOWN.
A. Launch: confirm this is a cloud task, and which surface started it (chatgpt.com, IDE delegation, `codex cloud exec`,
   @codex, Linear, automation). Give your task id, environment name and id, base branch and the full HEAD sha.
B. Environment: does a setup or maintenance script exist and what did it run? Is agent internet on, and with which
   domains and HTTP methods? Does it allow api.github.com and github.com? Run `curl -sI https://api.github.com` and `git ls-remote origin -h refs/heads/claude/f1-game-project-26h3ng`.
   Report `gh --version`, `gh api user --jq .login` (identity only), `git config core.hooksPath`, and node and npm versions.
C. Instructions: list every instruction file you loaded, in order, with its byte size (`wc -c`). Give the combined total
   against `project_doc_max_bytes` (default 32 KiB) and say whether anything was cut. Did you load any `.claude/rules/`
   file on your own, or only because AGENTS.md:5 told you to?
D. Skills: how many skills does your index list from `.agents/skills`, and was the list truncated? Are `steward`,
   `dispatcher` and `check-changes` visible? Which steps in steward name tools you do not have
   (subscribe_pr_activity, send_message, Monitor, create_session) and what you do instead.
E. MCP: which MCP servers and tools actually started in this task (names only)? Did apex-lsp start? If none, say so and why.
F. Hooks: did the host load .codex/hooks.json, and did any PreToolUse hook fire in this task? Show the evidence (a hook
   message, the host's hook list or trust state). Do not trigger a refusal on purpose. If you cannot tell, UNKNOWN.
G. GitHub writes: name the route you would use for a comment, a label and a PR (the connector app
   chatgpt-codex-connector, gh with which identity, or none). Say whether GitHub would record the act with app
   attribution, and why that matters for tools/ci/lib/provenance.mjs:38-48.
H. Claim, branch, PR (PAIR lane: claim BEFORE work): walk through how you would claim and take issue #n. Run
   `node tools/ci/open-pr.mjs --issue <any open issue> --lane codex --owner codex:<your id> --title t --body-file <tmp> --dry-run`
   and paste its verdict line. Say what branch name you would get and why (AGENTS.md:89 says cursor/<topic>-<hash>,
   and real Codex PRs use codex/<slug>). Say whether your PR opens as a draft, whether `lane:codex` is added by you
   or automatically, and how you write the Hand-off `owner: codex:<id> until <ISO UTC>` and keep it renewed.
I. Watch and land: how do you learn your PR's CI result (`node tools/ci/ci-watch.mjs --sha <full> --once`)?
   When would you add `land` under the AGENTS.md worker grant? How would you keep a lease live on a PAIR-lane PR,
   and what happens when it lapses while no task of yours is running?
J. Bus #8679 (PAIR lane: listen): can you keep a listener (an Automation, schedule or trigger) that reads #8679 and
   ACKs, or do you only read on launch? Name the mechanism and the cadence you could promise, or UNKNOWN. How would
   you post ACK, HANDOFF and DONE, and what is your stable FROM id?
K. History: explain from your side why none of these Codex PRs carries a claim comment, and why their leases lapsed:
   #8597 #8573 #8566 #8533 #8531 #8527 #8400 #8351 #6307 #6226 #6225 #6224. For #8531, which route added
   `config-ok` at 2026-12-04T03:26:20Z (GitHub recorded no app)? If you cannot know, say UNKNOWN.
L. Conflicts: for each item in §5 of the note, say AGREE, DISAGREE (with evidence) or UNKNOWN, and add any conflict
   it missed.

OUTPUT:
1. If you can push: write docs/notes/CODEX-SELF-REPORT-<YYYY-MM-DD>.md on a branch codex/self-report-<date>, with the
   answers A-L as a table (question | answer | OBSERVED/DOCUMENTED/UNKNOWN | evidence), a "Differs from the rules"
   list and the open questions. Then open ONE draft PR into claude/f1-game-project-26h3ng that says
   "CHANGELOG: no player-facing change", with a Hand-off fence of `head:`, `owner: codex:<id> until <ISO UTC, ≤ 4 h>`
   and `next: orchestrator review`. Stop at the green draft and do not add `land`.
2. Post exactly ONE comment on issue #8679, the bus block first:
   ```bus
   FROM: codex:<task or thread id>
   TO:   all
   KIND: REPORT
   RE:   #8679
   ```
   Then up to five lines: the PR link (or "no push access"), the three biggest gaps between you and a PAIR lane
   (claim, lease, listener), your listener and cadence (or "reads on launch only"), and how a Claude or Grok
   orchestrator should HANDOFF work to you. The orchestrator ACKs a REPORT.
   If you have no push access, add the A-L table under a <details> block in the same comment.
   If you cannot write to GitHub at all, end your reply with that comment text so Bryce can post it.
3. Finish your chat reply with the same five lines.
````

## 7. Questions and answers

Bryce answered through the orchestrator's AskUserQuestion at 2026-12-04 21:26Z (1:26 PM PT). The orchestrator relayed
the answers at 21:27Z and made the calls marked "orchestrator" under Bryce's grant "You choose decisions and needs for me".

| Q | Question | Answer |
|---|---|---|
| Q1 | Launch surface: cloud task, IDE delegation or local? | **Bryce: "Codex cloud task".** §6 is cloud-first: the environment's agent internet must allow `api.github.com` and `github.com` (C9), and reads use GET |
| Q2 | Which Codex environment, and does it have a setup script? Our repo ships none (§2), so `.githooks/` is unarmed and `npm ci` has not run | **Open.** Bryce names the environment when he runs the prompt |
| Q3 | `KIND: REPORT` is not in the #8679 KIND table. Add it, or use HELLO? | **Orchestrator: add it** as "a host's self-report; reply: ACK" (proposal 3). The prompt keeps REPORT |
| Q4 | Did Bryce click `config-ok` on #8531 at 2026-12-04T03:26:20Z (GitHub recorded no app)? | **Bryce: "Not sure".** It stays open, so **the forged-tap risk is unresolved**: if it was not his click, a Codex non-app write produced what reads as his tap, and `bash-guard.sh` does not run in Codex cloud. Proposal 4 (provenance) moved up |
| Q5 / Q6 | Is Codex a lane, and can it orchestrate? | **Bryce: "Yes, PAIR lane".** Codex is a PAIR lane beside Claude, like Grok: it claims before work, holds leases on its PRs and listens on bus #8679. The prompt now asks how Codex WOULD do each one. Its listener (answer J, through Automations, G6) is still **UNCONFIRMED**. Proposals 1–3 moved up |
| Q7 | This note's PR: land now, or wait? And should Codex land its own self-report? | **Bryce: "Land now"**; later answers go in a follow-up. **Orchestrator:** Codex stops its self-report at a green draft with `next: orchestrator review`, and adds no `land` |

## 8. Ranked repo proposals (not applied)

Order after Bryce's answers (§7): the PAIR-lane items (1–3) and provenance (4) lead.

1. **Lease answer (PAIR lane):** a Codex lease on a PAIR lane is steered like a Grok one. Pick one of "6 h", "never" or
   "on Bryce's word" and make `.github/labels.json:16,21`, vendors.md:57-59 and pr-board agree (Q5).
2. **Claim for Codex (PAIR lane):** Codex claims before work. Have it run the `open-pr.mjs --dry-run` claim
   (vendors.md:87-91), and write down what a Bryce-launched Codex task with no issue claims (Q5).
3. **Bus table:** add a Codex PAIR row with a listener from Codex's own answer J. Add `KIND: REPORT` ("a host's
   self-report; reply: ACK"; Q3). Add one line for readers: "a bare fence with FROM/TO/KIND lines counts" (B1).
4. **Provenance (forged-tap risk unresolved, Q4):** decide what a `chatgpt-codex-connector` label means to merge-gate
   (today: nothing) and record it in D-NNN. Find out which route made #8531's no-app `config-ok`. Make
   `write-guard.mjs` stamp the real host's footer.
5. **Branch rule:** in `AGENTS.md:89` and `other-hosts.md:96`, change the Codex branch to `codex/<slug>`, which matches
   all 12 PRs. It costs one clause; AGENTS.md is at its 9,400 B budget, so trim elsewhere.
6. **`docs/AGENT-SURFACE.md:426`:** replace "not an active lane" with the PAIR lane (Q5).
7. **Codex environment setup script** (in Codex settings, not the repo): `npm ci` and `git config core.hooksPath
   .githooks`, so `test:guards` runs on commit (conflict 7). Bryce's settings (Q2).
8. **`.codex/hooks.json`:** add a PreToolUse matcher for the browser MCP servers that runs `mcp-browser-guard.sh`
   (conflict 8). This is a PROTECTED path, so it needs Bryce's tap.
9. **`edit-guard.sh`:** let `apply_patch` through on hand-owned regions, or route the work to Claude, and say so in
   vendors.md (conflict 11). PROTECTED.
10. **`## Code Review Rules`:** if `@codex review` is used, add a short section to a nested AGENTS.md, or link one
    (G4). The root has no byte room.

## Method

- **Sources:**
  - Two web-research subagents (WebFetch; WebFetch returns a model summary, so the two claims the prompt rests on, G1
    and G4, were re-read here from raw page text with `curl`).
  - One read-only repo-review subagent (cites spot-checked here: `AGENTS.md:89`, `.github/labels.json:16,21`,
    `edit-guard.sh:32-37`, `provenance.mjs:38-48`, `AGENT-SURFACE.md:426`).
  - One GitHub-history subagent (REST GETs only; #8597, #8531 and #6224 timelines re-read here).
- **Bus:** all 10 #8679 comments read with `gh api` at 21:13Z and again at 21:16Z.
- **Writes:** nothing was written to GitHub except this note's draft PR.
