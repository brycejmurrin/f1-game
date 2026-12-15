# Career-mode workflow — active-save gate, weekend flow, settlement, common mistakes

## Workflow / Implementation

1. **Read `career.flavour` first** (`__apex.careerState().flavour`: `driver` or `myteam`; sponsor and research traces: [traces.md](traces.md)), then decide whether the save is active.
   - Boot may load a save so the title screen can offer career modes.
   - Gameplay changes must use `Career.inCareer()` or the `G` facade's career
     flow, not merely the presence of saved data.
   - If a Grand Prix inherits career team development or garage parts, this is
     the first invariant to audit.

2. **Keep the two axes distinct.**
   - `flow` says why the run exists (`gp`, `season`, `career`).
   - `session` says what is happening now (`race`, `tt`, `quali`).
   - A career qualifying lap is `flow === "career"` and
     `session === "quali"`; do not flatten that into one enum.

3. **Respect slot ownership.**
   - A career's own `flavour` decides whether it lives in `driver` or `myteam`
     slots.
   - Switching slots saves the career being left first.
   - Slot index alone is not an address; always carry flavour plus index.
   - Do not resurrect legacy keys except through the migration ladder.

4. **Model career weekends through existing race surfaces.**
   - Qualifying is a session layered on the time-trial path.
   - Reliability/DNFs are planned at race staging and inspected with
     `retirements()` (the plan itself → skill race-incidents-control; this
     skill owns what the DNF does to points and money).
   - Career points reuse the same season shape so results, standings, and HUD
     remain shared.

5. **Keep economy changes tied to the catalog.**
   - Credits are in the same unit as `Parts.CATALOG` costs.
   - Research unlocks ownership permanently; fitting is constrained by budget
     cap and owned parts.
   - Measure what one or more seasons can buy with `tools/car/career-economy.mjs --vm`
     (Node VM; add `--teams id,custom` to narrow) instead of reasoning from raw
     credit totals. Without `--vm` it boots Chromium: session only (AGENTS.md rule 10).

6. **Preserve determinism.**
   - Career draws use stateless `Career.rnd(...parts)`.
   - Do not use `Date.now`, `Math.random`, or the physics `simRnd` stream for
     career markets, objectives, development, or reliability plans.
   - If you must add a draw, include stable varying parts in the key.
   - `tests/unit/career-determinism.test.mjs` fails on any `simRnd` or a new
     `Math.random()` in `js/career/*.js` outside its allowlist of non-draw sites.

7. **Verify through hooks before UI assertions.** Rules and money run node-only:
   `node tools/shot/apex-eval.mjs <track> '<expr>' --vm`, where `<track>` is the loaded
   grid `careerSim()` needs (no hub staging; start with `a.career({flavour, seed:<n>})`
   so runs compare like with like; repro line in SKILL.md §Commands). Browser steps
   (hub/HUD UI, at the iPhone 15 window in AGENTS.md §Critical conventions) are session
   only; a subagent reports them unverified.
   - Start with `careerState()`, `careerSlots()`, `careerSim()`, and
     `qualiSim()` to prove the rule.
   - In the browser, `careerSim()` needs the hub to stage a track/grid first; in the
     VM the player car is the boot grid's (finishing positions are not the career team's).
   - Garage locked rows: `#cs-options .cs-opt.locked`, or assert owned parts vs
     `Parts.CATALOG` via `__apex.career().owned` / `Career.owned(teamId)` (a Set).
   - The UI flow is pinned by `tests/specs/career.spec.js` / `tests/specs/quali.spec.js`; CI runs them
     (group `modes`, requested on the pushed branch) — SKILL.md §Commands.

8. **A NEW career module** follows the new-file checklist in `.claude/rules/game-code.md`
   (manifest entry + `gen-shell.mjs`); editing an existing file leaves the shell alone.

9. **Sprint / quali format inside a career.** The weekend FORMAT is season-only (`fmtActive()`: `flow === "season"`;
   `setFlow()` in `js/game.js` calls `SeasonCal.engage(flow)`), so every `SeasonCal` format accessor is neutral in a career.
   A sprint appearing in a career means a gate was widened; restore the gate, because giving career a format is a feature,
   not a fix. Gate table: [season-screen.md](season-screen.md) §Two gates. Pins in `tests/unit/season-cal.test.mjs`:
   `the calendar is the player's in season AND in gp, but never in career`,
   `format accessors are neutral outside a season, whatever the config holds`,
   `a retired fastest-lap setter earns nothing, and a career never pays the point`.

## Common Mistakes

- Confusing **research facility** with **fitted budget cap**: facility =
  `facilityDiscount()` on research cost; cap = `Career.budget()` /
  `budgetLvl` (separate ladder; `Career.upgradeBudget()` in `js/career/career.js`). When the user says
  "budget cap wrong after facility upgrade", check this split first — upgrading
  the facility does not raise the cap.
- Treating "save exists" as "career rules are active", leaking development or
  owned parts into Grand Prix.
- Persisting career standings with standalone season storage instead of
  `Career.save()`.
- Addressing slots by number only and overwriting the other flavour's career.
- Putting MY TEAM state (roster/wages) into DRIVER careers or assuming DRIVER
  teams own the custom team.
- Consuming `simRnd` inside career code and shifting seeded race results.
- Adding absolute driver/team values to saves instead of deltas over shipped
  teams/ratings.
- Simulating economy with approximations when `careerSim()` exercises the real
  settlement path.
- In the browser, calling `careerSim()`/`qualiSim()` before the hub staged a track/grid;
  in the VM, reading finishing positions off a grid never re-gridded with the career team.
- Reading `careerState().owned` as part ids — it is a count; use
  `__apex.career().owned` for the list (`Career.owned(teamId)` is the fittable Set).
- Verifying `sponsorPay` or `careerState().sponsor` as "just paid": see Sponsor payout in [traces.md](traces.md).
