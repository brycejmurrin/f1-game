---
name: f1-input-controls
description: "Use when diagnosing touch steering, tilt, gamepad drift, dead zones or stuck buttons in Apex 26."
---

# Input controls

Read `.claude/skills/input-controls/SKILL.md` in the checkout. Follow [host guidance](../f1-dev-tools/SKILL.md). Check `apex_status`, revision and `apex_eval` support before hosted work. Keep one browser owner.

Pin device, orientation, assists and input source. Capture __apex.inputState() at rest, press, release and cancellation. Analyze a saved sample with node tools/shot/steer-triage.mjs --from <file>.

Compare raw input, winning source and filtered command. Exercise focus loss, pointer cancellation and re-entry. Confirm neutral steering after release. Route pairing failures to f1-multiplayer-debug and handling after correct input to f1-tune-physics. Mark physical device coverage explicitly.
