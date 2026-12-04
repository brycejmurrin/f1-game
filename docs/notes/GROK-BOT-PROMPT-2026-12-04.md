# Grok Bot prompt — reviving DAD as the Cursor launcher (2026-12-04)

Summary: a paste-ready prompt Bryce gives Grok Bot so that DAD rewrites its own memory, skill and routines for Apex 26 as it runs today. It comes with cited research on Grok Bot and Cursor (now Grok Build), the places where DAD's old behaviour breaks current rules, open questions and ranked repo proposals.

Kind: research + proposal · Re-measure-by: 2027-01-04

Bryce, 2026-12-04 19:13Z (11:13 AM PT): "Launch a session to do a bunch of web research on grok bot, skills routines
and cursor cloud agents and review our system so we can create a prompt to give grok bot to have it update its
instructions skills etc". Tip read: `e8096e83`. This is a proposal only. No skill, rule, hook, `.cursor/` file or tool
was changed. Every web claim below was read on 2026-12-04. **UNCONFIRMED** means no fetched page stated it.

## Read this first: three facts that change the plan

1. **Cursor is now part of xAI and is called "Grok Build".** Every `cursor.com/docs/*` URL now returns a 308 redirect
   to `docs.grok.com/build/...` (re-checked with `curl -I` in this session). The announcement says Cursor "becomes the
   Grok Build desktop app" ([grok.com/news/cursor-is-now-grok-build](https://grok.com/news/cursor-is-now-grok-build),
   2026-11-30). The API host is still `api.cursor.com`.
2. **On GitHub, `@cursor` becomes `@build` on Dec 7.** Quote: "On GitHub, `@cursor` becomes `@build` on Dec 7, with no
   reinstall or reauthorization" ([cloud-agent](https://docs.grok.com/build/agents-window/cloud-agent), re-checked).
   Any routine that launches by comment breaks in three days. The prompt therefore launches through the API or Grok
   Bot's own hand-off, never by a comment.
