---
name: f1-lighting-tuner
description: "Use when tuning Apex 26 exposure, fog or floodlights."
---

# Lighting tuner

Read `.claude/skills/lighting-tuner/SKILL.md` and [host rules](../f1-dev-tools/references/host.md). Verify `apex_status`, revision and `apex_eval` before hosted work. Use one browser owner.

Pin track, time, weather, backend, camera and exposure. Use a disposable VM to inspect a.lightState() after setting time of day. Check the selected preset row, including wet versus dry, before changing values.

Compare matched rendered captures across day, dusk and night. Check sky, road and car separately for clipped highlights and lost shadow detail. Report actual backend, preset and changed values. VM state alone cannot establish brightness.
