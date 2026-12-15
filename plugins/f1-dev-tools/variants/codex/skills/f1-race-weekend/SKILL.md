---
name: f1-race-weekend
description: "Use when asked to investigate tyre compounds, pit strategy, qualifying, weather, sporting penalties and race results in Apex 26 (brycejmurrin/f1-game)."
---

# Race weekend

Read `.claude/skills/race-weekend/SKILL.md` in the checkout. Follow [host guidance](../f1-dev-tools/SKILL.md). Check `apex_status`, revision and `apex_agent` support before hosted work. Keep one browser owner.

Record race length, weather changes, start compound, fitted sets, stops and finish state. Separate the rules outcome from the HUD display.

1. For a compound dispute inspect TWO_COMPOUND_MIN_LAPS in js/race/pit-strategy.js. Run node tools/check/compound-rule-probe.mjs --track monza --laps 8 --fit hard --json. Contrast one compound (DSQ) and --laps 5 (under the threshold, rule off). Read player: the AI cars are DSQ by design, since finishRace classifies them without laps.
2. Compare the finish log and classification. A suspended race can carry a time penalty instead of disqualification. For qualifying calibration use node tools/check/quali-calibrate.mjs --verify monza and preserve generated data.
3. Report the applicable rule, event sequence and expected versus observed result. Route caution deployment to f1-race-incidents-control.
