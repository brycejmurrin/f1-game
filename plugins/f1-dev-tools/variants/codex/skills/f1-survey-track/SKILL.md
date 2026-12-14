---
name: f1-survey-track
description: "Use when checking Apex 26 track length or corner accuracy."
---

# Survey an existing circuit

Read `.claude/skills/survey-track/SKILL.md` and AGENTS.md in the target checkout.

Pin the year and layout. Read `docs/tracks/<id>.md`, `js/circuits/<id>.js` and the associated scenery. Compare dated FIA or operator sources with onboard or aerial evidence. Cite URLs, dates, units and measurement line. Flag mismatched layouts and missing evidence.

For Monza run `node tools/track/audit-circuit.cjs monza --json`. After [host checks](../f1-dev-tools/references/host.md), request `apex_agent` with `{"track":"monza","command":"track","what":"corners","vm":true}`. Record each revision. Separate numbered turn anchors from curvature peaks. Check terrain across the road before diagnosing a centreline spike.

Report source and modeled values, signed difference, percent of reference, uncertainty and confidence. A distance discrepancy alone cannot justify rescaling. Route approved geometry edits to [track construction](../f1-new-track/SKILL.md) and prop changes to [scenery](../f1-scenery-dress/SKILL.md). Repeat the same audit after edits.
