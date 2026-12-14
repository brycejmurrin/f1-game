---
name: f1-career-mode
description: "Use when investigating career saves, My Team, sponsors, R&D, contracts or season calendars in Apex 26."
---

# Career mode

Read `.claude/skills/career-mode/SKILL.md` in the checkout. Follow [host guidance](../f1-dev-tools/SKILL.md). Check `apex_status`, revision and `apex_agent` support before hosted work. Keep one browser owner.

Identify driver career, team career or standalone season. Use a disposable slot and avoid copying real saves. Record round, team, balance and event before advancing. careerState().owned is a count. Inspect __apex.career().owned for part IDs.

Compare the ledger before and after one event and again after reload. Check idempotence of rewards and DNF payouts. Route the cause of retirement to f1-race-incidents-control. Report anonymized deltas and persistence.
