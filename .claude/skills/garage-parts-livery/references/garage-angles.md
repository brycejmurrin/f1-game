# garage-angles.mjs — when, how, and how fast

**Use when:** inspecting garage equipment, room layout or a lit car/livery.
For paint placement, answer the flat-atlas question with `spine-station.mjs` first.

**Inputs:** team/part/design selection, shot preset, and whether the result is
an offline or live capture.

**Verification:** record preset, camera, renderer, and output path; use the
same preset before/after comparisons.

**Writes/ownership:** captures and reports only; garage geometry and livery
edits stay with the owning source files.

## Contents

- Choose the subject before the angle
- Pick the cheapest path first
- Everything is an axis
- Presets are starting points
- Fast iteration
- Multi-team
- Also see
The garage is where room occlusion, wall crests and lighting get a vote.
Use subject stations for equipment/layout; use **lit, foreshortened** views
after flat-atlas placement when reviewing paint.

## Choose the subject before the angle

Car presets centre the car. For a room, cabinet, fan or trolley review, discover
subject stations instead of repeating `hero,front,rear` or inventing another path:

```sh
node tools/shot/garage-angles.mjs --list-cameras           # read-only JSON, no browser
node tools/shot/garage-angles.mjs --list-cameras=cabinet   # literal metadata search
# 852x393 is Bryce's iPhone 15 window (tests/data/phone-windows.json); 844x390 is generic, not his phone.
node tools/shot/garage-angles.mjs --plan --team=mclaren --preset=workshop --fast --viewport=852x393 --budget=180s
# After the browser/load preflight, run the same command without --plan:
node tools/shot/garage-angles.mjs --team=mclaren --preset=workshop --fast --viewport=852x393 --budget=180s --sheet=1 --out=artifacts/workshop-review
```

`workshop` visits the bench/wall stations and `room` the opposite views of the
bay (`--preset=list` names them). Discovery
includes each station's subject, purpose and exact orbit/target. These are
inspection defaults, not tracking cameras: changed room geometry still needs
pixel review for occlusion. `--station=toolWall` captures just that subject;
`--station=toolWall --az=-80deg,-50deg` explores two sides of it. Explicit
station selection overrides a preset's station list; retain the resulting plan
and sidecars to repeat a chosen camera before/after.

The same canonical stations appear in `apex_catalog` section `garage` (search
`filter:"cabinet"`, follow pagination), work as `apex_garage` frame names, and
can be planned with `apex_garage_plan`'s existing maximum of four frames. Plan
estimates and discovery do not prove visibility. `--fast` opts out of sheets
by default, so request `--sheet=1` for a review gallery. No skill or host keeps
its own copy of camera coordinates.

## Pick the cheapest path first

| question | tool | typical cost |
|---|---|---|
| where does ink land on the flank? | `spine-station.mjs --team=X --occlude` | 0.2–1 s |
| flat art / PNG of the mark | `spine-station.mjs --png=…` | 0.3 s |
| wall crest / fin badge / wrap bull **in the room** | `node tools/shot/garage-angles.mjs` | ~25 s boot + ~24 s per shot (~12 s with `--fast`) |
| car-only, no garage shell | `render-car.mjs --preset=spine` | ~15 s boot + ~3 s per angle |

**One Chromium** for the whole matrix: teams × designs × cameras × viewports
(one browser *context* per DPR). Never spawn one browser per team or per angle.

## Everything is an axis

Cameras, stations, designs, free camera, comparisons, session and output flags: [garage-angles-axes.md](garage-angles-axes.md). Read only the section you need; `node tools/shot/garage-angles.mjs --help` is the flag truth.

## Presets are starting points

`--preset=list` prints them. Every key in a preset is a plain flag (views,
zoom, pan, az, lamp, target, a livery field), so `--preset=flank --az=80deg`
is the flank framing swung to a new azimuth, and `--preset=none` (the
default) is no preset.

What each preset sets: `--preset=list`, or `--list-cameras` (JSON, `presets` key).

## Fast iteration

```sh
# Fast mode: fewer settle frames, no label/sheet (add --sheet=1 for matrix.png), one gate retry (~40% quicker per shot):
node tools/shot/garage-angles.mjs --fast --preset=quick --team=redbull --spineLogo=wrap
# Tune settle yourself (defaults: the usage header):
node tools/shot/garage-angles.mjs --settle=6 --view-settle=3 --views=side --team=redbull
```

Fast mode on a loaded box can capture a stale frame on the second team of a
run (measured 2026-09-10: a "side" shot that settled in 5 s was the previous
front view). When a frame looks like the last one, re-shoot without `--fast`
or with a higher `--view-settle`.

## Multi-team

`--team=all` (or `all+custom`) walks the grid in one browser and writes a
per-team rollup contact sheet of `--rollup-view`;
`--full-views` shoots every camera for every team. `--resume` skips teams
whose every requested shot passed its check (`resume.json` in `--out`); `--reset` clears it.

## Also see

- BEFORE pack, fetch not recapture → [before-pack.md](before-pack.md)
- Pre-run checks, offline `--plan --reset`, routing to other tools → [shot-cli.md](shot-cli.md)
