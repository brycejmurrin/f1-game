---
name: f1-new-track
description: "Use when adding a circuit or changing layout, elevation, bridges or Track Designer in Apex 26."
---

# New track

Read `.claude/skills/new-track/SKILL.md` in the checkout. Follow [host guidance](../f1-dev-tools/SKILL.md). Check `apex_status`, revision and `apex_graph_parity` support before hosted work. Keep one browser owner.

Check the circuit ID registry first. Inspect the definition in js/circuits/ and the workflow in references/workflow.md of the checkout skill. Regenerate circuit-meta.js with node tools/gen/ensure-built.mjs when required.

Run node tools/track/audit-circuit.cjs <id> --json. Report the first failing geometry or placement check. For an existing circuit compare TrackGraph with a distinct git base using id and base. For a new one inspect bounds and bridge clearance directly. Verify the affected corners in matched views.
