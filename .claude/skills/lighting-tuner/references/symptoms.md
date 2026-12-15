# Lighting symptoms, A/B capture, contract tests

Load this when a look complaint has a named field, or when validating a
`applyRaceSettings` / knob edit.

## lightState() fields → pipeline

```js
__apex.lightState()
// {   (subset — the full field list is in docs/DEBUG-HOOKS.md §lightState)
//   ambientSky:    [r,g,b]   → uAmbSky
//   ambientGround: [r,g,b]   → uAmbGround
//   sunColor:      [r,g,b]   → directional sun
//   exposure:      number    → the time-of-day base (G.frame.exposure); the EXPOSURE knob (exposureMul) is applied
//                             later at present time, so this field never shows an exposureMul edit: read lightTune()
//   numLights:     number    → G.frame.lights only (point lights); NOT per-chunk lamps
//   perChunkLights, bakedLights, perChunkHeld, tlxLampGrid → the per-chunk / baked lamp path
//   sunY:          number    → sin(elevation); 1 = zenith
//   builtNight:    bool      → meshes built for night
//   trackNight:    bool      → track's own night-default flag
//   floodEmit:     number    → mast emissive intensity
// }
```

`tools/shot/apex-capture.mjs` and `apex-eval` without `--vm` launch Chromium (parent only; SKILL.md Gotchas).
`--vm` builds lamps but renders no frame: `bakedLights`/`lampPosts`/`builtNight` are real there, while
`numLights` 0, `meanLampRGB`/`meanPerChunkRGB` null and `perChunkLights` 0 are not evidence (browser-only).

```sh
node tools/shot/apex-eval.mjs vegas "a.lightState()" --vm
node tools/shot/apex-eval.mjs monaco "a.lightState()" --vm
```

Monza has `night:false` — prefer vegas/singapore for night probes (night command: SKILL.md Workflow
step 2). `numLights` 0 on a dark track: read `perChunkLights`/`bakedLights`/`tlxLampGrid` too, then
the floodlight row below.

## Before/after a code change

```sh
node tools/shot/apex-eval.mjs vegas "(a.setTimeOfDay('night'), a.lightState())" --raw --vm > artifacts/tmp/before.json
# edit applyRaceSettings (js/lighting/atmosphere.js) or a TUNE_DEFS default
# (no cache bump: .claude/rules/game-code.md cache busting); then:
node tools/shot/apex-eval.mjs vegas "(a.setTimeOfDay('night'), a.lightState())" --raw --vm > artifacts/tmp/after.json
diff artifacts/tmp/before.json artifacts/tmp/after.json
```

Visual same-corner A/B:

```sh
node tools/shot/apex-capture.mjs cameras monza scratch/captures/apex-capture/lighting-before
node tools/shot/apex-capture.mjs cameras monza scratch/captures/apex-capture/lighting-after
```

Or in a Playwright page: `setTimeOfDay("night")`, wait ~1400 ms for the dark
rebuild, `orbit(0.15, 45, 20, 60)`, then `await __apex.awaitPresent()` and capture via
`screenshotPresentedCanvas()` from `tools/shot/probe-page.mjs` (or
`screenshotGameCanvas()`); GLX/TLX software output may be `#game-soft`.
A timing sleep alone does not prove presented pixels.

## Symptom → field → knob

