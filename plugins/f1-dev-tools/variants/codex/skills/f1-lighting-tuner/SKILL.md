---
name: f1-lighting-tuner
description: "Use when adjusting exposure, time of day, fog, floodlights or LightPresets in Apex 26."
---

# Lighting tuner

Read `.claude/skills/lighting-tuner/SKILL.md` in the checkout. Follow [host guidance](../f1-dev-tools/SKILL.md). Check `apex_status`, revision and `apex_eval` support before hosted work. Keep one browser owner.

Pin track, time, weather, backend, camera and exposure. Use a disposable VM to inspect a.lightState() after setting time of day. Check the selected preset row, including wet versus dry, before changing values.

Compare matched rendered captures across day, dusk and night. Check sky, road and car separately for clipped highlights and lost shadow detail. Report actual backend, preset and changed values. VM state alone cannot establish brightness.
