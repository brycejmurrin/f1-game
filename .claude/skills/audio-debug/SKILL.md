---
name: audio-debug
description: "Use when iPhone is silent after a tap, engine pitch is wrong, gear-shift, radio, announcer, other sounds or music break, or mute or volume sticks. Not for: shake → f1-animation-cameras; mp3 caching → pwa-cache-service-worker; music menu → ui-menu-a11y."
---

# Debug and tune the audio engine

WebAudio synth in `js/audio/engine.js` (`GameAudio`). Sample core (`assets/sfx/f1_engine.mp3`,
licence unknown per `assets/sfx/CREDITS.txt`) plus synth fallback. Three **independent** toggles under one
master:

| Bus | API | Carries |
|---|---|---|
| **Master** | `GameAudio.setEnabled(b)` / game.js `G.soundOn` | Both — `#soundbtn` on the **title screen only** |
| **SFX** | `GameAudio.setSfxEnabled(b)` / store key `"sfx"` (a `panel.js` local mirrors it) | Engine, skids, rain, UI ticks, gear pops |
| **Music** | `GameAudio.setMusicEnabled(b)` / `musicEnabled` | Soundtrack |

Muting music does **not** silence the engine — it sits on the sfx bus.

## Quick inspection

These run in a live page: main session via skill `mcp-probe` (or `apex_eval`); in a subagent report them as not run (AGENTS.md rule 10).

```js
GameAudio._stub                     // true = LAZY_AUDIO not landed: every call is a stub, no enabled()/debug() (diagnose.md step 0)
GameAudio.context()?.state          // "running" | "suspended" — the live AudioContext (null before init)
GameAudio.enabled()
GameAudio.setEnabled(true)          // master gain up
GameAudio.setSfxEnabled(false)      // engine/SFX off; music can stay
GameAudio.setMusicEnabled(false)    // soundtrack off; engine keeps humming
GameAudio.debug()                   // contextState, samplesReady, usingSamples, engineOn, loop
GameAudio.rate()                    // idle-sample playbackRate (0 if synth/off)
GameAudio.centroidHz()              // spectral centroid of live engine
```

```sh
node tools/ci/pick-tests.mjs js/audio/engine.js   # the groups an audio edit needs (the PR runs them)
node --test tests/unit/audio-tune.test.mjs        # one Node file locally; CI runs the whole `npm run test:audio-unit`
```

The browser specs (`tests/specs/audio-smoke.spec.js`, `engine-audio-offline.spec.js`, `music-library.spec.js`) run
on CI only (AGENTS.md rule 5), and `tools/check/audio-test.cjs` (Chromium pitch probe) is not a pre-push step;
`audio-tune.test.mjs` pins its invariants in Node. Shell/cache after an edit: **check-changes**.

**Context rebuild** (`engine-ctx.js` `rebuildCtx`): a failed resume or a device
change rebuilds the AudioContext; device-driven rebuilds are debounced and
capped (`DEVICE_REBUILD_MAX` per `DEVICE_REBUILD_WINDOW_MS`, same file) so an
iOS context that refuses to unlock cannot loop. Services read the context
through functions, so a rebuild never leaves one on the old context; a sound
that dies after a device switch is this path.

## Which `js/audio/` file

| File | Owns |
|---|---|
| `engine-ctx.js` | `GameAudioCtx`: AudioContext create/init, gesture listeners, resume, iOS interruption, device and context rebuild |
| `engine.js` | `GameAudio`: buses, engine voice, limiter, gear-shift cue `GameAudio.shift(up)` (callers: `js/game.js` manual up/down shifts and the auto-gear change in the car update, local car only — apex-lsp `lsp {op:"references", symbol:"GameAudio.shift", path:"js/game.js"}`; unscoped, the stub's no-op exports bury the 3 callers) |
| `car-sfx.js` | `CarSfx`: player contact levels (scrub/lock/surface/pitLim) for `setCarSfx` + pit-stop wheel guns — NOT gear audio |
| `soundtrack.js` / `music-lib.js` / `music-db.js` / `spotify.js` + `spotify-auth.js` | playlist, decode caches, ducking / player's own files (IndexedDB) / optional Spotify backend + its sign-in (token, PKCE) |
| `panel.js` / `panel-tone.js` / `race-mix-audition.js` | MUSIC & SOUND mixer page (switches, sliders, source row) / its bounded sample button |
| `ers-layer.js` / `rivals.js` / `crowd.js` / `kerb-rumble.js` | MGU-K and boost layer / field around you / crowd bed / `KerbRumble` kerb thump (sfx bus) |
| `driving-cues.js` / `cues.js` / `battle-earcon.js` | assist-gated brake tone + corner calls / their one-shot cue core / gap motifs |
| `radio-*.js`, `voice-pack.js`, `announcer*.js`, `mix-duck.js` | team radio speech and FX, recorded clips, pre-race announcer, the radio duck |
| `signal.js` / `tone-model.js` / `stub.js` | sample analysis and SFX primitives / manufacturer timbre presets / pre-load stubs (LAZY_AUDIO) |
| `venue.js` / `audio-session-policy.js` | circuit reverb / iOS `audioSession.type` (mix with other apps vs silent switch) |

## Load on demand

Read [references/diagnose.md](references/diagnose.md) when the game is silent, pitch or a layer sounds wrong, a gear
cue or music cuts out, or a mute lands on the wrong bus. Silent on iPhone / first tap: the unlock is
`audioGestureUnlock` + `AUDIO_GESTURES` in `js/core/lazy-bundles.js`, not the context listeners in `engine-ctx.js`
(§Diagnosing step 3). It also holds the layer table, the in-race `#audioset` ids and the pitch curve.