| Symptom | Field | Likely fix |
|---|---|---|
| Floodlights not firing | `numLights === 0` AND `perChunkLights`/`bakedLights` 0 on a dark track | No `def.night` guard in `buildTrackLights` (every circuit gets lamps). The gate is `isFloodActiveSession()` (game.js: tod night/dusk/dawn, or `default` + `def.night`) `\|\| LT.floodDay > 0` (`js/lighting/atmosphere.js`); `raceTimeOfDay` must be set BEFORE `applyRaceSettings`. On TLX after a night→day race, read `lightState().tlxLampGrid`: the previous track's lamp cells can stay pinned. |
| Floodlights dim at dusk/dawn | `numLights` > 0 but pools weak | Dusk/dawn level scales `lampLevel` by `twilightFloor`/`twilightRamp` against `sunY` (game.js); a shipped `"<track>\|dusk\|<wx>"` row with low `lampLevel` or `twilightFloor` reads as off. Caps: `lampCull`, `lampDensity`, `lampBake`. `slider-effect.mjs --group LAMPS` lists them (no browser) |
| Floodlight masts invisible | `floodEmit === 0` | `floodEmit()` in `js/lighting/atmosphere.js` (LT.floodEmitMul × 0.78 at night); `lightTune({floodEmitMul})`. Under `--vm` no frame renders, so `perChunkLights: 0` / `perChunkHeld: "day"` there is not evidence |
| Dawn sun too high | `sunY` close to 1.0 (at night `sunY` tracks the moon) | `lightTune({sunElev: -N})`; structural default in `applyRaceSettings` |
| Washed out / bloom too strong | `exposure` / bloom knobs hot | `lightTune({exposureMul, bloomMul, threshOff, bloomKnee})`; check shipped presets |
| Night looks like day / washed out (milky, lifted blacks) | `ambientSky/Ground` high, `exposure` up | Resolve the track row and the shared `"*\|night\|<wx>"` stamp (`resolve-knob.mjs <track> night <wx> --changed`). Knob order: `nightAmbLift` first ("how dark is night" master, applied before `ambientMul`; higher = a lifted night), then `ambientMul`, `mistDensity`/`fogDensityMul`, `bloomMul`/`bloomKnee`, `cityGlowMul`/`cityGlowTint`, `exposureMul`. `node tools/lighting/slider-effect.mjs --gate night` lists the night knobs (no browser) |
| Wet road too shiny, too dark or a mirror | wet-road knobs, not weather physics | Track rows pin `ssrWetMul` (mirror strength), `wetDark` (wet darkening) and `roadRough` (tarmac roughness): `resolve-knob.mjs <track> <tod> <wx> ssrWetMul,wetDark,roadRough`. A/B with `lightTune({wetness: 0.8})` pinned so the road is wet; never bake `wetness` (merge-proposals refuses it). Dry sheen: `ssrDryNight`/`ssrDryDay`. Rain/spray amount is weather → race-weekend |
| Ambient wash | `ambientGround` too bright | `lightTune({ambientMul})`; night branch caps ambient |
| Lamps too bright / dim | pool blow-out or dark valleys | `lightTune({lampLevel, poolEnergy, bleedMul})` |
| Sun/moon too warm/cold | `sunColor` skew | `lightTune({sunTemp: ±N})` — key light only; range in `TUNE_DEFS` |
| Shadow/ambient too warm/cold | hemisphere skew | `lightTune({ambTemp: ±N})` — independent of `sunTemp` |
| Lamps the wrong colour | lamp tint fights the scene | `lightTune({lampTemp: ±N})` over `LAMP_KINDS` |
| Night skyglow wrong hue | city dome + bloom-adjacent ambient | `lightTune({cityGlowWarm: ±N})`; 0 = per-theme tint |
| Fog too warm/cold | distance-haze tint | `lightTune({fogTint: ±N})` |
| Overall image cast | final grade, not scene lights | `lightTune({tint: ±N})` — do not use this to fix a lamp or sun |

A shipped stacking example: `LightPresets["*|dawn|dry"]` in `js/lighting/presets.js`
stamps the fleet's dawn knobs together; `"jeddah|dawn|dry"` keeps only its exceptions.

## Contract tests

Day/night **light counts and exposure**: `tests/specs/lighting-ab.spec.js`, in the CI `gfx` group
(SKILL.md Workflow step 8).

`tests/specs/lighting-tuner-grade.spec.js` is **IMAGE & COLOUR UI grading
only** — it does not check `numLights` or day/night ambient. After any
`applyRaceSettings` edit, `lighting-ab` is the one that catches lighting the
night scene like day.
