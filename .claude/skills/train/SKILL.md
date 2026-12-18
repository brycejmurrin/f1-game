---
name: train
description: "Use when the user types /train: where the merge train is and what blocks it, in at most six lines led by a URL. Not for: one PR's status → check; driving a red PR → steward."
disable-model-invocation: true
---

# /train — the train and its blocker, one card

Run ONE background job, `node tools/ci/orch-cycle.mjs --train`, and on its completion print its `### train card`
block as is (≤ 6 lines, a URL first; `unchanged since <time>` answers a repeat ask). Name the next act and owner of
each stall line. Act only as skill `dispatcher` [`references/commands.md`](../dispatcher/references/commands.md)
§/train allows (one logged DEPLOY-RED fixer, the one stale dispatch), and only in an orchestrator seat; that section
is the rule.
