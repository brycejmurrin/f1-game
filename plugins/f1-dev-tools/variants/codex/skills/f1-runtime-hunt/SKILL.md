---
name: f1-runtime-hunt
description: "Use when tracking Apex 26 leaks, hitches or restart crashes."
---

# Runtime hunt

Read checkout `.claude/skills/runtime-hunt/SKILL.md` and [host guidance](../f1-dev-tools/SKILL.md). Before hosted work verify `apex_status`, revision and `apex_profile` support. Keep one browser owner.

Pin track, backend, viewport, car count and race → menu route. Separate cold entry from warm cycles.

1. Inspect apex_job_start kinds. Preview vm_lifecycle for three same-track cycles. Compare listener, timer and handle counts after cleanup to baseline. Local fallback is node tools/perf/vm-leak-census.mjs.
2. Use memory_census after GC for retained browser memory, bounded same-route profiles for hitches. Use fresh output directories. Poll apex_job_status by ID until terminal.
3. Report cycle series, first growing owner or hot function, run.json and report path. Retest identical route after fixes. Distinguish allocation estimates, retained heap and hardware performance.
