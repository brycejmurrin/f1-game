---
name: f1-race-weekend
description: "Use when checking Apex 26 tyre rules, pits or qualifying."
---

# Race weekend

Read `.claude/skills/race-weekend/SKILL.md` and [host rules](../f1-dev-tools/references/host.md). Verify `apex_status`, revision and `apex_agent` before hosted work. Use one browser owner.

Record race length, weather, start compound, fitted sets, stops and finish state. Separate the rules outcome from the HUD.

1. Compound dispute: inspect TWO_COMPOUND_MIN_LAPS (js/race/pit-strategy.js). Run node tools/check/compound-rule-probe.mjs --track monza --laps 8 --fit hard --json. Contrast one compound (DSQ) and --laps 5 (below the threshold, rule off). Read player: AI cars are DSQ by design (finishRace classifies them without laps).
2. Compare finish log and classification; a suspended race can carry a time penalty instead of DSQ. Qualifying calibration: node tools/check/quali-calibrate.mjs --verify monza; preserve generated data.
3. Report the rule, event sequence and expected vs observed result. Caution deployment → f1-race-incidents-control.
