---
name: seat
description: "Use when the user types /seat in a NEW orchestrator session: run the whole seat set-up in order and print one line. Not for: starting the successor → new-orch; a worker launch → dispatcher."
disable-model-invocation: true
---

# /seat — set up this orchestrator seat

Load skill `dispatcher`, then run skill `dispatcher` [`references/commands.md`](../dispatcher/references/commands.md)
§/seat in order: the block (`node tools/ci/brief.mjs lineage --next`; carry anchor, asks, sentinel, shepherd, launch),
`node tools/ci/orch-restore.mjs`, `ORCH` to the sentinel and shepherd, the FULL/LIGHT/REQUESTS routines with the
predecessor's disabled, the open asks re-asked once. Print one line: `seated: <title> · lineage <n>/8 · <k> routines ·
<m> asks`.
