---
name: f1-runtime-hunt
description: "Use when asked to investigate memory leaks across race restarts, hitches, slow race entry or menu crashes in Apex 26 (brycejmurrin/f1-game)."
---

# Runtime hunt

Read `.claude/skills/runtime-hunt/SKILL.md` in the checkout. Follow [host guidance](../f1-dev-tools/SKILL.md). Check `apex_status`, revision and `apex_profile` support before hosted work. Keep one browser owner.

Pin track, backend, viewport, car count and the exact race → menu cycle. Record cold entry separately from warm cycles.

1. Inspect apex_job_start kinds. Preview vm_lifecycle with three cycles on one track for listener, timer and handle growth. Compare counters after cleanup with the starting counts. Local fallback is node tools/perf/vm-leak-census.mjs.
2. For retained browser memory use memory_census after GC. For hitches use a bounded profile of the same route. Use a fresh output directory and poll apex_job_status by ID until terminal.
3. Report the per-cycle series, first growing owner or hot function, run.json and report path. Repeat the identical route after a fix. Keep allocation estimates separate from retained heap and hardware performance.
