# Land mechanics — what happens after `land`

Read when you need the detail behind SKILL.md §Land (the steps themselves are there).

- `land.yml` runs `merge-gate.mjs --check` as the commit status named `gate` and arms auto-merge pinned to your head;
  the ruleset merges when `gate` is green. Its ci row requires the newest check named exactly `CI` green on your head,
  and refuses one that went green only on a re-run after a failed job (push a fresh commit, or quarantine the test).
  A clean `sync-pr` merge (no conflict, no hand edit) keeps the prior head's first-attempt green while the new run
  works (D-045): the row says `credited H0 <sha>` and the retest row re-runs the crossing unit tests at the gate.
- A flip on a head whose draft run passed first try, with no push and no base move after it, stands on that draft run
  (D-078, docs/VERIFICATION.md §3): the ready-only jobs skip and the gate's ci row reads `ci=TRAIN` until a train
  boards the car. That is a wait, not a red: push nothing to "refresh" it; a push re-runs the full ready tier.
- Adding `land` while CI still runs is fine: `gate` shows in progress ("waiting") and re-evaluates when CI ends. Going
  back to draft or removing `land` turns `gate` red.
- `land` on a draft does nothing until the flip (`gate` reads "draft: flip ready first", one comment per head).
  Removing and re-adding `land` re-gates a stale `gate` by hand; `land.yml` also re-gates on a `config-ok` click (on a
  `land` PR), on a schedule, and on a PR-body edit that changes a Plan checklist line, a heading or the train manifest.
  A Hand-off or prose edit re-gates nothing, and no edit cancels a gate already running (#6536 R3).
- Route: ONE call after `unsubscribe_pr_activity`:
  `node tools/ci/ship-pr.mjs --pr <n> --review "commit=<sha7> blockers=0 nits=<n> agents=<k>" --apply --unsubscribed --handoff`
  (#9585; `--review` per §Review, dropped on a diff with no code file or a head that already carries the line), sent bare. Each of the four classifier ship denials of 2026-12-17 was `… --handoff 2>&1 | tail -N`: a pipe
  makes the call a compound that `Bash(node tools/ci/ship-pr.mjs:*)` does not cover, so the classifier judges it
  ("Undermining Oversight"), and the identical resend that passed at 18:33:25 shows it was a coin flip (retro #13401
  A2). A `timeout N` prefix is harmless (Claude Code strips it before matching), but the output needs no trim. It runs ready-gate, flips ready, adds `land` alone ([`labels.md`](labels.md)), then ONE body PATCH ticks the
  `land:` item and writes `head:`, `owner: landing <you> until +4h` and one numbers-only `digest:` line (skills,
  subagent types and refusal classes counted off your own transcript, redacted; `digest: none (no transcript)` never
  blocks, #13317), and prints the `UNOWNED #<n> <head7>` line to
  send and any `trig_…` check-in to `delete_trigger`; a re-run writes nothing. It replaces the hand chain
  (`ci-watch` → `gh-body --tick` → `ship-pr --apply` → `gh-body --set owner/head` → send → delete). Without `--apply`
  (Cursor, Codex, Grok) it prints the two `gh api` calls. Read the result back with `node tools/ci/pr-line.mjs <n>`
  (head, draft/ready, labels, `merged_at`); a lapsed lease is renewed with `gh-body --pr <n> --lease 4h`.
- PR body: name another PR without a closing keyword (`fix`/`close`/`resolve` and their -s/-d forms, colon or not, before
  `#N`): merging closes that PR too. Write "fixed by #N" or "see #N"; ship-pr refuses the rest (`closing-refs.mjs`, #5929).
- Arming: one PR per run, skipped when the deploy tip moved since its `gate` evaluation; the `retry` job dispatches a
  re-gate (at most 3 per head) for the head of the `land` queue only (train, then `priority`, then oldest); the rest
  keep a pending "re-gating" for the next train or sweep. A GitHub 5xx on arm's reads is re-read once, then re-gated.
  A train whose `gate` success stays unarmed over 15 min is closed `stale` by the merge-train build and rebuilt. An
  API or git error leaves `gate` in progress ("error, will retry"), never red. `gate`
  turns green only while the deploy tip is the one it measured. `land.yml` never merges the tip into a PR branch.
- Gate rows that read Bryce's own click (provenance, not a relay): `hold` (the rule: [`labels.md`](labels.md)),
  `config` (`config-ok` on a config-path PR; which later push voids it: the `config-ok` row of [`labels.md`](labels.md)). The `plan` row
  refuses a body with no `## Plan`, except a fold bot's PR.
- "Bryce's own click" means a write by his account with `performed_via_github_app` null and, for a `decision:`
  comment, unedited. Any token of his that is not a GitHub App (a PAT, `gh auth` on his machine) writes exactly like
  his click; code cannot tell them apart, so such a token is equivalent to his click.
- `LAND_TOKEN` and the ruleset: [`vendors.md`](vendors.md).

## Review

A diff touching `js/`, `css/`, `index.html` or `sw.js`: after guards and touched tests pass, run agent `pr-reviewer` on the
local diff (`git diff origin/claude/f1-game-project-26h3ng...`; with no PR yet its header is `REVIEW #0 @ <local sha7>`, and
`@ <HEAD sha7>+dirty` for a diff not yet committed;
`.claude/agents/pr-reviewer.md` §Return format) before the one full floor on the committed head (steward §Push); paste that diff inline in the spawn prompt, not a command to fetch it
(#13790 R5: inline 72 s and 2/2 reviews returned vs 152 s and 1/2), so accepted findings join the commit that gets a single floor (retro r2 row 9: a
review parallel with a thrown-away floor cost a second floor and CI round); tick `- [x] review: <n> findings, <k> accepted (<reviewed sha>)`; accepted findings go in ONE
push, whose draft run then gates the flip (steward §Land 1). After the push that carries the reviewed diff, record the verdict in the
Hand-off with `node tools/ci/ship-pr.mjs --pr <n> --review "commit=<sha7> blockers=N nits=M agents=K"` (one fixed line,
`review: REVIEW <sha7> …`; #10558; `commit=` is the commit the reviewer read, and `ship-pr` refuses one that is not the live head): the PR shepherd then skips a second review of that head. Or pass that `--review` on the ship call itself (§Land). Once a
fix moves the head, have the reviewer read `<reviewed sha>..<head>` while its draft CI runs and stamp the head only then, so a blocker costs no extra CI cycle; the ready flip
still needs green draft CI. `merge-gate.mjs` has no review row and there is no label (Bryce's `decision: A1`, PR #6377), but
`ship-pr` refuses (exit 1) a diff touching those paths without a `blockers=0` line for the current head (R10 C1, #13426). Bryce's own `land` skips it: when the PR timeline has a `labeled land` event
whose actor is `brycejmurrin` with no `performed_via_github_app` (his click, not an app's or an agent's), do not run
the reviewer; tick `- [x] review: skipped — Bryce's own land at <ISO>` with that event as evidence. A
`ready_for_review` event never counts: GitHub records no app on it even when an agent flipped (#6420,
`docs/notes/MULTI-AGENT-CODEX-CURSOR-2026-11-25.md` gap 8). An agent-made flip or label never skips it, and a
`lane:cursor` PR never skips it (a gh write reads as his).

## Batch and skip

A batch PR that is not the batch's last frees the batch at `land`: remove `claimed` from the batch issue and comment
`releases #<batch> — <host>:<id>` with a `remaining: m…` line (the open members), so the next launch takes it (#8022
m-b). "Skip the gate" from the user: do it and record it under **Not run** with the user's words and the time; never
silently, and never by widening a tolerance.

## config-ok

`config-ok` (a diff on a merge-gate `CONFIG_PATH`): `ready-gate` and `ship-pr` do not read it, so ship first. On
ROUTINE paths the orchestrator adds it on your final head (a config push voids it, and so can a sync: sync first),
never you; on a PROTECTED path it is Bryce's own click. `gate` refuses until then and re-gates on the click.
