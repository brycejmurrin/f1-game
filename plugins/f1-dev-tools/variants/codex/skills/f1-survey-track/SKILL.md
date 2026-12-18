---
name: f1-survey-track
description: "Use when checking Apex 26 track length or corner accuracy."
---

# Circuit survey

Read checkout `.claude/skills/survey-track/SKILL.md`, AGENTS.md, `docs/tracks/<id>.md`, `js/circuits/<id>.js` and scenery. Pin year and layout. Cross-check dated FIA or operator sources with onboard or aerial evidence. Cite URLs, dates, units, measurement line. Flag layout conflicts and gaps.

Run `node tools/track/audit-circuit.cjs monza --json`. After [host checks](../f1-dev-tools/references/host.md) call `apex_agent` with `{"track":"monza","command":"track","what":"corners","vm":true}`. Record revisions. Turn anchors are not curvature peaks. Check cross-road terrain before blaming centreline spikes. Check climb/descent grade signs against sources.

Report reference, model, signed delta, percent, uncertainty and confidence. Never rescale on distance alone. Route approved geometry to [construction](../f1-new-track/SKILL.md), props to [scenery](../f1-scenery-dress/SKILL.md). Re-audit after edits.
