# Flyby planner vs the 852×393 frame report

Kind: measurement · Re-measure-by: 2027-03-02, or when `lapLoss` / `subjectFlag` / `level` in `js/camera/flyby-seq.js` change

Base is `17ffe6e2` (the fleet before the phone-aspect judge). Both fleets are
`node tools/shot/frame-report.mjs --fleet --aspect=852/393` with no browser.
The report's score and flags are `tools/lib/frame-math.mjs` `judge`.

## What the planner was weighing

`lapLoss` returned 0 unless the candidate was an `aim` eye (the raised wide
round). A `level()` tilt therefore paid nothing for a thinner lap, and a
landmark candidate paid the frame-cost ramp from 8% but not the report's
2% `SUBJECT_SMALL` flag. On Korea's landmark2 the planner's box covers tied
within 0.3 (1.3% vs 2.1%) while the report measured 1.5% against 3.6%.

## Korea landmark2 and Hockenheim wide

| | base 17ffe6e2 | before this change | after |
|---|---|---|---|
| korea landmark2 | 77–78, cover 3.6–3.7%, in frame 67%, no small-subject or lawn flag | 67–70, cover 1.5%, in frame 100%, `SUBJECT_SMALL` + `EMPTY_GROUND` | 77–78, cover 3.6–3.7%, in frame 67%, those flags gone |
| korea mean | 89.6 | 88.8 | 89.6 |
| hockenheim wide | 67–70, cover ~1%, `SUBJECT_OCCLUDED` | 61–65, cover 0.2–0.5%, `SUBJECT_SMALL` + `SUBJECT_OCCLUDED` | 75, cover 2.2–2.6%, `SUBJECT_OCCLUDED` + `EMPTY_GROUND` (ground 72–74) |
| hockenheim mean | 79.8 | 78.6 | 80.1 |

Hockenheim's wide no longer thins the lap into `SUBJECT_SMALL`. The tilt that
would clear the lawn drops the planner's cover under 0.4% (the report's
0.2% thread), and that step is refused. The frame that remains scores 75
against the base's 67–70 and is still `EMPTY_GROUND` at 72–74%.

## Fleet

`artifacts/frame-report/fix3-852.json` against
`artifacts/frame-report/base-17ffe6e2-852.json`, 52 circuits, 1872 frames.
Flag instances 430 → 402 (no net growth): `SUBJECT_SMALL` 167 → 165,
`SUBJECT_OCCLUDED` 32 → 24, `NEAR_OBSTRUCTION_LEFT` 27 → 5,
`NEAR_OBSTRUCTION_RIGHT` 22 → 11, `EMPTY_GROUND` 6 → 19,
`SUBJECT_FILLS_FRAME` 4 → 6.

Twelve circuit means stay below the base, at the same shots as the 852 tip
(the charge does not move them): mont_tremblant −0.9, nurburgring −0.4,
jerez −0.4, monza −0.2, miami −0.2, paul_ricard −0.2, kyalami −0.2,
donington −0.2, buddh −0.2, abudhabi −0.1, sochi −0.1, anderstorp −0.1.
They are on-road eyes and landmark trades whose cover is already past the
report's size ramp. Issue #7965's done-when (no circuit mean below that base)
is not met.

The review fix stores a landmark's sight mix on the judgement before
`judgeMoveG` yields. A drained `planShot` (what this report runs) already
mixed that same camera, so these means do not move.
