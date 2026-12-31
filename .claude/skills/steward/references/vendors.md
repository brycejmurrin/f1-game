# Per vendor, `LAND_TOKEN` and the ruleset

## Contents

- Claude cloud session (`lane:claude`, the default)
- Cursor cloud agent (`lane:cursor`, self-contained issues only)
- Codex thread (`lane:codex`, Bryce's own tool, pull-only)
- Grok launcher (DAD)
- Antigravity session (`lane:antigravity`)
- Antigravity cloud (Remote Agents)
- Every non-Claude host
- Hook refusals
- `LAND_TOKEN` and the ruleset
- Floor waits and ship-pr off Claude

## Claude cloud session (`lane:claude`, the default)

The whole of SKILL.md. `subscribe_pr_activity` on the PR while CI runs on your head, plus the one timer AGENTS.md
rule 13 allows (a ≤ 50 min `send_later` backstop per push) and no other. A fired session's only input is its one-line address (`ISSUE n` / `CONTINUE PR n` /
`DEPLOY-RED` / `TASK <slug>`); it reads the rest from GitHub. It reports and asks (§Lane 6) with one `send_message`
to the orchestrator and never calls `AskUserQuestion` or `PushNotification`: only the orchestrator asks Bryce
(D-076). The watch tools: [`host-watch.md`](host-watch.md) §Claude cloud.

## Cursor cloud agent (`lane:cursor`, self-contained issues only)

`hosts.cursor.enabled` is false today, so Bryce or the Grok launcher starts it.

