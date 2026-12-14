---
name: f1-garage-parts-livery
description: "Use when checking Apex 26 garage parts, presets or livery."
---

# Inspect garage parts and liveries

Read `.claude/skills/garage-parts-livery/SKILL.md` and AGENTS.md in the target checkout.

Trace the selected team, slot, preset and mode in `js/car/parts.js`. Compare career ownership in `G.careerOwned` with resolved parts. Check SIGNATURE variants for matching costs and stats alongside mesh changes. FACTORY_PRESETS can set mesh, aeroLoad and ERS. Distinguish these settings from stat modifiers. Route handling to [physics](../f1-tune-physics/SKILL.md).

For a missing number or mark inspect `js/data/teams.js` and `js/car/liverytex.js`. Run `node --test tests/unit/crest-marks.test.mjs` for marks or `npm run test:garage-unit` for parts. Report the exact combination and expected versus resolved values.

Check [host readiness](../f1-dev-tools/references/host.md) and available catalog fields. Plan with `apex_garage_plan` and `{"maxShots":4,"budgetSeconds":180}`. Confirm scope and withinBudget. A plan provides no visual proof. For requested visual checks only the parent owns capture. Hold camera, renderer, lighting and resolution fixed, then inspect the affected surface and a control. Report revision, plan and actual evidence separately.
