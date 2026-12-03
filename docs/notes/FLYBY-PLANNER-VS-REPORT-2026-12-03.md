# Flyby planner vs frame report at 852×393: the residual dips are accepted (#7965)

Kind: measurement · Re-measure-by: 2027-03-03
Summary: 12 circuit means sit below base 17ffe6e2 at 852×393. The scene changed under half of them, and the rest are within 0.2 except mont_tremblant (−0.7, a near-third threshold, not subject size). No planner change clears them without new losses, so #7965 closes as accepted.

Bryce handed this decision to the investigating session (orchestrator chat, 2026-12-03 ~08:30Z, about #7965: "launch session to investigate and decide"). The outcome is **B, accept**. #8135 (merged 2026-12-02) already made the planner charge subject size and lap share on every candidate, and it pinned korea landmark2 and hockenheim wide in `tests/unit/flyby-planner-report-agree.test.mjs`. This note covers what was left after that.

## How it was measured

- Judge: `node tools/shot/frame-report.mjs --fleet --aspect 852/393`, 52 circuits, 1872 frames, judge unchanged.
- **base**: tree at `17ffe6e296` (the base the issue names).
- **tip**: deploy tip `b45872015f`.
- **mix**: tip tree with `js/camera/flyby-seq.js` and `js/camera/flyby-sight.js` reverted to `17ffe6e2`. That is the old planner (16:9 judge, no subject/lap charge) on today's scene. So mix − base is **scene drift** (circuits, scenery and engine commits since base), and tip − mix is **the planner change**.
- **Noise**: the report is deterministic. A second tip fleet run matched the first on all 1872 frame scores (0 differ). "Within run-to-run noise" therefore does not apply. Means are rounded to 0.1, and one frame point is about 0.03 of a circuit mean.

## Fleet totals

| run | summed means (52) | flags |
|---|---|---|
| base 17ffe6e2 | 4570.6 | 430 |
| mix (old planner, tip scene) | 4577.2 | 431 |
| tip b4587201 | 4600.9 | 400 |
| tip + `NEAR_ROAD` 0.30 (rejected, below) | 4600.6 | 405 |

The planner change is worth **+23.7 summed and −31 flags** on a fixed scene. The scene drift adds +6.6 overall but takes some circuits down.

## The 12 circuits below base

| circuit | base | mix | tip | tip − base | scene (mix − base) | planner (tip − mix) | flags base → tip |
|---|---|---|---|---|---|---|---|
| mont_tremblant | 87.4 | 87.2 | 86.5 | −0.9 | −0.2 | −0.7 | 8 → 8 |
| nurburgring | 88.5 | 88.0 | 88.1 | −0.4 | −0.5 | +0.1 | 6 → 6 |
| jerez | 90.4 | 90.1 | 90.0 | −0.4 | −0.3 | −0.1 | 6 → 6 |
| paul_ricard | 91.8 | 91.8 | 91.6 | −0.2 | +0.0 | −0.2 | 6 → 6 |
| buddh | 90.2 | 89.9 | 90.0 | −0.2 | −0.3 | +0.1 | 6 → 9 |
| monza | 86.6 | 86.5 | 86.4 | −0.2 | −0.1 | −0.1 | 8 → 6 |
| miami | 88.6 | 88.6 | 88.4 | −0.2 | +0.0 | −0.2 | 6 → 6 |
| kyalami | 91.1 | 91.1 | 90.9 | −0.2 | +0.0 | −0.2 | 6 → 6 |
| donington | 90.6 | 90.5 | 90.4 | −0.2 | −0.1 | −0.1 | 6 → 6 |
| sochi | 91.2 | 91.2 | 91.1 | −0.1 | +0.0 | −0.1 | 9 → 9 |
| abudhabi | 89.5 | 89.1 | 89.4 | −0.1 | −0.4 | +0.3 | 6 → 6 |
| anderstorp | 88.3 | 88.3 | 88.2 | −0.1 | +0.0 | −0.1 | 9 → 9 |

## Why no planner change clears them

1. **The subject changed under the scene-drift circuits.** `FlybySeq.landmarks()` returns different boxes on the tip. On nurburgring, base rank 1 was a building at (−245, 450); on the tip it is a 35-part structure at (211, 247), and the building moved to rank 0 at (−147, 350). On mont_tremblant, the two grandstands swapped rank and changed size (12×14×77 m became 10×12×72 m). Nurburgring landmark2's −15 is therefore a different, smaller subject. The old planner scores that new subject 81–84; the tip planner scores it 83–84. Nurburgring, buddh and abudhabi improve under the planner change and are still below base. Clearing them would need a `js/circuits/` or `js/track/` change, which is outside this issue's scope.
2. **Mont_tremblant's −0.7 is not about subject size.** Its grid-walk is an on-road shot. At 852×393, the wider frame shows more of a left-side guardrail. The planner's near-third reads 0.287, just over `NEAR_ROAD` 0.28, so it rejects the authored eye and moves 5 m across. The report scores the authored eye 94 with no flag; the moved eye has cars at 5.7% cover and scores 83. This is a disagreement between the planner's and the report's near-obstruction rasters. It is not the subject-size and lap-share weighting #7965 is about.
3. **The obvious fix makes things worse elsewhere.** Raising `NEAR_ROAD` to 0.30 lifts mont_tremblant by +0.5 (it is still below base at −0.4). It also costs monza −0.3 (6 → 10 flags) and mexico −0.5 (6 → 7 flags), with a fleet total of −0.3 and +5 flags. That breaks the "no net flag growth" condition, so it was rejected.
4. **The other planner-side residuals are −0.1 to −0.2**, each made of one or two frames 3–4 points down on wide/landmark trades. They move no flags, and the fleet's summed gain is +23.7.

## If this is reopened

The lever is the planner's near-third measure (`FlybySight.nearThirds` and the `NEAR_ROAD`/`NEAR_THIRD` gates) against the report's `nearThirdsPct`, not the cost weighting. Re-run all three fleets (base, mix and tip, commands above) and compare them with `node tools/shot/frame-report.mjs --diff`.
