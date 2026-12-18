---
name: needs
description: "Use when the user types /needs: every open ask waiting on him (labels to tap, decisions to paste), oldest first, each with its link. Not for: PR status → check; the train → train."
disable-model-invocation: true
---

# /needs — what waits for Bryce

Run ONE background job, `node tools/ci/orch-restore.mjs --asks`, and print its `ASK` lines (link first, then the
exact label to tap or text to paste). "nothing waits for you" is the whole answer. Otherwise ask ONCE with
AskUserQuestion (`Done` / `Later` for his taps). Never apply a label or post `decision:` for him. Rules: skill
`dispatcher` [`references/commands.md`](../dispatcher/references/commands.md) §/needs.
