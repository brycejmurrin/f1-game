---
name: f1-audio-debug
description: "Use when diagnosing silent audio, engine pitch, music, mute or SFX volume in Apex 26."
---

# Audio debug

Read `.claude/skills/audio-debug/SKILL.md` in the checkout. Follow [host guidance](../f1-dev-tools/SKILL.md). Check `apex_status`, revision and `apex_status` support before hosted work. Keep one browser owner.

Record platform, first user gesture, AudioContext state and the title screen master switch. Isolate SFX and music independently with the other bus muted. Check sample loads in assets/sfx/ and synth fallback in js/audio/engine.js.

Compare cold launch, post-tap and resume. For pitch compare identical RPM and gear. Report bus state, failed requests and whether anyone actually heard output. A running audio context cannot establish audible playback.
