# PR shepherd — launch, rotation and health

Read only to launch, rotate or fix the shepherd; its protocol is [SKILL.md](../SKILL.md). Thresholds:
[dispatcher rotation.md](../../dispatcher/references/rotation.md).

## Health

`node tools/ci/child-health.mjs --triggers <list_triggers>` prints `SHEPHERD-IDLE <id>` for a live
`apex:task-pr-shepherd*` session that is disconnected or quiet over 60 min with no pending `send_later` or routine:
send it `SHEPHERD cycle` (wakes it); no turn within 10 min → relaunch from §Launch. `SHEPHERD-NONE` (an open draft and
no live shepherd): launch the SESSION from §Launch, never agent `shepherd-pass` in its place. Record its id as a
`shepherd: session_…` line in your ```orchestrator block. Until 2026-12-26 the tools also read the old tag
`apex:task-pr-review-ship` and a `reviewer:` line (the 2026-12-12 rename's one rotation of back-compat).

## Launch

The orchestrator launches the shepherd with its OWN `create_session` (render, then create_session; the parent is the
orchestrator), never through the worker-wave subagent route (dispatcher routines.md §Launch, archive and
notifications). Render it, never hand-paste it: save the spec below as `scratch/orch/spec-pr-shepherd.json`, fill
`tip`, then `node tools/ci/brief.mjs render --spec <it>`; pass the LAUNCH block's `title:` (`PR shepherd <account> ·
<k>`, dispatcher §Session names) to create_session. brief.mjs gives the `pr-shepherd` role (a one-off `pr-reviewer`
review brief is a different, count-first role) its own line (`SHEPHERD_LINE`: load skill `pr-shepherd`), neither
the survey line nor `SHIP:`, and no count-first step (its subagents count). The model is
inherited on purpose: it judges ship vs blocker on other sessions' PRs; its subagents run sonnet. Rotation: at STOP AT
send `SHEPHERD rotate`; the orchestrator launches the next slug (`pr-shepherd-<k>`) with the saved state, and the
predecessor's chain is cancelled (it deletes its own `send_later`, then stops).

```json
{
  "kind": "TASK", "slug": "pr-shepherd", "role": "pr-shepherd", "readOnly": true, "owned": [],
  "model": "inherited",
  "ask": "Setup a message reviewer session that every 10 minutes it scans prs or gets them from you and it uses its subagents to review land and ship drafts", "askAt": "2026-12-10T07:10:00Z",
  "task": "Every 10 minutes review the green open drafts (and each `REVIEW #n` the orchestrator sends) with read-only subagents and ship the good ones by lease transfer. Follow skill `pr-shepherd` §HOW and §Report lines.",
  "scope": "open DRAFT PRs with a green draft run on their head; never a PROTECTED_CONFIG_PATH diff (review, message the orchestrator), never a `train` or `hold` PR",
  "state": "reviewed heads: scratch/reviewer/state.json (none yet)",
  "stopAndTell": "a classifier or hook denial, a head that moved under you, STOP AT",
  "forbidden": ["every repo source path", "the config-ok, ratchet-raise, hold and priority labels", "cancelling, re-running or dispatching an Actions run", "subscribe_pr_activity", "flipping or labelling a PR whose owner reads working"],
  "report": ["a SHEPHERD cycle line when something happened", "SHEPHERD-BLOCK", "NEEDS", "UNOWNED after each ship", "a denial", "you reach STOP AT (SHEPHERD rotate)"],
  "subagents": "pr-reviewer and finding-verifier, read-only, up to 4 in parallel per cycle",
  "stopAt": "start+160k",
  "tip": { "state": "green" }
}
```