**Model (every launch, DAD included):** pass it explicitly: routine = `composer-2.5`, hard = `grok-4.7` (in the Cursor models list; #7854 Grok/DAD); never `default` or Auto (`docs/AGENT-SURFACE.md` §Bootstrap). Fetch the deploy tip before pinning the source.

### Cheat sheet (read once)

- **Cwd:** the shell starts in `/agent`; `cd /agent/repos/f1-game` before repo commands.
- **Timing:** `/usr/bin/time` is absent; bracket work with `date +%s%3N` deltas.
- **Draft state (read):** `gh api repos/brycejmurrin/f1-game/pulls/<n> --jq .draft` — `gh pr view` / `gh pr ready` are guard-blocked (`bash-guard.sh`).
- **Draft → ready (write):** `ManagePullRequest` `update_pr` with `draft:false` once `node tools/ci/ship-pr.mjs --pr <n>` exits 0 (full route: **Drafter** below). `POST …/pulls/<n>/ccr/ready_for_review` returns 404 for this token; REST `PATCH …/pulls/<n> -F draft=false` does not flip ready — only a body `-F body=@<file>` PATCH is in the guard recipe.
- **PR body:** write the full body to an absolute path; in the **next** shell call `gh api -X PATCH repos/brycejmurrin/f1-game/pulls/<n> -F body=@/abs/path` (`@` inside the `-F` value, never a quoted literal `@/path`). Re-read the body before ticking Plan. One-liners: `node tools/ci/gh-body.mjs --help` once; allow-list in **GitHub identity** below.
- **Plan before `land`:** every `## Plan` line must be `[x]` with evidence, including `now:`, `monitor:`, and `land:` — `ready-gate` refuses open items.
- **CI:** never poll Actions; `cursor-subscriptions-subscribe_github_ci` needs `options: { repo, branch }` (read `~/.cursor/skills-cursor/subscribe` once), then end the turn — §Floor waits and ship-pr off Claude.
- **Floor waits:** `sleep` ≥ 20s and poll loops are hook-blocked; use `wait-for.mjs` in the paragraph below (not `sleep && tail`).
- **Codex mirror skills:** a skill in `tests/unit/f1-dev-tools-codex.test.mjs` `reviewed` digests needs that digest refreshed in the same PR when its `.claude/skills/<name>/SKILL.md` changes.

**Owner format and the orchestrator route:** §Every non-Claude host below.

**PR tools (direct, built-in):** `ManagePullRequest` (actions `create_pr`, `update_pr` incl. the draft→ready
flip, `post_comment`, `resolve_comment`, `get_ci_status`, `set_pr_status`; it cannot set `draft: true`) and `EditPullRequestLabels`, plus `git push` — they work
(used on #6114, #6127, #6130). `cursor-github` is read-only for agents. Labels only through `EditPullRequestLabels`; never
`priority` or `ratchet-raise` by `gh api` (`bash-guard.sh` refuses them from any session but the orchestrator; #7854 G1); `land` only once `ready-gate` exits 0 (AGENTS.md §Coordination worker grant). Call them directly; never search
`GetDynamicTools` (Cursor's MCP discovery) for them. **Issues:** Cursor has no built-in issue-write tool; claim, comment
on, file or label an issue with `gh api` REST, the one-label recipe in [`labels.md`](labels.md) (#8087), under the
allow-list in **GitHub identity** below. The ban above still holds: never `priority` or `ratchet-raise` by `gh api`.
Never a token read or a browser.

**GitHub identity:** Cursor's identity is `GH_TOKEN` (`tools/env/cloud-agent-install.sh:105-110`: with it set, stored
`gh` logins are logged out and it is the only identity). Since Dec 10 2026 (8:29 PM PT) it is Bryce's own token:
exercised that night, a worker's `gh api` issue comment, issue label and PR write (body PATCH, review comment, label
add and delete; agent bc-62039230 on #10418) all succeed and are recorded as actor `brycejmurrin` with
`performed_via_github_app` null, so they read as Bryce's own act. Without `GH_TOKEN` the same review comment returns 403.
Because the write looks owner-made, the worker holds itself to this allow-list:
- Comment only with a body starting `cursor:bc-<id>`, never `decision:`. That prefix is the agent signature
  `provenance.mjs` `AGENT_SIGNATURE_RE` reads, so the write beside it is not counted as Bryce's click (#10799).
- Add only `claimed`, `lane:*`, `needs-owner`, `needs-decision`, and `land` on its own PR once `ready-gate` exits 0
  (the AGENTS.md §Coordination worker grant); one agent comment says why.
- Never `hold`, `config-ok`, `priority`, `ratchet-raise`, `dispatch:*`, `deploy:red` or `ready`.
- Prefer `ManagePullRequest` / `EditPullRequestLabels` (app `cursor`) for PR writes.
`byOwner` in `tools/ci/lib/provenance.mjs` is login === owner AND `performed_via_github_app` null, and a
`GH_TOKEN` write has exactly that shape, so `byOwner` returns TRUE for it: a Cursor label or `decision:` comment is
indistinguishable from Bryce's own click. Only the `cursor:bc-` comment beside it (`scriptedShadow`) and the allow-list guard it:
Bryce accepted the risk 2026-12-11 (#10986). It is not a GitHub App token (`APEX_APP_*` stays `land.yml`'s).

**Drafter** — after opening the draft PR, subscribe once with `subscribe_github_ci` (its branch) and
`subscribe_github_pr` (the PR). Run `node tools/ci/preflip-probe.mjs` at most once per head, with `--skip-units` on a draft.
A CI notification is not a new task. A red on its own head: fix it, at most
2 fix pushes. When draft CI is green: run `node tools/ci/closing-refs.mjs --pr <n>` and
`node tools/ci/ship-pr.mjs --pr <n>` (exit 0), then ManagePullRequest `draft:false`, then
EditPullRequestLabels add `land`. On an already-ready PR use `node tools/ci/ready-gate.mjs --pr <n>` instead.
Many PRs carry `land` at once; the train batches up to `TRAIN_MAX` ([`labels.md`](labels.md)); never push to `train/**` or `train-next/**`, or to a car of
an open `train/` PR. Cap spent: refresh Plan and Hand-off, unsubscribe, stop. Never sleep-poll or shell-loop, and no timer beyond AGENTS.md rule 13's one backstop per push, and never
comment on its own PR (it echoes back as a wake). Fence owner line:
`owner: cursor:<agent id> until <ISO UTC, at most 4 h ahead>`; at `land` it reads `owner: landing cursor:<agent id> until <ISO UTC>`,
and a hand-back reads `owner: released cursor:<agent id>` beside a `releases PR #<n>` comment.

Symbols go through apex-lsp (`lsp` op `outline`, `definition`, `callers`, then `lsp_diagnostics` once after
the edit); grep is for comments, docs, and CSS. Do not spawn task_v2 scouts (including CI-triage). Exception: the
read-only gate cards `pre-push-checker` and `test-triage` under `.cursor/agents` may be called, at most once
per push each, when the card exists on your branch. A Cursor cloud agent spawns any card (`.claude/agents` too) with
`CreateAgent` `subagent_type` matching the card `name`; Claude Code uses Task.
A child does not see your brief: paste the 3–5 tool and path rules it needs, and end its prompt with
`CHILD_TOOLS: lsp=<n> grep=<n> read=<n>` for it to fill in. Before citing or editing a `path:line` a child returned,
confirm it on disk and list it in the Plan as `VERIFIED_PATHS: …`; an unchecked path stays **not covered**. Gate order:
edit, `npm run gen`, `tooling-fast --changed` once, commit, push. One more gate only when GitHub says
CONFLICTING. Cursor's entry is `.cursor/rules/apex-shared.mdc`.

Cursor / Codex (no task-end wake): block on the log in ONE foreground call, never `sleep N && tail`:
`node tools/ci/wait-for.mjs --log-matches artifacts/logs/<floor>.log '^= (tooling-fast|bg)' --timeout 9` (exit 0 =
verdict printed, 124 = still running; run it once more, then report). Then `node tools/ci/tooling-fast.mjs --last`.
That --log-matches regex is only for the floor log (artifacts/logs/<floor>.log), whose verdict lines look like
"= tooling-fast passed" or "= bg …". node tools/ci/verify-change.mjs --fast --json prints a pretty-printed JSON
object whose key is "verdict": (quotes around the name), which matches neither ^= (tooling-fast|bg) nor a bare
verdict:. For a JSON log use --log-matches <log> '"verdict"'; or drop --json and wait for ^verdict:. If you already
Read the log and the verdict is there, do not start a 9-minute wait.

Never pass --force-clean-behind on a sync, including when a steer says "sync". Sync only through
`node tools/ci/sync-pr.mjs <branch>` and only when `needs-sync` says so. If it reads `no` or exits 4, do not sync and
do not add a force flag. A GitHub-dirty / criss-cross case still syncs with no force flag (denials.md row).

Cursor loads `.claude/skills/` and `.claude/agents/` natively. It enforces a card's read-only status only through its
own `readonly:` key, which our cards do not carry, so tell a reviewer subagent in its prompt not to edit. In a cloud
agent the hooks `sessionStart` and the MCP ones do not fire; the shell, `preToolUse` and `subagentStart` hooks do.

**MCP time-to-tools (measured Cursor cloud, deploy tip 5dc4bb0):** repo namespaces read `loading` for ~15–45 s after VM boot; a `GetDynamicTools` pattern search can stay `loading` while per-namespace calls already return tools. Call `cursor` namespace `Await` once (~20 s), then query each namespace (`GetDynamicTools {"namespace":"apex-tools"}`, …). Shell `sleep N` is hook-blocked — use `Await`, not `sleep`. `Await` duration is approximate (a 5 s request slept ~30 s in probe).

**browserstack:** opt-in since #9419, in no default catalog: the launch line is `tools/mcp/browserstack.mcp.json` (wrapper `tools/mcp/browserstack-mcp.sh`).

**Walkthrough artifacts:** this Cloud VM denies writes under `/opt/cursor/artifacts/`; save screenshots and recordings under repo `artifacts/` or `scratch/` (AGENTS.md §Critical conventions).

## Codex thread (`lane:codex`, Bryce's own tool, pull-only)

Fetch `claude/f1-game-project-26h3ng` before starting a Codex lane. If HEAD is behind, rebase unpublished work onto the fetched tip or stop and report the stale checkout. Work on `codex/<slug>` and claim the issue before editing (§Every non-Claude host).

**Codex start** (#12906), before the first edit, read the bus in this order:
1. the Board [#1780](https://github.com/brycejmurrin/f1-game/issues/1780) first: its newest `tip-red:` bulletin, and whether `dispatch:merge-pause` stands ([`labels.md`](labels.md));
2. your issue's newest comment that starts `<!-- apex:brief -->` (the orchestrator posts it with `brief.mjs render --comment`): your brief;
3. `node tools/ci/pr-board.mjs --brief`, then `node tools/ci/ready-sweep.mjs --claims`.

For a Codex development environment, use `bash tools/env/codex-setup.sh` as the Install script. It persists Node 22 (`.nvmrc`) for later `bash -lc` shells (as root also system-wide: `/usr/local/bin/node` and `/etc/profile.d`, the old node kept as `node.pre-apex`) and prints `node -v` in a new login shell; anything but v22 there fails the mesh-hash snapshots on unchanged code.

Write the Hand-off block at the first push, add `lane:codex`, and use
`owner: codex:<session id> until <ISO UTC>`. The board reports lapsed Codex leases as `FOREIGN-LAPSED`. Any authorized session can
use the [scoped takeover procedure](../../dispatcher/references/other-hosts.md). The takeover is one call:
`node tools/ci/gh-body.mjs --adopt --pr <n>` writes the new `owner:` lease and the `adopts PR #<n>` comment, and
refuses a live non-Codex lease (the tool's check); whether to adopt at all is the one liveness test of
[`lease.md`](lease.md) §When to adopt, for a Codex owner too (the notice to it is a courtesy, not a wait). AGENTS.md stays under 32 KiB; where it names a
Claude-only tool (`Monitor`, `run_in_background`, `subscribe_pr_activity`), Codex uses its own equivalent or skips
the step: for CI, see [`host-watch.md`](host-watch.md) §Codex and Cursor (its **Codex CI** line: one
`ci-watch.mjs --once` checkpoint per wake, never `actions/*` through the connector).
- **Floor in one call.** Run the floor as AGENTS.md loop step 3 says (its `--await` form): it starts the run (or
  attaches to the live one), blocks and prints the verdict. Never poll `--last` in a loop; a repeat `--last` on a live
  run prints only the `--await` line (#12857). Several worktree floors: ONE `wait-for.mjs --any` with a
  `--log-matches` per log, which names the log that matched. While either runs: [`host-watch.md`](host-watch.md)
  §Codex `wait` rule 3.
- **Subagents.** Use the current host's native collaboration tools when delegation is requested. Use the
  [repository role cards](../../../agents/README.md) for scoped briefs. Every child brief carries the
  [Codex child contract](codex-child.md) (file list, own worktree, `BLOCKED <reason>`, wait only while running).
  State ownership, permissions, browser restrictions, and verification in the prompt. See [Native Codex delegation](../../dispatcher/references/other-hosts.md#native-codex-delegation).
- **Thread rotation.** A thread counts its own compactions and rotates at a fixed count:
  [`host-watch.md`](host-watch.md) §Codex thread rotation.
- **End-of-turn report.** Every Codex lane ends each turn with these five lines, in this order:
  ```
  PR: #<n>
  head: <full 40-character sha>
  CI: <verdict line of node tools/ci/ci-watch.mjs --pr <n> --expected-head <full-sha> --once>
  next: <one step>
  owner: <who does it: this thread, Bryce, the orchestrator or CONTINUE PR <n>>
  ```
  With no PR yet, `PR: none` and `CI: none`; never a CI state from memory.
- **GitHub.** Codex writes through the GitHub connector in its cloud task, the `chatgpt-codex-connector` app
  (measured on #6334; issue comments work, #7854 Codex §4; merge, protected labels and Actions cancels untried). The gate does not count
  that app as an agent, so a `config-ok` or `ratchet-raise` a Codex lane adds does nothing: put the request in
  `next:`. `lane:codex` works as for any lane. After `node tools/ci/ship-pr.mjs --pr <n>` exits 0 on that head, Codex flips the PR ready and adds `land` through the connector, and only once its thread has ended (D-065). It does not hand that flip to Claude. These two calls are the LAST step of the Codex route, in this order, and a thread that ends without them leaves the PR draft (0 of ~50 Codex PRs did them on 2026-12-09, #10585):
  1. `gh api -X POST repos/brycejmurrin/f1-game/pulls/<n>/ccr/ready_for_review` (connector: `ManagePullRequest` `draft:false`);
  2. add the `land` label (`gh api -X POST repos/brycejmurrin/f1-game/issues/<n>/labels -f "labels[]=land"`; connector: `EditPullRequestLabels` add `land`).
  Skip both only when `ship-pr` did not exit 0 or the PR is already ready (then only the label). `.agents/skills` links here, so the Codex mirror carries the same text.
- **Approval review.** Codex's automatic approval review refuses `land`, bus comments, `create_issue` and adopt
  comments unless that PR at that exact head SHA has its own approval; a blanket grant typed in the thread does not
  count (on 2026-11-24, 4 threads typed Bryce's grant 8+ times with no effect, #12852). Batch every ready PR into ONE
  approval ask (`#a@sha7, #b@sha7`). A refusal is final: never retry, re-word or work around it; record it in `next:`.
- **Push 401.** A `git push` that fails 401: refresh the git auth and push again, else hand off the branch (the Hand-off
  `next:` line). Never publish through the connector's Git Data API (`create_blob`, `create_tree`, `create_commit`,
  `update_ref`): it skips `.githooks/pre-push` and every guard (#12852). It is a last resort only, and then the
  published tree hash must equal the local `git rev-parse HEAD^{tree}`.
- **Output.** Durable output goes in `artifacts/` or `scratch/` in the checkout, never `/mnt/data` or `/tmp`.
- **Hooks.** `.codex/hooks.json` loads only in a trusted project, after `/hooks` review; a changed hook is skipped
  until it is re-trusted. Repo hooks in Codex cloud tasks are not documented, so treat them as absent: the
  `.githooks/` pre-commit and pre-push hooks and CI still bind.
- **Manual-only skills.** Codex ignores `disable-model-invocation`; a skill's `agents/openai.yaml` with
  `policy.allow_implicit_invocation: false` keeps it out of Codex's implicit list, and `$<skill>` still runs it. Every
  `disable-model-invocation: true` skill carries one (`tests/unit/f1-dev-tools-codex.test.mjs`, D-074).
- **Orchestrating from Codex:** skill `dispatcher` [`references/other-hosts.md`](../../dispatcher/references/other-hosts.md).
  Facts and sources: `docs/notes/MULTI-AGENT-CODEX-CURSOR-2026-11-25.md`.

## Grok launcher (DAD)

DAD launches Cursor agents and writes only through Bryce's connected GitHub account: issue and PR comments (it posts
a Cursor worker's `claims #<n> — cursor:<bc id> (posted by grok:DAD)` before the launch, never after it: §Every non-Claude host, D-085) and `land` once
`ready-gate` passes (a standing grant). On green Cursor PRs only, Bryce's Dec 17, 2026 5:22 PM PT grant lets DAD add or
re-tap routine `config-ok` after it verifies 0 protected paths with `node tools/ci/config-paths.mjs --pr <N>` and after a
quiet window of at least 125 seconds with no PR comment. It never merges, cancels Actions, adds PROTECTED `config-ok` or
`ratchet-raise`, or pushes to the deploy branch (#7854 Grok/DAD §4). A worker it launches is a Cursor lane (§Cursor) and writes
`owner: cursor:<bc id>`; a PR DAD owns itself writes `owner: grok:DAD` (DAD has no per-session id; Bryce
reaches it in his Grok Bot app). A human finds a Cursor worker at `https://cursor.com/agents/<bc id>`. Before a launch it checks open PRs for the
issue and for OWNED-path overlap and prefers replying to the live owner over a second launch. DAD asks Bryce only on GitHub (`needs-decision` + one comment), never in its own chat, even when he opens one; the
Claude orchestrator relays it (D-076, D-085). It never runs `gh pr ready` itself: the ready flip is the PR owner's
`ship-pr` route.

### GitHub rate-limit backoff (canonical; DAD skills point here)

Before any GitHub API call or launch, DAD checks `/workspace/apex-status/gh-backoff.json` with
`node /workspace/apex-orchestrator/launch-gate.mjs backoff-check`. While backoff is active (`until` in the future), hold
GitHub REST calls and launches; skip GitHub polling entirely and do not re-poll the same data repeatedly in one check.
On a secondary or rate-limit 403, run `backoff-set 300 <reason>` and hold writes and launches. Hold launches when core
quota is below 200; run only tip and bus reads when core is below 500. This repo documents the rule here only; the
backoff file stays on DAD's host. DAD's out-of-repo skills link to this subsection instead of repeating it.

## Antigravity session (`lane:antigravity`)

A scoped parallel orchestrator or worker running in an Antigravity remote VM (`antigravity/<slug>` branch, `lane:antigravity` label, `owner: antigravity:<id> until <ISO UTC>` at most 4 h ahead; a hand-back writes `owner: released antigravity:<id>`).

- **Writes and stamps:** `gh` writes through the `antigravity-for-github` GitHub App (`performed_via_github_app.slug = "antigravity-for-github"`), and every comment still starts with `antigravity:<id>` or ends with `_Generated by Antigravity_` (defense-in-depth for any unmarked token), never `decision:`. Only `claimed`, `lane:antigravity`, `needs-owner`, `needs-decision`, and `land` (once `ready-gate` exits 0) under the worker grant; never `hold`, `config-ok`, `priority`, `ratchet-raise`, `dispatch:*`, `deploy:red`, or `ready`.
- **Bus and scheduling:** coordinates on [Bus #8679](https://github.com/brycejmurrin/f1-game/issues/8679) (`FROM: antigravity:<id>`), uses native Antigravity cron triggers resuming its conversation for periodic checks, and uses `inherit`-workspace subagents (including the built-in browser subagent against the live site). No Claude session API (`create_session` / `send_message`).
- **PR checks:** runs the floor per AGENTS.md rule 3, opens draft PRs through `tools/ci/open-pr.mjs --lane antigravity --footer antigravity`, and requests Bryce's own `config-ok` tap on `PROTECTED_CONFIG_PATH` changes.

## Antigravity cloud (Remote Agents)

- **Rules & skills:** loads root `AGENTS.md` and `.agents/skills/*` automatically. Read matching `.claude/rules/`
  `paths:` files before editing (cloud VMs do not evaluate Claude path-scoped rules or `.agents/hooks.json`).
- **Bootstrap:** `.agents/environment.json` runs `.claude/hooks/session-start.sh`, `ensure-built.mjs` and
  `ensure-mcp-ready.sh`, arming `.githooks/` (`pre-commit` / `pre-push`). On a bare checkout without `node_modules`,
  run `bash .claude/hooks/session-start.sh` once (AGENTS.md rule 1).
- **Branch, lane & lease:** use `antigravity/<slug>` (or the assigned branch). Open draft PRs with
  `node tools/ci/open-pr.mjs --issue <n> --owner antigravity:<session-id>`, which claims the issue and refuses one
  already taken (without `--owner` it posts no claim); use `--no-issue` only when no issue exists. Scoped orchestrator work uses `lane:antigravity` (see
  §Antigravity session), other work keeps `lane:claude` so existing shepherds and sentinels watch the PR. Record `owner: antigravity:<session-id> until <ISO UTC>` (and
  `owner: landing antigravity:<session-id> until <ISO UTC>` at `land`) in the Hand-off fence. `gh-body.mjs` `--footer`
  accepts `<claude|cursor|codex|grok|antigravity>`; use it, or `gh api repos/brycejmurrin/f1-game/pulls/<n> -X PATCH -F body=@<file>` if `gh-post.mjs --edit-body` returns 403 on a PR.
- **GitHub writes & shipping:** `gh api` REST runs through the connected `github` plugin (D-063). Verify local checks
  per AGENTS.md rule 3. Once draft CI is green and `node tools/ci/ship-pr.mjs --pr <n>` (without `--apply`, §Floor
  waits and ship-pr off Claude) exits 0 on that exact head, flip ready
  (`gh pr ready <n>` — `POST …/pulls/<n>/ccr/ready_for_review` returns 404 on direct user tokens), add `land` in a
  separate one-label call (`gh api -X POST repos/brycejmurrin/f1-game/issues/<n>/labels -f "labels[]=land"`), delete
  any pending `create_trigger` ([`host-watch.md`](host-watch.md) §Antigravity cloud), and stop.
- **MCP & subagents:** `.agents/mcp_config.json` loads in local trusted workspaces only; in cloud VMs use the CLI
  wrappers (`docs/AGENT-SURFACE.md` §Bootstrap) and the built-in `chrome-devtools-plugin` MCP. For parallel read-only
  reviews within one PR, use `define_subagent` (`enable_write_tools: false`) seeded from `.claude/agents/<card>.md`
  (or `/swarm` when Bryce invokes it).
- **Asking Bryce:** in an interactive Antigravity chat Bryce started, answer directly (or `ask_question`); in an
  unattended `/automation` run or when handing off a PR, record asks on GitHub (`needs-decision` + one comment).

## Every non-Claude host

**Host token and request/ack grammar (R10 E2, E5; #13426).** Every comment a non-Claude writer posts starts with its
host token: `DAD:`, `cursor:bc-<id>`, `codex:<id>`, `grok:<id>` or `antigravity:<id>` (`tools/ci/lib/host-token.mjs`). `isDecision`
(`gh-comments.mjs`) refuses a `decision:` body that carries a host token, a `request-id:` line or an agent footer, so a
relay can never read as Bryce's own word. An ask's first line is `<token> request-id: <nonce>`; the orchestrator's
answer's first line is `orchestrator-ack: <nonce> · <ruling>`. `pr-board.mjs --brief` reads `request-id:` comments on
open PRs with or without `needs-orchestrator`, and folds an acked item that still has the label into one
`NEEDS-ORCH acked, still labelled` line: the asker then removes the label.

- **Claim before launch** (#8360 row 10: Codex and Cursor took the same three issues within 6 minutes, 3 duplicate
  PRs for ~4.1 h): before launching or starting work on an issue, DAD and a Codex thread run
  `node tools/ci/open-pr.mjs --issue <n> --lane <cursor|codex> --owner <host>:<id> --title "<t>" --body-file <f> --dry-run`;
  a refusal naming an older claim means stand down (SKILL.md §Lane 1: an older claim wins), then post the claim
  before the launch, not after it.
- **Owner format** (SKILL.md §Lane 3), the same for every host: the Hand-off fence holds `head:`, `next:` and
  `owner: <host>:<id> until <ISO UTC>`, host `cloud` | `cursor` | `codex` | `grok`, at most 4 h ahead; at `land` it
  reads `owner: landing <host>:<id> until <ISO UTC>` (lapsed past it), a hand-back `owner: released <host>:<id>`. `pr-board.mjs`'s LEASE column reads
  all four. An expired lease alone is not proof the owner stopped: read the head and the newest comments first.
- **Run acts** (cancel, re-run, dispatch): one rule for every host, SKILL.md §CI.
- **Stale `cursor/*` branches** (R10 E10: 381, cloned by every CI checkout): weekly, Mondays, the orchestrator
  dispatches `prune-branches.yml` with `apply`, `min_age_days` 7, `also` `pr-closed,unmerged,superseded` and `keep`
  `^(?!cursor/)`, the inputs that spell `prune-branches.mjs --preset cursor`. Lossy verdicts are archived to
  `refs/archive/<branch>` first; an open PR's head is never touched. Target: `cursor/*` at 60 or fewer.
- **Asking the Claude orchestrator** (#7854 P1): add the `needs-orchestrator` label to your PR or issue with ONE comment
  saying what you need (protocol, ack deadline: skill `dispatcher` [`other-hosts.md`](../../dispatcher/references/other-hosts.md#cross-host-requests-and-ownership)).
  A Cursor worker labels and comments itself under the allow-list in §Cursor (GH_TOKEN, exercised Dec 10); only if a write returns 403 does it write the ask in `next:` for DAD or a Claude lane.

## Hook refusals

R10 E6 (#13426): a DAD or Cursor lane stopped on a Claude hook it could not read (#13164, #13171; #13397's not-run
stop), and a Claude re-claim redid the work. Match the refusal's text to a row and take its route; never re-word the
call to slip past it (SKILL.md §Lane 6, [`denials.md`](denials.md)). `tests/unit/hook-refusal-routes.test.mjs` pins
each shape to its hook source, so a reworded hook fails it.

| Refusal text contains | Hook | Route |
|---|---|---|
| `This refusal is final for this command` | `.claude/hooks/bash-guard.py` | The command is refused for good: take the route the message names; else report it (Claude: the orchestrator; Cursor/DAD: `needs-orchestrator` + one comment, `next:` if that write 403s). |
| `a subagent never starts a browser run` | `.claude/hooks/bash-guard.py` | Run the node-only checks and name the browser groups NOT RUN in the report; the parent or the PR's CI runs them. |
| `stop BLOCKED; paste the failing assertion into not-run` | `.cursor/hooks/stop-gate.py` | One test failed 3 times (AGENTS.md rule 9), or every failing test is on the brief's FORBIDDEN list: stop editing, paste the failing assertion under the PR body's Verified / Not run, add `needs-orchestrator`. |
| `Report contract (` | `.claude/hooks/subagent-contract.py` | Re-emit the whole final report in the agent card's contract shape; start no new work. |
| `is a shared-contract file` | `.claude/hooks/protect-files.py` | A worktree agent never edits it: hand the edit to the main session. |
| `this agent is a read-only reporter` | `.claude/hooks/readonly_bash.py` | A read-only subagent: report the command for the parent to run. |
| `would open a second browser while a Playwright run` | `.claude/hooks/mcp-browser-guard.sh` | One browser at a time (AGENTS.md rule 5): wait for the run's `= run` line. |
| `(fail closed)` | `.claude/hooks/bash-guard.sh` | The hook itself broke, not your call: report the hook error; do not work around it. |

## `LAND_TOKEN` and the ruleset

`land.yml` arms auto-merge with the repository secret `LAND_TOKEN` (a fine-grained PAT on this repository with
Contents, Pull requests and Workflows, each read and write; Workflows is needed to merge a PR that touches
`.github/workflows/`). Without it the workflow falls back to `GITHUB_TOKEN`, which still lands the PR, but "events
triggered by the GITHUB_TOKEN will not create a new workflow run": the merge starts no Pages train, and the change
ships on the daily cron or a manual dispatch. The job summary says so when it fell back.

The deploy branch ruleset "Deploy-reset" (set in the GitHub UI by Bryce; since 2026-10-27 the only rule, classic
branch protection is deleted) requires ONE check, `gate` (source: GitHub Actions). `CI` is not a GitHub-required
check: `merge-gate.mjs`'s ci row enforces it, reading the newest check named exactly `CI`. The ruleset allows merge
commits only, forbids direct pushes and binds administrators; `pages.yml`'s workflow-level concurrency group (one
running train, one pending, the newest pending replaces the older) is the pacing rule.

## Floor waits and ship-pr off Claude

- **Cursor / Codex (no task-end wake):** block on the floor log in ONE foreground call, never `sleep N && tail`. A
  Cursor worker never uses `--background` (the shell guard denies it; `waiterCommand` prints the foreground form when
  `CURSOR_AGENT` is set): `node tools/ci/wait-for.mjs --log-matches artifacts/logs/<floor>.log '^= (tooling-fast|bg)' --timeout 9`
  (exit 0 = verdict printed, 124 = still running; run it once more, then report). Then `node tools/ci/tooling-fast.mjs --last`.
- That `--log-matches` regex is only for the floor log, whose verdict lines read `= tooling-fast passed` or `= bg …`.
  `node tools/ci/verify-change.mjs --fast --json` prints a JSON object keyed `"verdict":`, which matches neither: use
  `--log-matches <log> '"verdict"'`, or drop `--json` and wait for `^verdict:`. A verdict already in the log you read
  needs no 9-minute wait.
- A Cursor worker does not wait on a live CI run before its next push: `subscribe_github_ci` and end the turn.
- **ship-pr:** run `node tools/ci/ship-pr.mjs --pr <n>` WITHOUT `--apply`. Exit 0 = the gate passed; it prints the
  two calls. `--apply` always refuses off Claude ("not a cloud session (CLAUDE_CODE_REMOTE_SESSION_ID unset)"): do
  not retry it, make the two calls yourself (steward §Land 3), then unsubscribe the PR watches as above.
