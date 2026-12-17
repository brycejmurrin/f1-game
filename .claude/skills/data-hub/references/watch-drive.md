# WATCH & DRIVE (`id: "race"`, `js/data/real-race-tab.js`, `loadRealRace`)

The loader builds one Grand Prix's timing into the script `js/race/real-race.js` replays (grid, per-lap pace, stops,
flags, retirements, rain, passes) and shows the race LAP BY LAP (`raceBook` / `lapBoard`, both pure, in
`js/data/real-race-script.js`) with a JUMP IN and a WATCH on every lap. For WATCH / HIGHLIGHTS it loads the real
positions (`fetchTraces` in `real-race-fetch.js`: OpenF1 `/location` per car, stored in IndexedDB); `js/race/real-replay.js`
poses the field from them.

It hands the script to `RealRace.launch(script, {seat, laps, startLap})`, the one call from `js/data/` into the game.
A script is cached only when `complete` (a winner classified, every lap in), so an early session never pins a partial race.
Its picker follows the year/GP/SESSION picker (`SESSION_TABS`), and `showTab` / `close()` drop `state.race`, so a tab
node is never reused across pickers.

Design and the pace loop: `docs/notes/REAL-RACE-2026-09-27.md`.

Tests (node, seconds):

```sh
node --test tests/unit/{real-race,real-race-script,real-race-lazy,real-race-tab-no-race,real-race-tab-gap-refresh,data-replay-improvements}.test.mjs
```

The browser proof is `tests/specs/real-race.spec.js` in the `modes` group (`tests/groups.json` `test:modes`), run by
the PR shard, never locally. `pick-tests.mjs` selects `modes` for any `js/data/real-race-*.js` edit (its
`real-race-[\w-]+\.js` rule), so the PR's tiers run it.
