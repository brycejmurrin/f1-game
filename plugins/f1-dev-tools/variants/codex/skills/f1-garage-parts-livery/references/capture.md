# Garage capture and team selection

Check [host readiness](../../f1-dev-tools/references/host.md), revision and browser occupancy. For a hosted plan call `apex_garage_plan` with `{"team":"mclaren","frames":["spineTop","spineSide"],"maxShots":2,"budgetSeconds":180,"outputLevel":"compact"}`. Verify planOnly, withinBudget and both station names. A plan contains no screenshots.

For local work read `.claude/skills/garage-parts-livery/references/shot-cli.md`. Preview one of the following commands from the checkout. Choose a fresh output directory, inspect teams, cameras and budget, then remove `--plan` for a single parent-owned run.

## Inspect paint from two angles

```sh
node tools/shot/garage-angles.mjs --team=mclaren --station=spineTop,spineSide --backend=webgl2 --livery=default --viewport=1280x720 --out=artifacts/garage-paint --fast --capture-evidence --budget=180s --plan
```

## Verify the picker

```sh
node tools/shot/garage-angles.mjs --team=mclaren,ferrari --station=spineSide --backend=webgl2 --livery=default --viewport=1280x720 --out=artifacts/garage-picker --picker-team --fast --oracle --full-views --capture-evidence --budget=180s --plan
```

`--picker-team` overrides fast API team selection. Require a real switch to Ferrari in the log. On “no team tile” check the checkout includes the garage sheet wait. The shell can be visible while aria-busy is true. Preserve failures and report API fallback separately.

## Inspect results

Require exit zero and one image per planned combination. Match each angles JSON entry’s observedTeam, renderer.backend, camera and pixel dimensions to the plan. Check readiness.shown reaches the required generation. Inspect for blank frames, cropping and obscured letters. Compare the same station across builds in the [same environment](https://playwright.dev/docs/test-snapshots). Check another angle of the same surface before blaming the texture. The oracle estimates geometry occlusion and cannot establish legibility. Report revision, command, observations, warnings and evidence paths.

Before a visual change merges, gather references and show the owner one living gallery whose shots visibly differ (close-up framing, a pixel diff), not only in metrics.
