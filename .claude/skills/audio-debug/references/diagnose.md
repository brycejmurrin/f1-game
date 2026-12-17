# Audio layers, mute path, silence diagnosis

Load this when the engine is silent, pitch is flat, or a mute toggle did the
"wrong" bus.

## Contents
- Layers
- In-race mute (not `#soundbtn`)
- Pitch curve
- Diagnosing silence or flat pitch
- Gear-shift cue silent
- Music cuts out on pause / never resumes

## Layers

| Layer | What it does |
|---|---|
| Engine (sample core) | `assets/sfx/f1_engine.mp3` looped and pitched via `playbackRate` (`f1_rev.mp3` was never loaded and was deleted 2026-11-10) |
| Engine (synth fallback) | Three detuned oscillators (saw×2 + square) through a speed-tracking lowpass until samples decode |
| Pitch curve | `baseRate()` in `engine.js` (`RATE_IDLE`/`RATE_SPAN` scaled by the tune's `idle`/`revRange`, rev bent by `curve`), then × boost pitch, `rateTrim`, `pitch` and `revFlare` |
| Pitch, per gear | Sample core: no gear term, one rev = one note in every gear (the synth fallback follows rev alone too: `synthHz` in `js/audio/engine.js`, 95 Hz idle + rev × 700 Hz, × the tune's `idle`/`revRange`). `rev` = `rpmFor(gear, speed)` normalised, 1 at the top of each gear; `GameAudio.rate()` reads it |
| Gravel | Sine at the crank rate into `engGain.gain`; depth falls with rev, × GRAVEL trim; `probe.gravelDepth()` / `probe.gravelHz()` |
| Rev limiter | Square LFO into `engGain.gain` near the rev ceiling, and into the core's detune for the pitch sag; DEPTH / RATE / PITCH SAG trims; `probe.limiterDepth()` / `probe.limiterHz()` / `probe.limiterCents()` |
| Limiter, top gear | The cut is a short burst fading to a steady note (`probe.limiterHeld()` is the clock) — a car pinned at top speed has no gear to shift into. Below top gear it never fades |
| Turbo whine + wastegate | Sine tracking rev; a falling hiss once per lift after a spell under load (`probe.wastegateState()`) |
| MGU-K harvest / ERS deploy | Filtered noise when decelerating (HARVEST trim) / soft sine while deploying + the low-register deploy whoosh (BOOST level) and a rev lift under deploy (BOOST rev lift) |
| Brakes | Bandpass noise, gain = deceleration × speed; `probe.brakeLevel()` |
| Gear shift | Saw crack + click × SHIFT trim (`probe.shiftState()`; silent cue: below); the rev-cut duck is the engine's. A DOWNSHIFT also blips `revFlare` (a brief rate lift); an upshift does not |
| Overrun | Irregular crackle one-shots on a trailing throttle (`probe.overrunState()`) |
| Wind / tyre screech / sub | Speed² bandpass noise / slip-driven bandpass noise / sine an octave under `f0` |
| Collision thud | White-noise burst scaled to impact `dv` |
| Rivals / space | Panned, Doppler-shifted voice pool / generated-IR convolver per venue (desktop only) |
| Team radio FX | `radioSting(channel, seconds)`: click, band-limited hiss bed, squelch tail. Fired by `showAnnounce` (race/count only); `coach` is silent by design |
| Team radio level | `setRadioFx` / `radioFxLevel()`, store key `"radioFx"` (`panel.js`). NOT a filter on the voice — speechSynthesis has no node in this graph and no browser exposes its output |
| Music | `startMusic()` / `stopMusic()` over `assets/music/`. Desktop decodes to PCM (small decode cache); a phone STREAMS one `<audio>` into `musicGain` (`streamMusic()`, `soundtrack.js`) |
| Music streaming A/B | `localStorage apex26.musicStream` `"1"`/`"0"` forces the path; `sw.js` leaves `Range` music requests to the network (Safari needs 206) |

Every tune knob is a constant multiplier, never a function of rev: pitch stays
monotonic in rev by construction. `__apex.audio()` / `audioTune()` are the
hooks; `tests/unit/audio-tune.test.mjs` sweeps every profile and slider end.

Signal path: engine/SFX → `sfxBus` → `master` → destination; music →
`musicGain` → `master`.

## In-race mute (not `#soundbtn`)

During a race `#soundbtn` is **hidden**. Open pause → MUSIC & SOUND
(`#pm-audio` opens `#audioset`):

| Control | DOM ids | Effect |
|---|---|---|
| Music ON/OFF | `#as-music-sel` (+ `#as-music-prev` / `-next`) | `setMusicEnabled` — soundtrack only |
| SFX ON/OFF | `#as-sound-sel` (+ `#as-sound-prev` / `-next`) | `setSfxEnabled` — engine + effects only |
| Volumes | `#as-mvol` / `#as-svol` | `setMusicVolume` / `setSfxVolume` |
| Radio FX | `#as-rfx` | `setRadioFx` — sfx bus, so it is independent of the TEAM RADIO voice switch |

Music OFF leaves the engine humming on the sfx bus (SKILL.md table); that is correct.

`setPaused(true)` / resume: see §Music cuts out on pause.

## Pitch curve

Search `js/audio/engine.js` for `setEngine(rev01, boost01, offroad, speed01,
gear)`. The sample core sets `playbackRate`; the synth fallback sets
oscillator frequencies. After an edit, reload — WebAudio does not hot-reload
([shell/cache](../../check-changes/references/bump.md): `?v=dev`, no bump). Confirm with `GameAudio.rate()` at the
same speed. A player-side complaint about the SHAPE of the curve (idle too
high, top not high enough) is a tune question first: `__apex.audioTune({ idle,
revRange, curve, pitch })` (ranges: `__apex.audio().range`) covers a wide spread before any code changes.

## Diagnosing silence or flat pitch

0. `GameAudio._stub` FIRST: `true` means the lazy audio bundle (`LAZY_AUDIO`)
   has not landed and every call hits `js/audio/stub.js`, which has no
   `enabled()` or `debug()` (steps 1-2 throw `TypeError`); go to step 3.
1. `GameAudio.enabled()` — if `false`, `setEnabled(true)`. If only the engine
   is missing while music plays, `setSfxEnabled(true)`.
2. `GameAudio.debug().samplesReady` — if `false`, MP3s have not decoded
   (network/CORS, or CC0 files absent); synth fallback should be active.
   `usingSamples` says which core is running.
3. Suspended AudioContext (silent on iPhone after the first tap; a stub from
   step 0 lands here too). The unlock is `audioGestureUnlock` in `js/core/lazy-bundles.js`: capture
   listeners on `AUDIO_GESTURES` (the activation-triggering events; read the
   array — `pointerdown` for touch and `touchstart` are not activation events).
   Each trusted gesture kicks `ensureAudio()` and, once the real bundle is in
   and `G.soundOn`, calls `GameAudio.init()` INSIDE the gesture until
   `GameAudio.context().state === "running"`, then disarms. A title tap whose
   `touchend` lands before the bundle evaluates leaves the context suspended:
   the bundle's own `init()` (restoreOnEngine, gated on
   `navigator.userActivation.hasBeenActive`) runs outside a gesture, so only the
   NEXT tap unlocks it — that is the first-tap-silent shape. The
   `resumeIfNeeded` listeners (`engine-ctx.js`) only recover a
   context that already exists (iOS lock / interruption). After the first tap
   read `GameAudio._stub`, `GameAudio.context().state` and
   `navigator.userActivation.hasBeenActive` (phone profile, 852×393 touch).
   Script-dispatched events are untrusted and never unlock. Handlers doubled
   after a failed bundle load point at the bundle's `onAudioReady` path, not at
   `engine.js`. Node check after an unlock or stub edit:
   `node --test tests/unit/activation-gesture-table.test.mjs tests/unit/audio-stub-parity.test.mjs tests/unit/audio-ctx-lifecycle.test.mjs tests/unit/audio-session-interrupt.test.mjs tests/unit/audio-rebuild-contract.test.mjs`.
4. Chrome DevTools → **Web Audio** — confirm oscillators / buffer sources
   reach the destination.
5. `__apex.timing().raceT` should be increasing. A frozen sim means
   `setEngine()` never runs and pitch stays at the last value.
6. Flat only at top speed: that is `rev` pinned at 1 (`rpmFor` in
   `js/race/pace-math.js` caps just past `MAX_RPM`; `IDLE_RPM` / `MAX_RPM` in
   `js/physics/consts.js`; `revFrac` is clamped in
   `js/game.js` just before the `GameAudio.setEngine` call), not a bug in the curve. The limiter
   fade in top gear is in the Layers table. Read
   `GameAudio.rate()` (or `__apex.audio().rate`) at two speeds in top gear:
   equal = pinned by design. `GameAudio` is not loaded in the Node VM (`apex_eval {vm:true}`, `apex-eval --vm`): these reads are browser-only. To
   widen the top, raise `__apex.audioTune({ revRange })` or bend `curve`.

## Gear-shift cue silent

Trigger path (all `GameAudio.shift(up)`; none in physics):
Search `GameAudio.shift` in `js/game.js`: manual-gear branches and the auto
`naturalGear(speed)` comparison against `c.gear`. Each needs
`soundOn && c.local` (+ `c.human` and `state === "race"` on the auto path, `js/game.js:5723`; the manual branch
sits inside `if (c.human)`), so AI field cars and a VS FRIEND rival shift silently by design. In `engine.js` `shift()` returns at once
unless `oneShotOk()`: `sfxOk()` (ctx exists, master AND sfx bus on) AND a
`"running"` context (one-shots are not queued on a suspended clock); there is
no layer switch for it. The remaining gate is the SHIFT trim (`#as-t-shift`; `0` =
silent gearbox; the rev-cut duck is separate and survives it).

Read it: `GameAudio.probe.shiftState()` → `{ fired, peak }` (not in `__apex.audio()`;
call it via `apex_eval` without `vm:true`, or DevTools). `fired` not rising on an upshift: first read
`GameAudio.debug().contextState` — not `"running"` = a suspended context, go to
§Diagnosing step 3; running = the trigger never reached `shift()` (check
`soundOn`, `c.local`, `c.human`, gear mode);
`fired` rising with `peak: 0` = SHIFT trim at 0; both fine = bus/mute, see
above. No browser needed for the unit check:
`node --test --test-name-pattern="SHIFT trim" tests/unit/audio-tune.test.mjs`
(fake AudioContext; asserts one crack per `shift(true)`, peak scales with the
trim, 0 is silent, duck survives). Green means `shift()` itself is sound, so
look at the callers.

"No blip" has two readings. An UPSHIFT only ducks the engine (`shiftDuck`) and
cracks; the heel-and-toe pitch flare (`revFlare`) is DOWNSHIFT-only (`shift(false)`),
so a missing blip on an upshift is by design. For a missing downshift blip check
`probe.shiftState().fired` rises, then that the engine is running (`debug().engineOn`;
`shift()` sets the flare only when `engineOn`). The flare (Layers table) lifts both cores by the same 5 % at full flare
(sample `playbackRate` and synth `synthHz`), so "on synth" never explains a
missing blip; `GameAudio.carSfx().revFlare` reads it. It is not scaled by the SHIFT trim
(a trim of 0 silences the crack, not the flare).

## Music cuts out on pause / never resumes

Pausing does NOT stop music: `setPaused(true)` (`js/game.js`) stops the engine,
skid, rain and the radio voice, never music; the soundtrack keeps playing under the pause card. Music stops
for exactly these reasons, so find which one applies:

1. Hidden tab / lock (`onVisibility`, `engine.js` + `engine-ctx.js`): `stopMusic()` + `ctx.suspend()`,
   remembering `resumeMusic`; show → `resumeIfNeeded()` then `startMusic(lastTrackIdx)`.
   A hidden tab also calls `setPaused(true)` (game.js `document.hidden`), so this
   reads as "paused → music died". A missing `contextState: "running"` after show
   in `GameAudio.debug()` = the resume never ran (iOS interrupted; `onInterrupted`).
2. `setMusicEnabled(false)` / MUSIC OFF in `#audioset` (persisted; `startMusic` returns early).
3. Every track failed to decode (or, streaming, raised a media `error`) → `musicLoadFailed` stops the list (`audio-recovery.test.mjs`).
   A refused stream `play()` (`NotAllowedError`, iOS with no gesture) warns and retries on the next `startMusic`.
4. Resume with SOUND off: `setPaused(false)` restarts music only when `soundOn`.
5. Not a cut-out: the engine duck (`musicGain` lowered with rev, `duckTgt` in `soundtrack.js`, released by
   `stopEngine`) and the radio duck (`setRadioDuck`, while a line is on air) only LOWER it.
   A music level stuck low after pause = `radioDuck` never released (`voice-pack` / `radio-voice` callers).

There is no "music is playing" getter: read `GameAudio.debug().contextState` plus
DevTools → Web Audio (browser). Node level: `node --test tests/unit/audio-recovery.test.mjs`
pins the failed-decode advance, no `resume()` in a hidden tab, the game.js resume wiring
(`setPaused` starts music again), the hide→show restart (`hiding resumes a track from its position…`,
`a quick hide -> show does not rebuild…`) and the per-source radio duck (`music duck is held per source…`).
The engine duck level has no unit pin; add one to that file's stub-ctx `boot()`.
