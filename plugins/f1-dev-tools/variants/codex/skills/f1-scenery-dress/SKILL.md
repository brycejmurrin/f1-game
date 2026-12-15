---
name: f1-scenery-dress
description: "Use when fixing Apex 26 track scenery props."
---

# Scenery dress

Read `.claude/skills/scenery-dress/SKILL.md` and [host rules](../f1-dev-tools/references/host.md). Verify `apex_status`, revision and `apex_track_model_usage` before hosted work. Use one browser owner.

Pin circuit, camera and track fraction. Count the model's requests and placements. Tell a missing asset from a misplaced instance; trace the emitting scenery call before moving anything.

Run node tools/track/scenery-triage.cjs <id> (audit-circuit, then --why source lines on a float or ground failure; one background job). Iterate with node tools/track/audit-circuit.cjs <id> --checks float,ground. A props-triangle baseline moves both ways in one commit. After the change compare the same camera and nearby ground; report placement counts, clearance and remaining clipping.
