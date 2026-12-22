# Issue edits 2026-12-03: the triage's top edits, applied

Kind: decision · Was due: 2026-12-22 (measure pending, re-dated 2026-12-09) (re-check: the Done-whens below closed or renewed, the released issues
re-owned or still open)

Archived 2026-12-21 (#14323), not re-measured: a finished one-off issue pass. The figures keep their original date.

Bryce's ask (2026-12-03 ~09:25Z, orchestrator chat): "Let's launch sessions to fix all findings". This session carried
out the TOP EDITS of the issue triage (#8356, `docs/archive/notes/ISSUE-TRIAGE-2026-12-03.md`, Proposed edits 1-14) with
`gh api` REST, task `issue-hygiene`, session `cloud:session_01BEw9UFjXRpHQL7Q4eJ6vvM`.

- **Tree:** deploy tip `85f2ecbf`. Every cite was re-read there before its edit.
- **Method:** each body edit adds a dated block or ticks a line, and keeps the old text. Where a cite was replaced, the
  old line number is kept as "was `:N`". A copy of each body before its edit was kept in the session scratch.
- **Guard:** before editing, every named issue was read for a `hold`, `needs-decision` or `priority` label and for a
  `decision:` comment. Two issues carry Bryce's `decision:` comments and were left alone (see Skipped).
- **Not done here:** closing issues, filing issues, Bryce's labels, code.

## Claims released (`claimed` removed, one `releases #n — <owner>` comment each)

Each owner was checked first: no open PR cites the issue, and `get_session` returns "not found" for each cloud owner.

| Issue | Owner released | Why |
|---|---|---|
| #8188 | codex:6b0f75b7 | lease ran to 12-02 10:40Z, no PR |
| #7932 | codex:6b0f75b7 | lease ran to 12-02 06:55Z, no PR |
| #7931 | codex:6b0f75b7 (m3) | lease ran to 12-02 10:40Z, no PR; `lap-retry.js:30` KNOWN GAP still on tip |
| #7924 | codex:6b0f75b7 (m2) | lease ran to 12-02 10:40Z, no PR |
| #8036 | session_017YzwxzrRdxxykWZU2DDf3D | its step shipped (#8014 m1, #8015 twins); session gone |
| #8034 | session_017Yzwxx82fSBz1vKbzytduD | its step shipped in PR #8186; session gone |
| #8023 | session_017Yzwxx38UUSJMTw9XcKgiC + cursor:bc-4b3c5580 | both steps shipped (PR #8144, PR #8213) |
| #8022 | session_017YzwxxWhBdAojWxh5TjdPw | step 1 shipped in PR #8193; session gone |
| #8020 | session_017YzwxxVaTCnLkN6Fp5rgY3 | its work shipped in PR #8063; session gone |
| #8021 | session_017YzwxycBbgcABV4N3nHSDB | all five steps shipped, the last in PR #8305 (merged 12-03 08:58Z); session gone. Not in the triage's list; added because the claim was in the same state |
| #7922 | session_017YzwxwJTT9mnE4tMXvDZp1 (m2) | m2 shipped in 84f68a4d (PR #8151); session gone. Not in the triage's list; same reason |

## Umbrellas rescoped (a dated "Rescoped" block at the top of the body)

| Issue | What remains | Done |
|---|---|---|
| #8020 | #7906 m1 only, after PR #8259 merges; Bryce's own `config-ok` | PR #8063: f582406c, b8e5cee9, ccc8a5da, 01710cfe |
| #8021 | the branch-PR helper (7 tools hand-roll `pulls?head=`), or drop it with a reason | #7886 m1/m2, #7935 m1 (junit, conclusions, guards-record, apex-sha, `labelsOf`/`getAll`), #7917 m2, #7935 m9 |
| #8023 | #7917 m1 (`game-round2-vm` still has 15 `createGame(` boots) | PR #8144, PR #8213 |
| #7922 | m3, pedal-proportional regen; the cite moved to `js/game.js:5601`; launchable | m1, m2 (84f68a4d, 05d6b6b2) |
| #7925 | m4, the `root.mjs` codemod: 894 files (845 when filed) | m5/6/9/10/11 via #8023; m3/m8 via #8024 (b50ced3d); m1/m2/m7 open on #8024 |

## Done-when text (a dated block at the top of the body)

- **#7464:** A, the iPhone reading on #7149. B, 3 cold CI passes of `track-switch-memory.spec.js`, then remove its
  quarantine row. That row expires on 2026-12-05.
- **#8101:** the fix is PR #8122. What remains is 3 cold CI passes of `settings-reload.spec.js`, then a PR that drops
  its quarantine row. That row expires on 2026-12-09.
- **#7109:** it waits on #8022's revert-first row (was #7048), which waits on #7906 m1 on #8020, which waits on PR
  #8259. The 7 days run from that merge, so the earliest date is 2026-12-08 03:24Z.

## Ticks and refreshes

- **#6884:** an "Open remainder" block at the top: A2 (the medal store key is Bryce's call), G1 (the career scope is
  Bryce's call), H to #7149, and D1-D3 owned by #6545 P9. The survey stays below it as history.
- **#3899:** a "Refreshed" block. `land.yml` reads `dispatch:merge-pause` (`:144`, `:324`, `:1077`, the sweep at
  `:1513`). `dispatch:pause` is retired. Removing that label from the issue is Bryce's call (triage NEEDS-BRYCE 4),
  so it was left on.
- **#7151:** ticked the was-#7110 line (PR #7583, 01e9bdc2) and the was-#7120 line (PR #7581, cbec4492).
- **#8087:** ticked C2 and C5 (`handoff/SKILL.md:37-40` and `:62-66`, #8040) and C7 (#8039, merged in 342ca1c2).

## Hunt addenda folded into the body checklists

Each row's line cite was re-read on tip. Cites that had moved were corrected in the row.

- **#8345:** F2-F5 (comment 7371377520). F4's `reset()` call is now at `race-control.js:378`.
- **#8340:** rows 13-16 (comment 7371350733). The `each` export is now at `vm-filename-lint.mjs:36`.
- **#8332:** 4 rows, numbered 9-12 (comment 7371338290).
- **#8337:** row 3, the phone-bridge double tap (comment 7371350108).

## Moved cites

- **#8337:** `game.js:4317` → `:4326`, `:8847` → `:8861`, `:4318` → `:4327`.
- **#8328:** `sw.js:1635` → `:1649` (the `activate` listener).
- **#8268:** "the planned `conclusions.mjs`" → `tools/ci/lib/conclusions.mjs` (landed in 160c7b46).

## Labels

- **#8154:** added `area:track`.
- **#7932:** no change. There is no `area:data` label. `.github/labels.json` defines `area:net` as "Multiplayer, data
  hub, PWA", so `area:net` is already the right label (the triage's row 14 is wrong).

## Skipped (for the orchestrator)

- **#1566:** carries Bryce's `decision: defer line style` (c7142456407) and an earlier `decision: A`. The tick
  (tyre care, quali bias and ERS bias via #5510, `driver-ratings.js:11`) is left for the orchestrator or Bryce.
- **#7879:** carries Bryce's `decision: #7879 go` (c7320384162). Its claim (session_017YzwxynS1LqmYyikbDas9R,
  12-02 15:51Z, no PR) was left in place.
- **#8334:** a live session (session_01BEw9UJAdb6Fwdenqyf9Jon, claimed 12-03 09:20Z, working on branch
  `claude/a11y-waves-8334`) owns it. Its addendum rows 9-13 were not folded, to avoid a second writer on its body.
