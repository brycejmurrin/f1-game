# PR sentinel — launch and rotation

Read only to launch, rotate or fix the sentinel; its protocol is [SKILL.md](../SKILL.md). Thresholds:
[dispatcher rotation.md](../../dispatcher/references/rotation.md) §Threshold.

## Rotation

Successor first (review #8502 item 6: a 9.5 min gap). At its `STOP AT` the sentinel sends `SENTINEL rotate` with its
watch list and keeps every subscription. The orchestrator launches the successor with that list in SCOPE,
`PREDECESSOR: <session>` and the next slug (`pr-sentinel-<k>`: `dup` reads tags, and the predecessor is still live),
and AT LAUNCH points its ```orchestrator block's `sentinel:` line at the successor, so every later `brief.mjs send
sentinel` reaches it (#10884's WATCH was dropped at 06:40Z on 2026-12-11); the successor's first act is `SENTINEL
handover` to the predecessor, then it ends its turn. The predecessor unsubscribes from all, sends `SENTINEL released`
to the successor and stops; a `WATCH`/`UNWATCH` it receives after the handover it forwards verbatim to the successor
(send_message), never drops; that message wakes the successor, which subscribes and reconciles (HOW 4b). A PR holds
one subscriber, so this hop is the gap. No predecessor is archived before its successor's `SENTINEL-ON`
([rotation.md](../../dispatcher/references/rotation.md) §Threshold).

## Launch

The orchestrator launches the sentinel with its OWN `create_session` (render, then create_session; the parent is the
orchestrator), never through the worker-wave subagent route (dispatcher routines.md §Launch, archive and
notifications); a `SENTINEL-NONE` is that launch, never sentinel-pass.
Render it, never hand-paste it: save the spec below as `scratch/orch/spec-pr-sentinel.json`, fill `scope`, `state`
and `tip` (the deploy tip's state now), then `node tools/ci/brief.mjs render --spec <it>`; pass the LAUNCH block's
`title:` (`PR sentinel <account> · <k>`, dispatcher SKILL §Session names) to create_session. The brief's second line
tells the session to load skill `pr-sentinel` (brief.mjs `SENTINEL_LINE`), never `Load skill steward` (26 of 27
sentinels loaded 21K of steward they must not follow). What worked live on 2026-12-10 (Sentinel 2, #10211 first
comment): sonnet, the safety net, the RED triage step.

```json
{
  "kind": "TASK", "slug": "pr-sentinel", "role": "pr-sentinel", "readOnly": true, "owned": [],
  "ask": "go ahead, launch the sentinel", "askAt": "2026-11-30T10:35:00Z",
  "task": "Watch shipped, ownerless and non-Claude-leased open PRs and route each actionable event to the orchestrator as one report line. Never act on a PR yourself. Follow skill `pr-sentinel` §HOW and §Report lines.",
  "scope": "the open `land` PRs with no live Claude owner, the newest ```orchestrator block's `watch:` list, plus each `WATCH #n` sent to you; NEVER a PR with a live Claude owner",
  "state": "PREDECESSOR: none",
  "stopAndTell": "a subscribe refused (SENTINEL-BLOCKED), a GitHub write asked of you, STOP AT",
  "forbidden": ["every GitHub write but its ```sentinel block on #1780 (HOW 4c)", "js/", "tools/", "tests/", "docs/", "re-running or cancelling a run"],
  "report": ["a RED line", "a SENTINEL line", "SENTINEL-ON", "SENTINEL-BLOCKED", "you reach STOP AT (SENTINEL rotate)"],
  "subagents": "ci-red-triage on a red, one per failed run, read-only",
  "stopAt": "start+120k", "model": "sonnet",
  "modelWhy": "routing and one triage subagent per red; no judgement on code (live 2026-12-10 on sonnet)",
  "tip": { "state": "green" }
}
```
