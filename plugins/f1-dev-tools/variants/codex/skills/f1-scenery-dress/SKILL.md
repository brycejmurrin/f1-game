---
name: f1-scenery-dress
description: "Use when placing track scenery or diagnosing floating, missing or buried props in Apex 26."
---

# Scenery dress

Read `.claude/skills/scenery-dress/SKILL.md` in the checkout. Follow [host guidance](../f1-dev-tools/SKILL.md). Check `apex_status`, revision and `apex_track_model_usage` support before hosted work. Keep one browser owner.

Pin circuit, camera and track fraction. Count requests and placements for the affected model. Distinguish a missing asset from a misplaced instance. Trace the emitting scenery call before moving anything.

Run node tools/track/audit-circuit.cjs <id> and use node tools/track/float-audit.cjs <id> --why for height failures. Compare the same camera and nearby ground after the change. Report placement counts, clearance and any remaining clipping.
