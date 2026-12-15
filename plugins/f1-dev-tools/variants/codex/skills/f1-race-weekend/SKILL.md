---
name: f1-race-weekend
description: "Use when checking Apex 26 tyre rules, pits or qualifying."
---

# Race weekend

Read `.claude/skills/race-weekend/SKILL.md` and [host rules](../f1-dev-tools/references/host.md). Verify `apex_status`, revision and `apex_agent` before hosted work. Use one browser owner.

Record race length, weather changes, start compound, fitted sets, stops and finish state. Separate the rules outcome from the HUD display.

1. For a compound dispute inspect TWO_COMPOUND_MIN_LAPS in js/race/pit-strategy.js. Run node tools/check/compound-rule-probe.mjs --track monza --laps 8 --fit hard --json. Contrast one compound (DSQ) and --laps 5 (under the threshold, rule off). Read player: the AI cars are DSQ by design, since finishRace classifies them without laps.
2. Compare the finish log and classification. A suspended race can carry a time penalty instead of disqualification. For qualifying calibration use node tools/check/quali-calibrate.mjs --verify monza and preserve generated data.
3. Report the applicable rule, event sequence and expected versus observed result. Route caution deployment to f1-race-incidents-control.
