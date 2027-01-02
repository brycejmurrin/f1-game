# Bryce's phone commands — /train, /needs, /new-orch, /seat

Bryce, 2026-12-17 ~20:30Z (#13328): "I tend to only send small short casual prompts … consider some user facing user
invocable skills that operate as prompts to help me". He picked /train + the status card, /needs, /seat + /new-orch,
and state-change pushes (D-#13328). Evidence: 38 typed prompts over 6 orchestrator sessions, median 5.5 words; "check
train and blocker" 8 times in 6 h; new-orchestrator set-up re-explained 8 times. Each command is a user-only skill
(`disable-model-invocation: true`) of at most 15 lines that points here: this file is the one home of their rules.

## Contents

- [Every command](#every-command)
- [/train](#train)
- [/needs](#needs)
- [/new-orch](#new-orch)
- [/seat](#seat)
- [State-change pushes](#state-change-pushes)

## Every command

- Typed on a phone, typos and all: read the intent, never ask him to retype.
- The answer leads with a URL and stays short (≤ 6 lines unless the command says otherwise); a link, never a local path.
- Never, in any command: add or lift `hold`, merge or arm, add `config-ok` on a PROTECTED path, force-push, push an
  empty commit, retry after a hook denial, post `decision:` for him (AGENTS.md §Coordination).
- **A status answer** ("is it live?", "anything for me?", in any words) first reads the newest Pages run's JOBS, not
  its status (a running run can hold a failed job); a failed one leads the answer. Its id, then its failed jobs:
  `gh api 'repos/brycejmurrin/f1-game/actions/workflows/pages.yml/runs?branch=claude/f1-game-project-26h3ng&per_page=1' --jq '.workflow_runs[0].id'`,
  `gh api 'repos/brycejmurrin/f1-game/actions/runs/<id>/jobs?per_page=100' --jq '.jobs[]|select(.conclusion=="failure")|"\(.completed_at) \(.name) \(.html_url)"'`.
- Long reads run as ONE background job (AGENTS.md rule 4); the turn waits for its completion notice, not a poll.

## /train

"Where is the train, what blocks it?" One background job: `node tools/ci/orch-cycle.mjs --train` (the tip, train,
stall and status steps; logs under `artifacts/logs/orch-cycle/`). Print its `### train card` block as is: ≤ 6 lines,
first a URL (the train PR, else the deploy tip), then tip green, RED or HOLD with the checks (HOLD: none ended
badly, but some are unfinished, unregistered or cancelled; `tip unread` is a failed read; routines.md step 4), the train with its CI
tally, ≤ 3 stall lines (`TIP-RED`, `LAND-STALL`, `TRAIN-IDLE`, `STALE-GATE`), then the status card's NEXT line, or
`unchanged since <time> Pacific` when nothing moved since the last /train (the `--since` snapshot). Add the status
page URL when the seat has one. For each stall line name the next act and its owner (routines.md LIGHT step 2).

It may do only the routines' reversible acts, each logged on the Board like a cycle's: one DEPLOY-RED fixer when
`node tools/ci/brief.mjs dup --deploy-red <run id>` finds none (routines.md §Both cycles start), the one land.yml
`stale=true` dispatch LIGHT step 2 allows. Outside an orchestrator seat it reports and acts on nothing.

## /needs

"What needs me?" One background job: `node tools/ci/orch-restore.mjs --asks`. It joins the Needs comment on #7148,
the newest Board block's `asks:` line, `pr-board.mjs --taps` and `config-carry.mjs`'s protected rows, deduped by
number, oldest first: one `ASK <kind> <url> — <what> → <act>` line each, where `<act>` is the exact label to tap or
text to paste. `= orch-restore asks: nothing waits for you` is an answer: say "nothing" and stop.

Otherwise print the lines (links first, D-066/D-077), then ONE AskUserQuestion: `Done` / `Later` for his taps, the
options with your pick first for a choice. Read his answer back on GitHub before an item leaves the ledger
(orchestrator-brief §Durable state). Never apply a label or post `decision:` for him.

## /new-orch

Typed in the OLD seat: "give me the successor". Run `node tools/ci/orch-successor.mjs` (the newest ```orchestrator
block on #1780: hand-off URL, next lineage, account, env role, the carried `anchor:`/`asks:`/`sentinel:`/`shepherd:`/
`launch:` lines, his grants quoted with their times). Write the hand-off first if the block is stale (rotation.md).
Then, per rotation.md step 4: with an `anchor:` line send `SPAWN ORCH <hand-off url>` (`brief.mjs send anchor`);
without one launch it yourself (`create_session`, the env `brief.mjs role orchestrator` prints). Only when he asked
for a prompt to paste, print the tool's one fenced block with the env name and a claude.ai/code link (D-077).

## /seat

Typed in the NEW seat, once. Run the whole set-up in order, then print one line
(`seated: <title> · lineage <n>/8 · <k> routines · <m> asks`):

1. Load skill `dispatcher`; read the hand-off the successor prompt names.
2. Post the block: `node tools/ci/brief.mjs lineage --next` for `lineage:`; carry `anchor:`, `asks:`, `sentinel:`,
   `shepherd:` and `launch:` unchanged (rotation.md §Orchestrator rotation).
3. `node tools/ci/orch-restore.mjs --sessions <each saved list_sessions {mine:true} page>`.
4. `ORCH <this session id>` to the sentinel only (`brief.mjs send sentinel`; the shepherd looks it up).
5. Create the FULL, LIGHT and REQUESTS routines (routines.md), disable the predecessor's (`update_trigger enabled=false`,
   never `delete_trigger`), record the new ids in the block's `triggers:`.
6. Re-ask the open `asks:` ledger ONCE (orchestrator-brief §Durable state), as /needs does.

`launch: on-ask` in the block (Bryce: "no new launches unless Bryce asks") means no worker launch without his ask
this seat; the line carries forward until he lifts it.

## State-change pushes

A chat message he did not ask for is only for a decision he must make, live, failed, or an order of his finished; any
other turn ends without one. Pushes:

D-076 amended (D-#13328): besides a new ask, the orchestrator sends ONE PushNotification on a state change he would
otherwise ask about: the deploy tip red↔green, a train landed, a worker stalled over 60 min, a new ask. At most one per
30 min (batch what changed in that window into one line under 200 chars), and none 23:00–07:00 Pacific (the Needs
comment and the status card carry it until morning). Never for routine progress. LIGHT step 6 sends it
(routines.md); orchestrator-brief §Status page names the card it points to.