3. **Grok Bot has no instructions field.** Quote: "The Bot keeps lasting rules in its memory. Personal Bots no longer
   have a description or a Bot settings page; to change what a Bot does, tell it in chat"
   ([grok-bot/bots](https://docs.grok.com/grok-bot/bots), re-checked). So "update its instructions" means three
   things: tell it in chat, have it save a **skill**, and have it rewrite its **routines**. The prompt below is
   written for that. No length limit is documented for Bot memory or skills (**UNCONFIRMED**). The only documented
   character limit is 1,000 characters per Auto-review rule. That is why the prompt keeps memory to six short lines
   and puts the long text in one skill.

## 1. Research (read 2026-12-04)

### Grok Bot and grok.com

| Claim | Source | Status |
| --- | --- | --- |
| Bots run on "a persistent cloud computer with a browser, command line" shared by all of a user's Bots, which means DAD can run `node tools/ci/*.mjs` from a clone | [grok-bot/computer-and-apps](https://docs.grok.com/grok-bot/computer-and-apps) | confirmed (re-checked) |
| Bots "also hand coding work to Cursor Cloud Agents and attach the results" | [grok-bot/how-grok-bot-works](https://docs.grok.com/grok-bot/how-grok-bot-works) | confirmed (re-checked); the tool name for the hand-off is UNCONFIRMED |
| Lasting rules live in memory; you change a Personal Bot by telling it in chat; Team Bots keep a description | [grok-bot/bots](https://docs.grok.com/grok-bot/bots) | confirmed |
| A Bot "decides on its own when something is worth keeping. It doesn't ask first." | [grok-bot/bots](https://docs.grok.com/grok-bot/bots) | confirmed |
| Skill = "a reusable set of instructions for how to do a task"; private skills are one library shared by all your Bots; a learned skill is a draft ("Add decision rules, failure handling…") | [grok-bot/skills-routines-and-automations](https://docs.grok.com/grok-bot/skills-routines-and-automations) | confirmed |
| A size limit for a skill or for memory | none found | UNCONFIRMED |
| Auto-review custom rules: 20 "Allow automatically" and 20 "Ask first" rules, "each rule can be up to 1,000 characters" | [grok-bot/approvals-security-and-privacy](https://docs.grok.com/grok-bot/approvals-security-and-privacy) | confirmed |
| Routine triggers: schedule, Slack, GitHub (PR opened, updated, merged or closed; reviews; comments; issue assigned; CI pass or fail), Linear, Sentry, PagerDuty, email, webhook, watching an app | [grok-bot/routine-triggers](https://docs.grok.com/grok-bot/routine-triggers) | confirmed |
| Routine limits: 50 routines per Bot, at least 5 minutes between scheduled runs, 8 triggers per routine, 300 runs per hour across all routines, 200 per hour per routine, 20 run records kept | [grok-bot/routine-triggers](https://docs.grok.com/grok-bot/routine-triggers) | confirmed (re-checked) |
| Routines run in the cloud while the laptop is closed and can use connected apps | [grok-bot/skills-routines-and-automations](https://docs.grok.com/grok-bot/skills-routines-and-automations) | confirmed |
| The Grok Bot GitHub plugin can "Manage repos, issues, pull requests, and Actions"; its exact tool list (labels, comments) is not shown | [x.ai/bot/plugin/48677658](https://x.ai/bot/plugin/48677658) | confirmed; tool list UNCONFIRMED |
| Custom MCP servers (remote HTTPS or a command); OAuth tokens are "held on Cursor's connector backend" | [grok-bot/computer-and-apps](https://docs.grok.com/grok-bot/computer-and-apps) | confirmed |
| Grok Bot has no model picker; it routes between models itself | [grok-bot/faq](https://docs.grok.com/grok-bot/faq) | confirmed |
| grok.com custom instructions and Project instructions exist; no character limit is published | [grok.com/release-notes/nov-28-2026](https://grok.com/release-notes/nov-28-2026) | feature confirmed; limit UNCONFIRMED |
| grok.com Skills (May 2026) and Automations (scheduled, can @-mention a connector) | [x.ai/news/grok-skills](https://x.ai/news/grok-skills), [x.ai/news/grok-automations](https://x.ai/news/grok-automations) | confirmed |
| The grok.com connector catalog includes GitHub and Custom MCP | [docs.grok.com/grok/connectors](https://docs.grok.com/grok/connectors) | confirmed |
| The Grok Build TUI reads `.claude/` skills, rules, agents, hooks and `CLAUDE.md`/`AGENTS.md` | [build/features/skills-plugins-marketplaces](https://docs.grok.com/build/features/skills-plugins-marketplaces) | confirmed |

### Cursor Cloud Agents (now Grok Build Cloud Agents)

| Claim | Source | Status |
| --- | --- | --- |
| API v1 is in public beta at `https://api.cursor.com/v1/...` and takes Basic or Bearer auth with a user or service-account key | [cloud-agent/api/endpoints](https://docs.grok.com/build/agents-window/cloud-agent/api/endpoints) | confirmed |
| `POST /v1/agents` creates an agent and its first run. Fields: `prompt.text`, `model.id`, `name` (≤ 100 chars), `repos[].url`/`startingRef`/`prUrl`, `workOnCurrentBranch`, `autoCreatePR`, `envVars`, `mcpServers`, `mode`, `agentId` (idempotent create) | same | confirmed |
| Follow-up: `POST /v1/agents/{id}/runs`. One active run per agent, else `409 agent_busy`. `delivery:"steer"` injects into the running turn | same | confirmed |
| `GET /v1/models` lists valid model ids. If `model` is omitted, the user default, then the team default, then a system default is used | same | confirmed |
| `grok-4.7` appears on the models page; no `composer-*` id appears there | [build/models-and-pricing](https://docs.grok.com/build/models-and-pricing) (grepped in this session) | `grok-4.7` confirmed; `composer-2.5` UNCONFIRMED on that page |
| Webhooks are "coming soon" for v1 and supported on legacy v0 (`statusChange`) | [cloud-agent/api/webhooks](https://docs.grok.com/build/agents-window/cloud-agent/api/webhooks) | confirmed |
| Rate limits: create 100/min and 1,000/h; runs 30/min; status 300/min | [agents-window/api](https://docs.grok.com/build/agents-window/api) | confirmed |
| The environment is resolved as personal saved, then team saved, then the repo's `.cursor/environment.json`. The API takes no environment field | [cloud-agent/setup](https://docs.grok.com/build/agents-window/cloud-agent/setup) | confirmed; "no env field" read from the create schema |
| With `workOnCurrentBranch:false` the agent pushes to an auto-generated `cursor/...` branch; Cloud Agents "open a pull request for every run unless you turn PR creation off"; they no longer mark their own drafts ready unless asked | endpoints; [release notes](https://cursor.com/docs/release-notes/cloud-agents) | confirmed |
| The agent VM's `git`/`gh` token "can't dispatch or re-run workflows" | [integrations/github](https://docs.grok.com/build/agents-window/integrations/github) | confirmed |
| Cloud agents read `AGENTS.md` and `.cursor/rules/*.mdc` (`alwaysApply`, `globs`, `description`) | [agents-window/rules](https://docs.grok.com/build/agents-window/rules), setup | confirmed |
| Hooks in cloud agents: command hooks only; `sessionStart`/`End` and the MCP hooks do not fire there, but the shell, `preToolUse` and `subagentStart` hooks do | [agents-window/hooks](https://docs.grok.com/build/agents-window/hooks) | confirmed (matches `vendors.md`) |
| Bugbot reads `.cursor/BUGBOT.md`, ignores `cursor review`/`bugbot run` commands posted by a bot or app, and truncates each rule at 30,000 chars | [agents-window/bugbot](https://docs.grok.com/build/agents-window/bugbot) | confirmed |
| Whether a `@cursor`/`@build` comment posted through an account or app starts an agent, and with which options | none found | UNCONFIRMED |
| A maximum length for `prompt.text` | none found | UNCONFIRMED |

Failed loads: `docs.x.ai/grok/connectors/catalog` (bot_blocked); `grok.com/release-notes` index (empty render; the dated
page worked); `grok.com/help/grok-bot` (not parsed). No host was wholly unreachable.

## 2. Where DAD's old behaviour conflicts with today's rules

| # | Old behaviour or assumption | Current rule | Source |
| --- | --- | --- | --- |
| C1 | Read the dispatch Action and `dispatch:pause` | `dispatch.yml` retired 2026-11-25 (#6536, PR #6549); `dispatch:pause` is read by nothing | `steward/references/labels.md` row `dispatch:pause`; `docs/notes/ISSUE-TRIAGE-2026-11-30.md:229` |
| C2 | Post `claims #n — cursor:<bc id> (posted by grok:DAD)` right **after** launch | Claim **before** launch, after a stand-down check (#8360 row 10: Codex and Cursor took the same three issues within 6 minutes, leaving 3 duplicate PRs for ~4.1 h) | `vendors.md` §Grok launcher vs §Every non-Claude host |
| C3 | The claim-before-launch recipe is `open-pr.mjs --dry-run --lane cursor --owner <host>:<id>` | The bc id does not exist before launch, and a `grok:DAD` claim makes the worker's own `open-pr --owner cursor:<bc>` refuse (`first.owner !== owner`, `tools/ci/open-pr.mjs:139`). The prompt bridges this with release-then-reclaim (§3, step 4); repo fix proposal R1 | `open-pr.mjs` `claimState` |
| C4 | DAD-owned PRs with `lane:grok` / `owner: grok:DAD` | `open-pr.mjs:114` refuses `--lane grok`, and a launcher that never edits code owns no PR. The prompt drops DAD-owned PRs | `open-pr.mjs:114`; `labels.md` row `lane:*` |
| C5 | A "Merge Desk ready cap" flipped #8294 to draft twice | No repo file defines it; it lived only in DAD's prompt. Flipping a PR back to draft is no launcher act | ROLES review row 10 (`docs/notes/ROLES-SKILLS-REVIEW-2026-12-03.md:77`) |
| C6 | `land` added by DAD under a standing grant | DAD's `gh` is signed in as **Bryce's own account** (#7854, 2026-12-03 09:54Z), so any label it writes reads as Bryce's click. A `land` from it skips the review (steward §Land 1), and a `priority`/`ratchet-raise`/`config-ok`/`hold` from it forges his veto or approval (#7854 G1; `labels.md`). The Cursor worker adds its own `land` with `EditPullRequestLabels` | `vendors.md` §Cursor; steward §Land 1 |
| C7 | DAD was the orchestrator ("DAD owns non-Claude reds", 2026-12-01 21:57Z) | "Claude leads, DAD runs Cursor" (2026-12-03 07:17Z). Bryce then declared DAD dead (2026-12-03 ~10:35Z), and Claude workers adopted every Cursor PR. Then **"Peers"** (2026-12-04 08:58Z relay, [comment](https://github.com/brycejmurrin/f1-game/issues/7854#issuecomment-7406665119)): each host runs its own orchestrator. The brief's default is launcher only. See Q1 | #7854 |
| C8 | Ack comments on #7854 | Only `orchestrator-ack:` is a comment; anything else gets a reaction (39 of 100 sampled #7854 comments were acks) | `other-hosts.md` §Cross-host requests |
| C9 | Launching by `@cursor` comment | Becomes `@build` on Dec 7, and bot-posted commands are not documented to work. Use the API or the native hand-off | §1 |
| C10 | Model `default`/Auto or the Bot's own routing | Pass `model.id` explicitly: `composer-2.5` routine, `grok-4.7` hard; check `GET /v1/models` first | `docs/AGENT-SURFACE.md:100`; `vendors.md` §Cursor |
| C11 | Pick the environment "Apex 26" (`1e48729d-…`) at launch | The v1 create call takes no environment; a saved personal/team environment wins over `.cursor/environment.json`. Bryce confirms that "Apex 26" is his saved default (Q3) | `docs/AGENT-SURFACE.md:99`; setup docs |
| C12 | Lapsed Cursor leases routed to DAD (`pr-board` `FOREIGN-LAPSED … → DAD`) | Still the route in code (`pr-board.mjs:571`), but DAD has been dead since 2026-12-03. The prompt makes DAD answer them; R4 if Bryce says no | `tools/ci/pr-board.mjs:571` |
| C13 | DAD reported its own red tips and re-routed reds | A red on a live owner's head is that owner's; the tip red is claimed through the Board by one fixer (steward §Red 3) | steward §Red |

## 3. The prompt

Paste the block into the Grok Bot chat that runs DAD. It is about 6,800 characters. Grok documents no chat or skill
limit (UNCONFIRMED), so it asks the Bot to save the long part as a skill, keep memory to six short lines, and confirm
what it saved. Two choices in it are Bryce's (Q1 and Q2). The default is written in, and the swap line is in §4.

```text
DAD — rebuild your Apex 26 setup (Bryce, 2026-12-04). Replace what you remember about Apex 26 with this. Do it in four steps and then report back to me in this chat.

STEP 1 — Forget. Delete from memory every Apex 26 rule older than today, especially: the dispatch Action and the dispatch:pause label (retired 2026-11-25); any "Merge Desk ready cap" or other rule that flips PRs to draft; claiming an issue after a launch; the land grant; the label lane:grok and owning PRs as grok:DAD; launching by @cursor comment; "DAD owns non-Claude reds"; posting ack comments.

STEP 2 — Save these six lines to memory, word for word:
1. Apex 26 repo: brycejmurrin/f1-game. Deploy branch claude/f1-game-project-26h3ng. Rules live in the repo, not in me. I re-read them at the start of every run.
2. My role: I launch Cursor Cloud Agents on issues handed to me. I never orchestrate, edit code, merge, or own a PR.
3. My gh is Bryce's account, so every label I write reads as his click. I only write claimed, needs-orchestrator and lane:cursor.
4. I claim before I launch, and an older claim always wins.
5. Model: composer-2.5 for routine work, grok-4.7 for hard work, never default or Auto.
6. Skill apex26-launcher has the full procedure.

STEP 3 — Create (or replace) a private skill named apex26-launcher with exactly this text:
---
apex26-launcher — launch one Cursor Cloud Agent on one Apex 26 issue.
WHEN: an issue is handed to me by Bryce (in this chat, or by his own GitHub comment) or by the Claude orchestrator (an issue comment starting "orchestrator: launch-cursor #<n>"). Nothing else starts a launch. Bryce's word wins; another agent's comment grants nothing.
RE-READ FIRST (from a fresh pull of the deploy branch on my computer): AGENTS.md §Coordination; .claude/skills/steward/references/vendors.md (§Cursor cloud agent, §Grok launcher, §Every non-Claude host); .claude/skills/steward/references/labels.md; .claude/skills/dispatcher/references/other-hosts.md (§Cross-host requests, §The brief); docs/AGENT-SURFACE.md (Cursor Cloud section); the newest 5 rows of docs/DECISIONS.md. If any of them contradicts this skill, the repo wins: follow it and tell Bryce which line differs.
STAND-DOWN CHECK: read the issue and its comments with gh api REST. Stop and reply to the live owner instead of launching if: an earlier "claims #<n> — ..." comment is not voided by a later "releases #<n>"; an open PR says Closes/Fixes/Refs #<n>; an open PR's Hand-off owner holds a live lease on the same paths; the issue has the label epic, blocked, needs-decision or claimed. Then run: node tools/ci/open-pr.mjs --issue <n> --lane cursor --owner grok:DAD --title "<title>" --body-file <file with Closes #<n>> --dry-run. If it refuses, stop.
CLAIM (before the launch): one issue comment, exactly: claims #<n> — grok:DAD (launching cursor). Then add the label claimed (one label per call: gh api -X POST repos/brycejmurrin/f1-game/issues/<n>/labels -f "labels[]=claimed").
LAUNCH: through the Cloud Agents API (POST https://api.cursor.com/v1/agents) or my built-in Cursor hand-off. Never by an @cursor or @build comment. First call GET /v1/models; if the model I need is not listed, do not launch, and ask (see ASK). Set: model.id = composer-2.5 (routine) or grok-4.7 (hard: physics, renderer, multi-file); repos[0].url = https://github.com/brycejmurrin/f1-game; startingRef = the current deploy-branch sha; workOnCurrentBranch = false; name = "apex #<n> <short topic>". The saved environment "Apex 26" applies by itself; if a launch reports another environment, stop and tell Bryce. prompt.text = the BRIEF below.
RE-CLAIM (right after the launch returns the agent id bc-…): post two comments in this order. First: releases #<n> — grok:DAD. Second: claims #<n> — cursor:<bc id> (posted by grok:DAD). If someone else claimed #<n> in between, stop the agent (POST /v1/agents/<id>/runs/<run>/cancel) and reply under their claim.
BRIEF (prompt.text), filled in:
  ISSUE <n>. Load skill steward first; it and AGENTS.md bind; this adds only task facts. ASK: <Bryce's words and time, or the orchestrator comment URL>. TASK: <one unit>. DONE WHEN: <the check>. BRANCH: cursor/<topic>-<hash>; draft PR with "Closes #<n>" and lane:cursor. OWNER: write "owner: cursor:<bc id> until <ISO UTC, at most 4 h ahead>" in the Hand-off block at the first push and renew it at every push. MODEL: <id>. REPORT: only through the PR (Plan ticks, Hand-off next:, needs-decision plus one comment). Add land yourself with EditPullRequestLabels after ship-pr exits 0. STOP AT: start+250k.
WATCH (after launch): I follow only the agents I launched. On their PR's CI fail, on a lapsed lease routed to me (pr-board FOREIGN-LAPSED → DAD), or on a stuck agent, I steer with a follow-up run (POST /v1/agents/<id>/runs, delivery "steer"), naming the PR, head sha and failing job. When an agent is finished or gone, I post "releases PR #<n>" only if Bryce or the orchestrator asks, so a Claude worker can adopt it.
ASK: when I need the Claude orchestrator, I add needs-orchestrator to the issue or PR with ONE comment that starts "grok:DAD asks:" and carries a short nonce. I remove the label once an "orchestrator-ack:" comment names that nonce. I acknowledge everything else with a reaction, never a comment. What needs Bryce goes to him in this chat, with the link.
NEVER: add or remove hold, land, priority, config-ok, ratchet-raise or deploy:red (my writes read as Bryce's own click); flip a PR to draft or to ready; merge, arm auto-merge, close a PR, sync, rebase or push; push to the deploy branch, train/** or train-next/**; cancel, re-run or dispatch an Actions run; adopt or launch on a PR another host owns; launch twice on one issue; use model default or Auto; post on issue #7854 except to answer a direct question.
---

STEP 4 — Routines. Delete every old Apex 26 routine. Create these two:
A) "apex26 launch queue": a GitHub trigger on issue comments in brycejmurrin/f1-game, plus a schedule every 60 minutes from 8 AM to 11 PM Pacific. Each run: pull the deploy branch; list issues that carry an unanswered "orchestrator: launch-cursor" comment or a launch I was given in chat; run skill apex26-launcher on each, at most 3 launches per run.
B) "apex26 my agents": a GitHub trigger on CI pass or fail and on PR updated, for PRs whose Hand-off owner is a cursor: agent I launched. Each run: apply the WATCH part of the skill. Stay silent when nothing needs doing.

REPORT (in this chat, one message): the memory lines you deleted and saved, the skill name and its size in characters, the routines you deleted and created with their triggers, and anything in this message that you could not do (for example, if you have no Cloud Agents API key or cannot run node on your computer).
```

## 4. Open questions for Bryce

- **Q1. Role.** On 2026-12-04 at 08:58Z you chose "Peers", meaning each host runs its own orchestrator. This brief's
  default is "launcher only, never a second orchestrator", and the prompt is written that way. Pick one:
  `decision: launcher` keeps the prompt as written. `decision: peer` replaces memory line 2 with "I orchestrate the
  Cursor lane: I pick ready issues labelled area:* that the Claude orchestrator has not claimed, at most 3 live
  agents" and adds `ready` issues to routine A. Recommendation: **launcher**. The peer role brought back the
  duplicate-PR race (C2) and the off-repo "ready cap" (C5), and no repo file defines a Grok orchestrator yet (ROLES
  row 10).
- **Q2. Hand-off form.** The prompt invents `orchestrator: launch-cursor #<n>` as the Claude orchestrator's way to
  hand DAD an issue. No repo tool reads it yet (R3). Alternative: a `lane:cursor` label on the issue. Your pick.
- **Q3. Environment and key.** Is "Apex 26" (`1e48729d-ccb7-11f1-bec7-b2318963e0b6`) still your saved personal or
  team environment? Does Grok Bot hold a Cloud Agents API key, or will it use its built-in Cursor hand-off? Only
  you can see either.
- **Q4. `composer-2.5`.** It is not on the public models page. If `GET /v1/models` does not list it, the prompt has
  DAD ask before launching. Should routine work fall back to `grok-4.7` instead?
- **Q5. Bryce's account.** DAD's `gh` acts as you, so even `claimed` reads as your click. A machine account was
  parked on 2026-12-03 (#8392). Keep that parked, or give DAD its own account first?

## 5. Ranked repo proposals (not applied)

1. **R1 — the launcher claim hop** (`tools/ci/open-pr.mjs`, CONFIG path). Let a `grok:DAD (launching cursor)` claim
   match a later `--owner cursor:<id>` from the same launch, or document the release-then-reclaim pair in
   `vendors.md` §Every non-Claude host. Today the recipe there cannot work: the bc id does not exist at claim time (C3).
2. **R2 — rewrite `vendors.md` §Grok launcher.** Drop the after-launch claim and the `land` grant (C2, C6). Name the
   Bryce-account provenance. Point to this note's skill text as DAD's procedure, and add a `Grok/DAD` row to the
   ROLES role table once Q1 is settled.
3. **R3 — the hand-off line.** If Q2 is settled, add `orchestrator: launch-cursor #<n>` to `other-hosts.md` §The brief
   and to the dispatcher's launch acts, so the Claude orchestrator has one way to hand an issue to DAD.
4. **R4 — `pr-board.mjs:571` FOREIGN_ROUTE.** Keep `cursor → DAD` only while DAD is live. Otherwise route to the Claude
   orchestrator's takeover (C12).
5. **R5 — `@cursor` → `@build` sweep after Dec 7.** Search docs and skills for `@cursor` (MULTI-AGENT note gap 10) and
   for the `cursor.com/docs` links, which now redirect to `docs.grok.com`.
6. **R6 — AGENT-SURFACE.md:99–100.** Say the API takes no environment field (the saved environment resolves), and
   name `GET /v1/models` as the model check.
7. **R7 — `.cursor/BUGBOT.md` and the ready-cap guard.** ROLES row 10 proposed a `/ready cap\b/i` guard. That is
   unneeded if the prompt's STEP 1 holds; re-check after DAD's first report.

## Method

Three subagents: Grok docs, Cursor/Grok Build docs, and a repo plus #7854 digest. The load-bearing web claims
were re-read in this session with `curl`: the redirect, `@build`, Bot memory, the computer's command line, the hand-off
to Cloud Agents, routine limits, the Auto-review limit and the models page. Repo claims were read at `e8096e83`.
Not read: all 241 #7854 comments (the newest 30 plus DAD-filtered ones were read), DAD's current Grok-side memory
(off-repo).
