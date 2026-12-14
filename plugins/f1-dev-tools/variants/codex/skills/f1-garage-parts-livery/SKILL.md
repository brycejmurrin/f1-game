---
name: f1-garage-parts-livery
description: "Use when checking Apex 26 garage parts, presets or livery."
---

# Inspect garage parts and liveries

Read `.claude/skills/garage-parts-livery/SKILL.md` and AGENTS.md in the target checkout.

Trace the selected team, slot, preset and mode in `js/car/parts.js`. Compare career ownership in `G.careerOwned` with resolved parts. Check SIGNATURE variants for matching costs and stats alongside mesh changes. FACTORY_PRESETS can set mesh, aeroLoad and ERS. Distinguish these settings from stat modifiers. Route handling to [physics](../f1-tune-physics/SKILL.md).

For a missing number or mark inspect `js/data/teams.js` and `js/car/liverytex.js`. Run `node --test tests/unit/crest-marks.test.mjs` for marks or `npm run test:garage-unit` for parts. Report the exact combination and expected versus resolved values.

Check [host readiness](../f1-dev-tools/references/host.md) and available catalog fields. Plan with `apex_garage_plan` and `{"maxShots":4,"budgetSeconds":180}`. Confirm scope and withinBudget. A plan provides no visual proof. For requested visual checks only the parent owns capture. Hold camera, renderer, lighting and resolution fixed, then inspect the affected surface and a control. Report revision, plan and actual evidence separately.

For a local McLaren check, read `.claude/skills/garage-parts-livery/references/shot-cli.md`. Use a fresh output directory. Preview the two stations, check the budget and run once without `--plan` when the browser is free.

```sh
node tools/shot/garage-angles.mjs --team=mclaren --station=spineTop,spineSide --backend=webgl2 --livery=default --viewport=1280x720 --out=artifacts/garage-check --fast --capture-evidence --budget=180s --plan
```

`--fast` selects the team through the game API. Confirm the reported team. Test the team picker separately if requested. Inspect both images for blank frames, clipping and mark legibility. Verify actual backend and dimensions. Compare each station with its own baseline in the [same environment](https://playwright.dev/docs/test-snapshots).

In the angles JSON check each shot’s `observedTeam`, `renderer.backend` and `readiness.shown` against the request and required generation. If trim obscures lettering, inspect a second angle before attributing the defect to the texture.
