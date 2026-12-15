---
name: f1-career-mode
description: "Use when checking Apex 26 career saves, My Team, sponsors or contracts."
---

# Career mode

Read `.claude/skills/career-mode/SKILL.md` and [host rules](../f1-dev-tools/references/host.md). Verify `apex_status`, revision and `apex_agent` before hosted work. Use one browser owner.

Identify driver career, team career or standalone season. Use a disposable slot and avoid copying real saves. Record round, team, balance and event before advancing. careerState().owned is a count. Inspect __apex.career().owned for part IDs.

Compare the ledger before and after one event and again after reload. Check idempotence of rewards and DNF payouts. Route the cause of retirement to f1-race-incidents-control. Report anonymized deltas and persistence.
