# Career mode

Long-form progression on top of the race loop: a season is a chapter, not the
whole story. Two front-ends — **DRIVER CAREER** (you are a driver signed to a
team) and **MY TEAM** (you own the twelfth team) — share one core.

- **Rules and save:** `js/career/career.js` (global `Career`) — no DOM.
- **Reliability / DNFs:** `js/race/reliability.js` (global `Reliability`).
- **Screens:** `js/career/career-ui.js` (global `CareerScreen`) — `#career`, `#career-offers`; boot stub `CareerUI` in `js/career/career-ui-boot.js`.
- **Qualifying:** `js/race/quali-model.js` (global `Quali`) — the model: session timing, ordering, the persisted grid; `js/ui/quali-sheet.js` (global `QualiSheet`) — `#quali`, the sheet that paints `quali.rows()`.
- **Ratings:** `js/data/driver-ratings.js` (global `DriverRatings`).
- **Persistence + migration:** `GameStore.migrateCareer` / `SaveMigrate` in `js/career/save-migrate.js`.
- **Backup (export / import):** `js/career/career-backup.js` (global `CareerBackup`).
- **Styles:** `css/career.css`.

---

## The mode is two axes

`seasonMode` / `timeTrial` were two booleans. They are now **derived views** of two
independent axes in `js/game.js`:

```js
let flow = "gp";        // "gp" | "season" | "career"   — what the RUN is for
let session = "race";   // "race" | "tt" | "quali"      — what THIS session is
```

A career weekend qualifies and then races, so `career` and `quali` must both be
expressible at once — a single flat enum cannot say that. The split also lets
qualifying reuse the time-trial path instead of adding a game state.

`G.seasonMode` returns `isChampionship()` (`flow === "season" || flow === "career"`),
and `G.timeTrial` returns `isTimeTrial()` (`session === "tt"`). Every downstream module (`js/ui/results-sheet.js`, `js/ui/title-menu.js`,
`js/ui/hud.js`, `js/agent/agentview.js`) and the `__apex.info()` contract are unchanged. Because a
career genuinely *is* a championship, the standings screens work in career with no
career-specific branch.

**`setFlow(v)` is the only way `flow` is written.** It also calls
`Career.engage(v === "career")` — see the next section for why that matters.

Game states are unchanged: `menu | count | race | results`. (There is no `select`
or `seasonEnd` state; the select screen is `#select` unhidden while the state
stays `menu`, and the season-end panel is `results` with `#res-next` relabelled.)

## A loaded save is not an active career

The career save is read once at boot (`Career.load()`), before any screen; the
title button itself always reads CAREER MODES (see below). That
makes "a career exists" a different question from "career rules apply right now",
and conflating them is a real bug: a plain Grand Prix would inherit the career's
team development and its garage build.

So every **gameplay** accessor in `Career` is gated on `inCareer()` — `paceMult`,
`teamStats`, `driverOverride`, `devFor`, `owned`, `settleRound`. Save/UI accessors
(`data`, `state`, `start`, `load`, `save`) are not. `tests/specs/career.spec.js` pins both
directions: development must not reach a Grand Prix, and must reach the career.

## The saves — `apex26.career.<flavour>.0` … `.2`

**Six saves in two sets**: three DRIVER-career slots and three MY TEAM slots, kept
apart so the two modes can never compete for room. `apex26.careerSlot` names the
live one as `"flavour:index"`.

Separate **sets** rather than six shared slots, because the two modes are different
games. A player twelve rounds into a MY TEAM should not have to weigh that against
trying a driver career, and *&ldquo;which of my three careers do I delete to make
room&rdquo;* is not a question either mode should be able to ask of the other.

Separate **keys** rather than one array, because localStorage rewrites the *whole*
value on every write: a single array would rewrite all six careers every time a
round settled, and a quota failure would cost six saves instead of one.

**A career's own flavour decides its set** — never the caller. `start({slot: 2})` on
a driver career fills DRIVER slot 2, and there is no argument that can put it in the
MY TEAM set. That invariant is what keeps the sets meaningful.

`Career.slots()` returns all six; `slots("myteam")` one set. The **live** slot is
summarised from the in-memory object, not from storage — a round settled but not yet
written would otherwise read as lost progress. `useSlot(flavour, i)` **saves the
career being left first**: `settleRound()` already persists, but a garage edit or an
accepted offer lives on the object until something calls `save()`, and switching away
is exactly when that would be lost.

### Career backup (export / import)

`SettingsExport` deliberately excludes saves. The broken-storage banner's
`exportRecovery` only appears when localStorage is already failing. The deliberate
backup path is `js/career/career-backup.js` (`CareerBackup`):

- **Format** — The download uses an `apex26-save` v1 envelope (`js/career/save-file.js`) and the filename prefix `apex26-career-backup-<ts>.json`. Its `career` section uses `apex26-career-backup-v1`. Older standalone files in that format still import. Ghosts are excluded from export and refused on import.
- **Slot data** — Each row contains `flavour`, `i`, `data` and optional `setups` keyed by team. Restoring a saved slot replaces its setup sheets with those in the backup. Each MY TEAM slot carries its own `data.myTeamIdentity`. For older saves missing that field, import falls back to the legacy top-level `myTeam` block or the local identity. Career import leaves the global GP garage settings unchanged.
- **Export** dumps all six slots (empty ones as `data: null`) through `NativeDownload` so Capacitor Share works on Android/iOS.
- **Import** validates (wrong format, NaN money, array-where-object, >5 MB blob → reject, change nothing) → runs `SaveMigrate.migrateCareer` per slot → writes through `store.write` (IndexedDB mirror included). Only the backup's SAVED slots are written: an empty row (`data: null`) leaves that local slot alone, never deletes it. Badges merge as a union (earliest unlock kept); a local standalone season further along than the backup's (later round, or more points at the same round) is kept; the daily challenge merges per day (the faster best, each class too, the larger lap count) and keeps the streak with the later `last` day; `records` (a pass-through key with no writer yet) only gains the entries this device lacks. A newer live revision is refused the same way `Career.save()` refuses a stale tab: `liveConflict` compares the store's current revision with `Career.armedRevision()`, the one Career armed at load or its own last save. Importing from a DRIVER card does not touch MY TEAM slots until the player confirms **ALL MODES?** (and the reverse).
- **UI** — EXPORT / IMPORT on each slot card in the CAREER MODES picker (`career-ui.js`); no new screen.

### The durable mirror (IndexedDB)

localStorage is the synchronous source of truth, and it is also a 5 MB bucket shared
with every circuit's ghost laps: a career save that meets the quota is cached for the
session and gone at reload (`store.write()` reports `durable:false`; it cannot prevent
it). So `js/core/store.js` also queues every `apex26.career*` / `apex26.season*` write
— debounced, one transaction per burst, flushed on `pagehide` — into a small IndexedDB
object store (`apex26-store` / `kv`), and at boot writes back any such key localStorage
LACKS that the mirror holds, dropping its cache entry so the next read sees it.
Restoration is asynchronous, so it lands after `Career.load()`'s synchronous first
read; a restored key is announced through the same foreign-write notification a
second tab's write gets, which is what makes `career.js` re-read its live slot. A
"clear site data" clears both stores; the mirror is for the quota case and for a
localStorage wiped on its own. `__apex.persistState().mirror` reports
`{ supported, restored, flushed, failed, pending }`, and `index.html` asks
`navigator.storage.persist()` beside the service-worker registration so both buckets
sit in the browser's durable tier where the platform grants it.

### Two earlier layouts migrate

| Wrote | Becomes |
|---|---|
| `apex26.career` — the single save of the first career build | its flavour's slot 0 |
| `apex26.career.0..2` — three SHARED slots, either flavour in any | sorted into the two sets, in order |

Order is preserved rather than index: a MY TEAM that sat in shared slot 2 becomes MY
TEAM slot 1 if it is the second MY TEAM found, which is what a player scanning the
new screen expects. Migration never overwrites — a set that already holds saves is
the current layout, and a stale key from a half-finished migration must not clobber
it.

> **`migrateCareer()` must stay PURE.** It used to end in `store.set("career", …)`,
> which was right when there was one save under one key and wrong the moment there
> were more: reading a slot wrote it straight back under the *legacy* name, so the
> key the slot migration had just cleared came back on the same boot and every later
> boot resurrected it — a stale duplicate an older build would happily load.
> `Career.load()` persists the climbed shape instead, because it is the one that
> knows the slot.

### CAREER MODES is the one door

The title button reads **CAREER MODES** always — never CONTINUE. It used to go
straight into whichever save was last touched, which meant a player with a single
driver career had no way in to MY TEAM, to their other saves, or to the delete that
makes room. The screen behind it is `#career`'s picker state: one pane per mode,
each carrying that mode's three slots and its guide. Pressing an empty slot decides
**both halves of the address** — which mode and which slot — so the setup form opens
on that mode rather than asking again.

Changing mode on the setup form re-targets the slot (`Career.firstFree`), because
slot 3 of the driver set is not slot 3 of MY TEAM.

**A full set is refused, never overwritten.** `Career.start()` with no `slot` and no
free slot in the mode's set returns null (it used to fall back to the live slot and
replace that career silently); START CAREER then reopens the picker and says all three
slots are in use, so the player chooses which save to DELETE.

### Calendar

A NEW career or standalone season races the real 2026 calendar (`SeasonCal.REAL_2026`,
23 rounds). The 24-round list (`Tracks.SEASON`, the `classic`-flag filter of
`Tracks.LIST`) is the default every save made before 2026-11-10 was created with, and it
stays on offer: **24-ROUND** in Season SETUP's presets and in the career setup's CALENDAR
row. A career stores the choice as `calSet` (`"real2026"` | `"24"`; absent reads as `"24"`),
and `start()`, `rollover()` and `adoptCalendar()` stamp `season.calIds` from it, so an
existing career keeps its list for every later season. A standalone season keeps its
frozen `config.trackIds`; a save from before that snapshot, with no stored `seasonCfg`,
resumes on the 24-round list. Tests: `tests/unit/season-calendar-default.test.mjs`.
The circuit picker's SEASON / CLASSICS chips still group by the `classic` flag.
`fresh()` takes REAL_2026 only when every one of its 23 ids resolves in this build (else the 24).
Qatar (27–29 Nov) and Abu Dhabi (4–6 Dec) were confirmed on 3 Oct by Domenicali and
reaffirmed by the FIA on 20 Oct, with Imola only as a force-majeure stand-in (re-checked
2026-11-10: [Gulf News](https://gulfnews.com/sport/formula-one-confirms-qatar-and-abu-dhabi-grands-prix-to-close-2026-season-as-planned-1.500698952),
[The Race](https://www.the-race.com/formula-1/fia-adamant-f1-qatar-abu-dhabi-gp-will-go-ahead/)).

**Prize money needs a classified car**, as points do: a retired (unclassified) or
disqualified player — or MY TEAM's hired mate — is paid no prize for its listed place.
In a **shortened race** prize scales with points (#12245, #7148 decision A): every
car's prize is multiplied by the paid table's share of the full points total
(`SeasonCal.payTable`), so a race under 2 laps pays no prize, a short-race column
pays its fraction, and a race that saw the flag pays in full.

**Import ranges.** `SaveMigrate` clamps a stored career's `money` to
`[0, LIMITS.MONEY_MAX]` (1e9) and every salary (deal, offer, hire, pending ask) to
`[0, LIMITS.SALARY_MAX]` (1e5) and `facility` to `[0, LIMITS.FACILITY_MAX]`; a backup import
outside the money and salary ranges is refused (`money-range` / `salary-range`) with nothing
written. Why those numbers: the balance floors at 0 in `settleRound` and every spend checks it
first; 1e9 is far above any season's income (or a run of GRANT top-ups) and far below 1e308,
which a later `+=` turned into Infinity, saved as null and read back as 0. A salary (deal, offer
or hire) is tens to a few hundred credits a round; `hireAsk`'s yearly raise compounds, so 1e5
leaves decades of headroom. Finite-only checks let -5 and 1e308 import cleanly before this.
`year` and a present `year0` clamp to `[LIMITS.YEAR_MIN, LIMITS.YEAR_MAX]` (1950–9999, the
four digits a `sponsorPicks` key carries) before truncation; `| 0` alone wrapped 3e9 to a negative
year (#6327). A legacy `apex26.career` / `apex26.career.<i>` save whose `v` this build cannot open
(an invalid marker or a newer version) stays at its source key instead of moving into a slot.

Versioned (`CAREER_V`), migrated through a ladder of one function per version step,
mirroring `migrateSeasonPoints`. Key fields:

| Field | Meaning |
|---|---|
| `flavour` | `"driver"` or `"myteam"` |
| `year`, `seed` | season year; the seed every deterministic career draw derives from |
| `team`, `seat`, `driver` | who you drive for, which of the two seats, and your name/code/number |
| `money`, `rep` | credits, and paddock reputation 0–100 |
| `season` | **the same shape as `apex26.season`** — `{round, pts, teamPts, driverCodes}` |
| `owned`, `fitted`, `budgetLvl` | researched option ids, the fitted build, the cap tier |
| `deal` | contract: team, seat, years/left, salary, points bonus, season goal |
| `dev`, `tdev`, `seats` | sparse DELTAS over `DriverRatings` / `team.stats` / the grid |
| `roster` | MY TEAM only — the hired second driver and what they cost per round |
| `history` | finished seasons |

**`career.season` deliberately matches `apex26.season` byte for byte**, and career
points `game.js`'s `season` variable straight at it. That is what lets
`buildResults`, `buildStandings`, the HUD and the menus work in career untouched.

Two consequences to respect:

- `endRace()` scores a career round through `Career.scoreRound()` (award, settle and
  `Career.save()` in one call), **not** `SeasonCal.award()` + `store.set("season", …)`,
  or a career's standings overwrite the standalone season save.
- `migrateSeasonPoints` persists unconditionally, so career goes through the pure
  remap inside `migrateCareer` instead. Leaving the entry points (`#mb-season`,
  `quitToMenu`) to re-read `apex26.season` is what drops the alias on the way out.

`dev`/`tdev`/`seats` store deltas, never absolutes, so updating the hardcoded 2026
grid in `js/data/teams.js` never invalidates a save.

### Randomness

Career draws use `Career.rnd(...parts)` — a **stateless** FNV-1a hash of
`seed:parts` (`Hash32.unit`, `js/core/hash32.js`), run through an xorshift-multiply finalizer. Never `simRnd`: that
stream belongs to the physics sim, and drawing from it here would make a career's
existence change seeded race results. Stateless means there is no cursor to persist,
so a save/load round-trip cannot desync.

**The finalizer is not decoration — it is what makes the draw a draw.** Every key
here ends in the part that varies — a round number, a driver id — and FNV-1a's last
multiply barely disturbs the HIGH bits, which is exactly the end `h / 2^32` reads.
Measured over 2000 seeds, FNV-1a alone left **100 %** of seasons missing at least one
of the five objective kinds, some of them running the same brief all 24 rounds; the
qualifying spread, whose keys end in a driver id, drew off the same weakness.
`Hash32.mix` — the standard xorshift-multiply finalizer, two multiplies — takes that to
**2.7 %**, against the **2.4 %** a genuinely uniform draw produces (5·(4/5)²⁴, near
enough).

So `Hash32.mix` is load-bearing and must not be simplified back out as a redundant hash
of a hash. Anything added here inherits a working draw only because it is there, and
every key in the file ends with its varying part.

## Driver ratings

`js/data/driver-ratings.js` holds five quality axes (`AXES`), 0–100, for every
driver on the grid (`BASE`) and every MY TEAM free agent (`HIRES`), keyed by driver
**code** so a driver keeps their ratings when the market moves them. Two signed
style axes (`STYLE_AXES`: `aggression`, `optimism`) ride alongside and never enter
`overall()` or `skill()`.

| Axis | Feeds |
|---|---|
| `pace` | AI speed and qualifying — weighted heaviest in `overall()` |
| `craft` | OT fire rate, late-brake, adaptive lane (`ai-drive.js`); permanent pass/defend pull (inlined in `game.js`) |
| `awareness` | incidents/penalties **and** follow gap, contact yield, stuck dig-out, ERS bank, street OT scale/pull, how far back the AI sees (`mirrorReach` 0.6–1.05 s) and when it starts covering (`defendWindowT` 0.35–0.7 s), how soon it moves over for a car LAPPING it (`letPassDelay`, blue flags only) |
| `consistency` | **variance, not speed** — it narrows the band around a driver's pace |
| `experience` | races started; damps development **and** steer smoothing / unstuck panic / OT hesitation |

It is deliberately not in `js/data/teams.js`: that file is the verified real-world
grid and is loaded by `tools/carview.html` through the manifest's `CARVIEW` subset,
which has no use for balance numbers.

**Ratings apply in every mode**, not only in career — the grid has personality in a
one-off Grand Prix too. Career layers `dev` deltas on top via `Career.devFor()`.

### The one rule that matters

`driverSkill()` in `js/game.js` replaces the old `Math.min(1.0, 0.92 + simRnd()*0.1)`
roll. **The `simRnd()` draw is unconditional and comes first.** Move it inside a
branch and the RNG stream position after `makeCars()` differs between career and
non-career, silently breaking every seeded determinism spec and visual baseline.
`DriverRatings.skill(r, roll)` takes an already-drawn sample for exactly this reason.

`SKILL_BASE`/`SKILL_SPAN` are fitted so the grid-mean pace (84) lands on **0.968** —
the true mean of the old clamped roll — so giving every driver a rating does not
quietly make the whole field faster. `TIER_V` and the driver spread were compressed
together on 2026-10-06 (#1112): tier 0 to tier 4 is now ~1.05% (~0.26% a step) and the
driver spread (`SKILL_SPAN`, 0.0232 × pace/100) stays below it, so the car still dominates.

## Team development

`team.stats` and `TIER_V` are never mutated. `career.tdev[teamId]` is an additive
delta in stat points (`TDEV_TO_PACE` 0.25 % a point). A winter reaches `TDEV_REACH` = ±3
(±0.75 % pace, ~0.8 of a tier step as raced: `AiDrive.paceTrim` widens the ~0.26 % `TIER_V`
step to ~0.92 % at skill 0.968 and does not scale development; the number is a balance call).
The winter report's development order ranks teams on that same trimmed scale. `TDEV_MAX` ±8 is only the clamp an
imported save is held to (#5047). Folded into one new per-car field baked in
`makeCars()`:

```js
tierV: TIER_V[team.tier] * Career.paceMult(team.id) * (mate ? matePace : isP ? 1 : catalogPace),
// paceMult() is exactly 1 outside career; the mate factor is MY TEAM's second car (below);
// catalogPace credits a career AI's developed build (Career.aiSetup) against its works car, 1 otherwise;
// both build factors go through DriverRatings.ladderPace(…, team.tier, TIER_V): never past TIER_V[0]
```

**AI winter development is held on the ladder (#5760).** Three rules, from Bryce's
`decision: b1+a`. (1) `CareerAiDev.pickStep` never buys `tyres`: an AI car races the
class tyre draw, so a fitted Hyper Soft paid its pace (cornering 1.36) and never its
wear, and it was every team's first pick. (2) `catalogPace` is clamped by `ladderPace`
like the MY TEAM hire (#5035), so no developed AI car is faster than the fastest tier's
works car before `tdev`. (3) The develop chance is scaled ATR-style (real F1's
aerodynamic testing sliding scale): `CareerAiDev.atrScale(pos)` runs from `ATR_LEAD`
0.75 for the constructors' leader to `ATR_LAST` 1.15 for last place, re-read from each
winter's standings. Before the fix (seed 42) Williams' `tierV` was 1.1172 in 2027 and
the grid spread 16–17 % by 2029; after it the spread stays under 2 %. A save that
already fitted Hyper Soft keeps the part (nothing is migrated); the clamp holds its
pace to the ceiling from the next grid built.

The per-car update reads `c.tierV * c.skill * dd.ai`. `team.tier` itself is never
rewritten — it drives the grid sort, the mesh presets and the colours.

## Economy and R&D

Credits, the same unit `Parts.CATALOG` prices options in, so a result converts
straight into a part. **Purchase is research:** spending unlocks a catalog option
permanently for that team at `opt.cost * RESEARCH_MULT` (×3); fitting it afterwards
is free. The catalog stays the single source of truth for what a part is *worth*,
and one constant sets the pace of the entire economy.

Two gates, not one:

1. **Ownership** — `career.owned`. Every cost-0 option is always owned, and
   `Parts.DEFAULTS` are all cost-0, so a legal car is guaranteed by construction.
   The list holds OWNERSHIP KEYS, `Parts.ownId(opt)` = `opt.own || opt.id`: brakes
   Sport owns as `sport_brakes` because suspension also has a `sport` (#5043). A save
   holding the bare `sport` keeps both rows (SaveMigrate `cleanParts` grants the key).
2. **A fitted-cost cap** — `Career.budget()`, a MULTIPLE of the team's own works
   car (`BUDGET_MULT`, level 0 = exactly that car), clipped by the
   catalog-derived `budgetCap()` ceiling described under *Two sinks* below.
   Relative because a
   `FACTORY_PRESETS` build runs 505 cr (Haas) to 2000 cr (McLaren) on the current
   catalog (`Parts.getCost(Parts.getFactorySetup(team))` — recompute after any
   reprice): any flat number
   either starts a top team over its own cap or hands a back-marker a fortune.

Ownership alone would let one good season max the car out and kill the economy
dead. The cap is what keeps a career owning more than it can fit at once, so every
weekend stays a choice.

**The cap moves three times.** `BUDGET_MULT` is a four-level ladder
(`1.0 / 1.15 / 1.35 / 1.6`) priced by `BUDGET_UPGRADE` (2,500 / 5,000 / 9,000 cr),
and the RAISE THE CAP card in `career-ui.js` is what spends it — the same card
shape as FACILITY, directly beneath it, and hidden at the top rung rather than
shown disabled.

The two sinks are deliberately different in kind, and that is why both exist:
the **factory** cuts what every *future* part costs, so it compounds and never
runs out; the **cap** raises how much of what you *already own* may be bolted on
at once, so it is the only way a fully-researched garage converts into lap time.
Three rungs against the factory's eight means the cap is the scarce one. Spending
on either is genuinely giving up the other.

If a regulation change lowers the cap below the current build, the career refits
cheaper legal parts you already own until the build fits. It first takes the
smallest single-category saving covering the excess, or the largest available
saving when more than one change is needed. Research and credits are untouched;
raising the cap later leaves the next fitting choice to you.

> Both career guides quote the ladder. They previously described the cap as
> fixed, because the rules shipped without a screen and `budgetLvl` sat at 0 for
> the life of every career — the guide text and the button were required to land
> together, and did.
>
> **Re-measure after touching `BUDGET_MULT` or `BUDGET_UPGRADE`.** Raising
> `budget()` lowers `tools/car/career-economy.mjs`'s re-spec figure with no change in
> income, because more of what a season earns goes onto the car instead of into
> the owned set.

Ownership is enforced on **write**, not on read. `getTeamParts`/`saveTeamParts` in
`js/game.js` is the two-line funnel every parts consumer already goes through, so
branching there gives the career a fully isolated build that only ever contains
owned ids. `Parts._resolve()` stays career-blind — threading a filter through it
would mean every caller of `resolveSetup`/`getMods`/`getVisualTiers` had to pass it
or silently disagree with the others, and would put save state on the physics path.
`Parts.isOptionAvailable(opt, team, owned)` does take the owned set as a third
argument, but only so the garage can grey a row out: it is a LISTING gate, and
nothing in resolution passes it.

### The garage is the R&D tree

There is no separate research screen. `#carsetup` (`js/garage/setup-sheet.js`) is the
tree, because "what could this car become" is the question you ask standing in
front of the list you fit from. `G.careerOwned()` is the one test it branches on —
non-null already means "career rules apply AND the team on screen is the career
team".

- **Two budgets, on one line.** The header reads `BALANCE … cr · FITTED n / cap cr`.
  The balance DEVELOPS parts; the cap is what may be bolted on at once. They are
  spent separately, so a research can succeed and the fit behind it still be
  refused — that branch rebuilds the list rather than playing the budget-reject
  shake, because the money really did leave the account and shaking a row that just
  cost 900 cr reads as "nothing happened".
- **Locked is a third row state, not a filter.** An unresearched option still lists,
  quoting `RESEARCH · n cr` — a price, not a spec. Only the supplier/team gate above
  it hides a row outright.
- **FREE BUILD is hidden in career.** `#cs-unlimited` is the free-play
  unlimited-budget cheat; offering it here would hand away the economy the whole
  mode is built on. The cap is `Career.budget()`, not the flat 780 cr `Parts.BUDGET`.

## MY TEAM

The custom team is not a works team, and two things in the core quietly assumed it
was.

**It has no `FACTORY_PRESETS` entry**, so `Parts.getFactorySetup()` resolves it to
the all-cost-0 `DEFAULTS` — a works car that costs nothing. Deriving the fitted cap
from that gave a cap of 0 cr, and nothing could be bolted on at all. `worksCost()`
answers `MYTEAM_WORKS` (900 cr) for it instead: a deliberate figure rather than a
derived one, between Haas (505) and Alpine (910) — a real car, off the back of the
grid.

**A constructor enters two cars.** `Career.gridDrivers(team)` is what `makeCars()`
asks for a team's seats, and for the custom team in a MY TEAM career it answers with
two — you in seat 0, and a hire from `FREE_AGENTS` in seat 1 (stored as
`career.roster`, put in the seat by `driverOverride()`). Everywhere else it returns
`team.drivers` untouched: every other team, a driver career, and all of free play,
where the custom team stays the single entry it has always been.

**Both cars run your build.** `makeCars()` hands every non-player car its team's
`factoryParts`, which for the custom team resolves to the all-cost-0 `DEFAULTS` —
so the hire was driving a startup car all season while the guide said otherwise,
and the constructors' championship your R&D was paying for was being contested by
one of your two entries. The `mate` branch (`team.custom` plus a seat that is not
yours — the custom team fields one entry everywhere except a MY TEAM career, so
free play and driver careers cannot reach it) gives the second car the career
build, visually and in pace.

Pace rides in **`tierV`**, the number the tier has always contributed, so the
per-car update stays `c.tierV * c.skill * dd.ai` and no AI gains a parts branch
on the physics path. `buildPace()` is the mean of the four `Parts` axes over the
works car's, because a human car spends its mods across speed/accel/cornering/
braking and an AI has exactly one scalar — one axis alone would score a cornering
upgrade as no upgrade. It is pure and draws no RNG, so the `simRnd` stream
position after `makeCars()` is untouched.

The hire is paid **every round, out of the BALANCE** — `wageBill()`, deducted in
`settleRound()` — and never off the fitted cap. Real driver salaries sit outside the
development cost cap, so a quick team-mate costs you upgrades rather than legality.

`FREE_AGENTS` are rated by their own authored rows, `DriverRatings.HIRES`, kept
out of `BASE` so the grid's statistics stay about the real drivers. They used to
fall through to `fromTier()`, which depends on the caller's tier:
the hire tile and the race asked with different tiers, so a tile promised a
different driver than raced. An authored row answers the same whatever tier is
passed, and `overall()` rises with the asking price
(`tests/unit/career-hire-rating.test.mjs`).

### The hire has a contract, and it runs

`roster[0].left` was written when they were signed and then **read by nothing at
all** — the driver could never be renewed, replaced or lost, which made the one
relationship MY TEAM is built on a static number.

`rolloverHire()` runs at the winter, before offers are drawn. The term ticks down,
and on expiry it writes a **`pending`** onto the hire rather than resolving it: the
decision is the player's, and the hub is where they make it.

| Outcome | When | What the player does |
|---|---|---|
| `renew` | the default | take `ask`, or sign somebody else |
| `left` | only after they **outperformed** the car (`pos < tierFinish(team) − 4`), and then only on a seeded 35% draw | sign somebody else |

They can only ever be poached after outperforming. Losing a driver who was beaten
all year would read as a bug rather than as a story.

What they ask for follows what the seat was worth to them:
`hireAsk()`: `salary × (1 + clamp((expected − pos) / 8, −0.35, HIRE_RAISE_MAX))` (+0.45), floored at
`HIRE_MIN` — beating the car's expectation is worth money, being beaten by it is a
pay cut, and nobody drives for nothing.

**An unresolved seat blocks the weekend.** `Career.state().hire` is non-null while a
decision is pending, the hub reads GO RACING as SIGN A DRIVER and disables it: a
constructor enters two cars, and a season cannot start with one of them empty.

### The winter market is visible

`rolloverMarket()` has always swapped 0–2 seats and the player only ever met the
*result* — a driver they had raced all year was suddenly somewhere else, with
nothing to say it had happened, which reads as the game being inconsistent rather
than as a story. The moves are recorded on `career.moves` and printed on the
end-of-season sheet, the one screen that sits between two seasons.

### Live silly season

From two-thirds of the calendar (`CareerMarket.sillyFrom`) the hub shows a
PADDOCK card. Rumours are seeded (`Career.rnd(year, "silly", …)`) from the same
market-value and `offerBar()` ladder the winter uses: 1–3 hints, never a promise
of an offer. A DRIVER career then picks one mid-season call, stored on
`career.talks`: **open talks** with an interested team (that seat is locked onto
the winter offer list; declining it later costs 2 reputation) or **stay loyal**
(+2 reputation at `rollover()`). MY TEAM draws poach rumours tied to
`rolloverHire()`'s outperform gate and `rnd(year, "hire", "poach")` draw. The
card also prints last winter's `career.moves`, the current regulation era, and
closed MY TEAM sponsor windows. Older saves climb CAREER_V 4 with `talks: null`.

## Objectives and reputation

**Three** objectives per round, drawn with `Career.rnd(year, "obj", round)` from a
table of kinds (`KINDS` (`career-objectives.js`)); the player takes one. Meeting it pays **`OBJ_BONUS`
(150 cr) and `OBJ_REP` (+2 rep)**, plus any planning stake escrowed on the
round and, beside it, a refund of what escrow actually took (`planning().refund`,
`js/career/career-planning.js`): the stake is returned, so the net win is the stake.
Under FREE MONEY escrow takes nothing, so nothing is refunded and the win is the
stake alone (#7378; before it paid twice the stake and netted +100).
Missing the brief costs **2 rep**.

| Type | Met when | Value |
|---|---|---|
| `finish` | `pos <= value` | `expectedFinish(team) - 1`, clamped 1–20 — one place better than the contract's own season goal, or a race brief would be easier than the year-long one |
| `beatMate` | you finish ahead of your team-mate | — |
| `outQualMate` | you started ahead of your team-mate (`car.gridPos`) | — |
| `points` | `pts >= value` | 1 |
| `clean` | not retired or disqualified, no track-limits cuts, no penalty | — |

`clean` reads `car.cuts`, the **lifetime** cut count. The penalty ladder in
`game.js` counts on a separate `cutWarn` — the race's strike count (FIA 2026:
two warnings, black-and-white flag on the 3rd, +5 s for the 4th and each
additional; it cycles in time trial and qualifying, which price nothing) — so
"no cuts at all" never depends on the ladder's shape. Do not merge the two counters.

### Choosing the brief

One dealt objective makes a round something that happens to you; three makes it a
decision — the safe `points` brief in a bad car, the `finish` brief when the car is
quick. `objectiveChoices(round)` walks forward through `KINDS` from the kind the
single draw used to return, so the three are distinct and **index 0 is exactly the
old brief**: a save with no pick — every save written before this existed — keeps the
brief it already had.

Only the pick is stored, as `career.objPick = {round, i}`. That is what keeps the
invariant below intact: `settleRound` still recomputes the brief from the seed and the
pick rather than reading `career.obj`, so the settlement cannot disagree with what the
hub showed, and reloading still cannot reroll the choices. A pick is keyed on its
round, so a stale one — from an earlier round, or from last season after `rollover()`
resets the counter — reads as unchosen and falls back to index 0 rather than silently
applying to a round it was never for. No `CAREER_V` rung is owed: `migrateCareer`
normalises the field the way it does `moves` and `paidSponsors`.

`objectiveLocked()` freezes the pick once `season.stage`, `qualiOrder` or
`sprintOrder` is set, or once `markWeekendStarted()` has stamped
`season.startedRound` for the live round (a simulated qualifying persists no
`qualiOrder`, and starting the race then quitting would otherwise unlock it). Quali and a sprint have already decided part of what
`outQualMate` and `finish` measure, so choosing after them is choosing with the
answer in hand; the hub then shows the chosen line alone, as it did when the brief
was dealt.

The save stores four **scalars** — `{round, type, value, done}` — never the sentence.
Wording comes from `LABELS` at render time, because prose in a save can never be
reworded again without a migration. `round` is load-bearing: the calendar advances
(`SeasonCal.award()`, inside `Career.scoreRound()`) *before* `settleRound()` runs, so without it there is no telling the brief
that was live for the race just run from the one for the race to come. `settleRound()`
recomputes it with `objectiveFor(round - 1)` rather than trusting the cache — the draw
is pure, so the two can never disagree.

The two comparison briefs are **vacuous, not failed,** with no team-mate — failing a
brief you were given no means to meet is not the driver's fault. MY TEAM enters two
cars, so the hire is the benchmark there like anywhere else; the branch still fires
for a `myteam` save written before `career.roster` existed, which `migrateCareer`
fills with nothing, leaving `gridDrivers()` on the custom team's single entry.

Reputation has three channels, deliberately different in kind:

```js
rep += clamp((expectedFinish(team) - finishPos) * 0.6, -4, +6)   // relative to the CAR
     + (objectiveMet ? +2 : -2)                                   // flat: met or not
     + clamp((craft - 0.75) * 6, -0.75, +1.5)                     // HOW you got there
```

`expectedFinish` already encodes the tier, so beating a bad car raises reputation and
cruising in a good one does not.

### Race craft

The first two channels score the **result**. `craftScore(player)` scores **how it was
obtained**, from four marks the driver's own inputs leave on the race:

```js
craft = 1 - (0.10*cuts + 0.07*penaltySeconds + 0.12*hits*worstImpact + 0.20*wallHits)
```

`cuts` and `penalty` come from track limits, `hits`/`hitSev` from `collideFx` and
`wallHits` from the wall model — all four written in `js/game.js` and cleared by
`gridUp()` beside `cuts` and `penalty`. Both counts are debounced at their source
(`collideFx` is already player-only and gated at 0.35 s; the wall counts a fresh
strike above a graze, not every frame in contact), so ten seconds scraping a barrier
is a handful of strikes rather than six hundred.

Three properties are load-bearing, and each has a test:

- **It pays reputation and never money.** A scruffy race already cost positions and
  therefore prize money; billing the balance again would charge it twice. Reputation
  is the seat gate and money is the parts gate, so craft decides what you are offered,
  not what you can build.
- **There is no retirement term.** Every DNF here is a `Reliability.arm()` draw,
  `"accident"` included (`js/race/reliability.js`) — nothing retires a car for how it
  was driven, so a DNF term would price a dice roll.
- **It is asymmetric in the clean run's favour.** A faultless race is +1.5; the floor
  is −0.75, reached at craft ≤ 0.625. Contact is the one mark the sim cannot
  apportion (being hit looks exactly like hitting), so it carries the lowest weight,
  is scaled by the worst impact, and the downside is capped at half the upside.

Bounded well inside the other two channels, craft colours a season rather than
deciding one: a clean year is worth about a round's objective. `Career.state().craft`
is the season average — rounds saved before craft existed carry no `craft` key and are
skipped rather than counted as zero. `simCareerRound()` (`js/agent/apex.js`) draws the
same fields from the awareness prior it already draws `cuts` from, or a simulated
career and a driven one would diverge on reputation alone.

### The round debrief

A percentage on its own is a score with no explanation. Under the craft line the
results sheet prints what cost it, from `RaceInsights.debrief()` — the same event
journal the coach fills all race, condensed to the kinds that cost craft (track
limits, penalties, contact, offs, a retirement), each with a count and the laps to
go and look at. Ordered by what the kind costs, so the biggest cause is first; the
laps are the numbers the HUD showed (`js/ui/hud.js` prints `c.lap` directly). A stop
and a compound change stay out of it: strategy is not craft. A faultless race renders
nothing.

### Craft develops the driver

`rolloverDrivers` infers every axis of every driver from the RESULT, because for an
AI seat there is nothing else to go on. For the player there is, and the player's
`craft` axis is the one exception: its winter drift comes from the season's measured
craft, `clamp((seasonCraft - 0.75) * 12, -3, 3)`, on the same ±3 scale as FORM.

That is what closes the loop. `ratingOf` feeds `overall()`, which ranks the grid in
`rolloverMarket` and decides who moves in the silly season, and it feeds a simulated
round's race-day swing. Drive cleanly for a year and the rating that decides those
things moves with the driving instead of with a dice roll. Every other seat, and
every other axis, keeps the inferred drift — a test asserts that a scruffy player
season leaves every AI seat's development byte-identical. A season with no craft rows
at all (raced before the channel existed) falls back to the inferred drift rather
than reading as a season of zeroes.

## Reliability and retirements

`js/race/reliability.js` (global `Reliability`) decides whether a car reaches the
flag. Without it every car finishes every race forever, which
makes a championship a pure pace ranking — and a career flat, because a points
finish in a bad car is only earned if the good cars can break.

**The rating is derived, never authored.** There is no per-team reliability table
to keep in step with `js/data/teams.js`. Risk is the team `tier` — the number that
already says how good the car is — relieved by two things a career can actually
buy:

| Term | Source | Worth |
|---|---|---|
| tier | `TIER_RISK[team.tier]` | 4 % (tier 0) → 12 % (tier 4) per race |
| team development | `Career.paceMult(teamId)`, normalised to ±1 | up to −40 % at full `tdev` |
| the build | fitted ENGINE + GEARBOX cost, as a fraction of the dearest option | up to −33 %, the player's car only, and not in a networked race |

The third is the R&D economy's grip on this. ENGINE and GEARBOX because those are
the two components a real car retires from, and cost because cost is exactly what
`Career.research()` charges — so developing a power unit buys finishes as well as
lap time, and a `SIGNATURE` clone scores the same as the universal option it
stands in for (they are cost-identical by construction). AI cars get tier
and team development but no build term: an AI runs its team's works car.

### The draw touches no stream

`makeCars()` spends exactly two `simRnd()` per driver — the lane-jitter draw plus
`driverSkill()`'s roll — and
the stream position after them is a hard contract (see the rule in Driver ratings
above). So reliability draws from **nothing**: `Reliability.arm()` hashes
`(seed, "dnf", round, driverId)` (then `"dnfAt"` / `"dnfWhy"` for a car that fails)
through `Career.hash` — the stateless draw `rnd` is built on, with the seed passed
in, because a Grand Prix has no career seed. The seed is game.js `luckSeed()`.
In a championship the round is `SeasonCal.drawRound(season)` — `season.round`,
except that a sprint weekend's two legs draw apart. Inside a career the seed is `Career.seasonSeed()`;
in a standalone Season it is the season's OWN seed (`SeasonCal.luckSeed`, stamped
from the session seed at the season's first draw and saved with it, so a reload
cannot re-roll a planned retirement or the qualifying draw — `luckSeed()` routes
every `(seed, round, driver)` draw through it); otherwise `simSeed()` and a
per-session race counter (`raceIndex`), so two Grands Prix in a row are not handed the same casualties.

Arming happens once, at the green light (`armReliability` in game.js), and writes
a plan: `dnfAt`, a fraction of RACE DISTANCE, and `dnfWhy`. `checkRetirements()`
fires when the car gets there — so a 3-lap blast and a 25-lap race lose their cars
at the same points of the story. `Reliability.arm()` also CLEARS, which is what
resets the flags between sessions.

### What a retirement is

`retireCar()` in game.js is the counterpart of `rescuePlayer()`: same job, opposite
intent. It parks the car as far off the racing line as the circuit allows, on the
side it was already on, using the same `Tracks.wallAt()` limit the collision pass
clamps every car to and the same `worldFromTrack` writeback `rescuePlayer` and
`coast` use. A stopped car is not a new kind of physics.

Then it leaves the field: retirements are excluded from `ranked` in `update()`,
which is one line doing four jobs — the HUD position stops counting a parked car,
the AI stops treating it as a blocker, `resolveCollisions` leaves it where it was
put, and the overtake target walks past it.

`endRace()` classifies through `RaceControl.classify()` (`js/race/race-control.js`):
laps first, then the 90 % line, retirements last and ordered among themselves by
progress, DSQ after them. It then delegates awarding to `SeasonCal.award()`
(through `Career.scoreRound()` in a career), which
pays `c.retired ? 0 : (table[i] || 0)` from `pointsTable()` — `Teams.POINTS` in
career, `CLASSIC_POINTS`/`SPRINT_POINTS` under a season weekend format — explicit
rather than relying on a DNF landing outside the ten scoring slots, so every car
above keeps what its position earns. Two season-only format switches ride on
it: `flPoint` pays the 2019–2024 fastest-lap point (+1, Grand Prix leg only, to
a classified top-ten finisher — `endRace()` hands `award()` the fastest
classified `c.best`; `season.lastFl` names the recipient for the sheet), and
`drop` keeps the pre-1991 dropped-score rule (`roundPts` records each driver's
points per round; `netPts()` counts only the best `rounds − drop` results once
a driver has more scoring rounds than that, and `rank()` orders on it while the
standings show the gross beside the counting total). A career never sees
either: `fmtActive()` is false there.

### In career

`settleRound()` records `dnf` on the results row (the reason, not just the fact)
and returns it, so a season's archive can say why it came apart; `Career.state()`
counts them as `dnfs` and the hub shows it on THE CAR card, next to development
and the fitted build — the three things that decide it. `__apex.careerSim()` arms
the same way, or fast-forwarding a season would quietly hand every car a finish.

**A retirement fails the `clean` objective.** Even a mechanical one: the brief asks
for a race completed without incident, and paying the bonus for a DNF would make
the one round you did not race the cheapest one to bank.

### The player can switch it off

RELIABILITY is a race setting (`#rs-reliab`) alongside DIFFICULTY, persisted the
same way — OFF | LOW | REAL. It ships **OFF**: `store.get(k, d)` returns the stored
value whenever the key exists, so a new default only ever reaches a fresh install,
and this key is new for every save. OFF is therefore the only default that does
not start retiring cars in a game somebody was already halfway through.

## The season rollover

`Career.rollover()` is what makes a career a career rather than a season that stops.
Order matters — development and the market are drawn against the season that just
finished and hash on the year that just finished, so `year++` and the standings reset
come last.

A career ends after `CAREER_SEASONS` (5) seasons, or earlier on `retire()`; a save
marked `capExempt` carries on past the cap.

1. **Archive** into `career.history`: year, team, driver pos/pts, constructor pos/pts,
   champion, wins, podiums. **Capped at 10 entries** — this is localStorage.
2. **Driver development.** Each grid driver drifts by `growth + form + noise`:
   `growth = (1 - experience/100) * 6 - 1.5` (experience is the age proxy — a 30-rated
   rookie gains ~+2.7 a year, a 100-rated veteran loses 1.5), `form = clamp((tierFinish(team)
   - champPos) * 0.25, ±3)`, `noise = ±2` from `rnd(year, "dev", driverId)`
   (`rolloverDrivers()`). Pace takes the whole drift and craft half — the player's craft
   takes the season's measured craft instead (*Craft develops the driver*). Awareness and
   consistency never drift: they stay at the shipped rating for the whole career (the
   winter report still lists them, at a zero delta). Per-axis deltas, clamped **±12** (`DEV_MAX`).
   Experience is bumped +4 a year against its **own 0..40 cap** (`EXP_MAX`; the other dev deltas carry the ± clamp), because it is cumulative:
   at ±12 a rookie would stall four seasons in and freeze the growth term forever.
3. **Team development** (`rolloverTeams()`). `tdev = Career.tdevStep(tdev, shove)` = `clamp(roundHalfTowardZero(tdev * 0.5 + shove), ±TDEV_MAX)` (±8), where
   `shove = clamp((expectedConstructorPos - actualPos) * 0.5, ±2)`. Without the halving
   a team that gets ahead compounds forever and the grid ossifies after three seasons.
   Rounding is symmetric (#5047): ±1 decays to 0 on an on-target season, and a climb
   tops out at ±`TDEV_REACH` (3) both ways — `Math.round` gave +4 but −3, and kept +1 forever.
4. **Driver market.** 0–2 swaps a year (`rnd(year, "mkt", "n")`), each trading a top
   (tier ≤ 1) team's weakest driver for the best available in the midfield (tiers 2–3), ranked by
   `DriverRatings.overall()`. A team's top-rated driver is never traded, on either side: only a
   seat out-rated by its team-mate is in the market (level team-mates both stay). The climber
   must also be at least `SWAP_MARGIN` (2) points clear of the driver replaced, else the market
   stops for the year. Only deltas are stored, in `career.seats`; `career.dev` entries
   are swapped with them, because development follows the **driver** and `dev` is keyed
   by seat.
5. **Offers.** `marketValue = 0.5 * rep + 0.5 * (championship percentile * 100)`. A team
   talks once that clears `92 - tier * 18`, so tier 0 wants essentially a champion and
   tier 4 will take anyone. Your own team always offers first — an empty list would
   strand a career with nothing to press; 0–2 willing teams join it (`makeOffers()`).
   Deal length is `1 + floor(mv / 40)`, capped at 3.

   **MY TEAM is never offered a seat, and its contract clock does not run.** You own the
   constructor; there is nothing to sign and nobody to be hired away by. This is a
   correctness rule, not flavour: `acceptOffer()` moves `career.team` while `flavour`
   stays `"myteam"`, so an offer taken from a MY TEAM save put the player and their
   hired driver into a real team's two seats and dropped the custom team off the grid
   — the career being played stopped existing. `makeOffers()` returns `[]` for the
   flavour, and the hub already handles an empty list by going straight to NEXT RACE.

`rollover()` **mutates `career.season` in place** and never reassigns it. `openCareer()`
does `season = c.season`, and that shared identity is the whole reason `buildResults` /
`buildStandings` / the HUD work in career with no career-specific branch. Swapping in a
fresh object orphans game.js's alias: the next race writes its points into a dead object
while the standings still render the stale one, which looks entirely fine.

### Regulation eras — the second act for car development

**The defect, measured** (`docs/notes/CAREER-CEILING-FIX-2026-09-22.md`): an
optimal capped build costs ~18,900–22,800 cr of research plus a 16,500 cr budget
ladder against ~6,100–8,100 cr a season, so **the car is finished in 2.6–3.7
seasons**, and a career can run `CAREER_SEASONS` of them (§The season rollover). At the cap six of eleven teams converge on
materially the same build, so near the top the seat you hold stops changing your
car and the contract ladder terminates with it.

**An era is a legality filter, not a confiscation.** `Regulations.ERAS` names
three catalog categories per era; the dearest `BAN_TOP` stat CLASSES in each go
illegal for `ERA_SEASONS` — a class is every priced option with the same cost and
stats, so a STYLE row or SIGNATURE twin goes with the part it copies (#5038). `career.owned` is never touched — a part you
researched is *not legal this era*, and it comes back when the era lapses.

| | |
|---|---|
| era length | `ERA_SEASONS` = 4 |
| stat classes taken per category | `BAN_TOP` = 2 |
| first era | `open` — restricts nothing, so the first build is never interrupted |

**Why it reaches the whole grid.** `Parts._resolve()` consults
`isOptionAvailable()` for every category of every resolution and falls back to
`DEFAULTS`, and `resolveSetup()` is the one path BOTH the player's career build
and every AI factory build take. So one predicate regulates everybody. This is
the whole point: AI cars never leave `getFactorySetup()`, so a rule that reached
only the player would leave them worse than a grid that lost nothing — a
punishment dressed as a reset.

The predicate is installed at runtime by `Career.applyRegs()` rather than
imported, because `js/car/parts.js` loads before `js/career/` — and because that
keeps a Grand Prix and a standalone Season unregulated, since only a career ever
sets one. It is re-pushed wherever the year or the loaded save can change
(`engage`, `start`, `load`, `useSlot`, `deleteSlot`, `clear`, `rollover`).

**Two caches key on the ruleset, or an era is a no-op.** `Parts.factoryCache`
includes `legalityKey()` — without it every AI would keep racing its pre-era
build, which is exactly the asymmetry above. `Career._budgetCap` is recomputed
when the era changes and skips banned options, or the cap would license a top
shelf nobody may fit.

**The AI's development bag is never confiscated either.** `career.aiParts[team]`
(`js/career/ai-dev.js`) is seeded from the team's WORKS build read outside the
era (`CareerAiDev.worksSetup`, the same move `acceptOffer` makes for the player),
and `scrubFitted` never writes the era-resolved factory row into `fitted` nor
drops a part from `owned` — `Career.aiSetup` → `Parts.resolveSetup` already
enforces the ban every race. Where a fitted id is banned, the best-scoring legal
part the bag owns in that category is fitted and the banned one SHELVED
(`bag.shelved[cat]`); a winter step that replaces a banned id shelves it too. The
winter its era lapses, the shelved (or works) part returns. Before 2026-10-04 the
scrub replaced a banned works engine or floor with the DEFAULT for good;
`scrubFitted` heals such a save (a works id missing from `owned`) at the next
rollover where it is legal. No ban and no shelf: the scrub is a no-op.

`seasonsElapsed()` is `career.year - career.year0`, **not** `history.length` —
`HISTORY_MAX` caps the archive at 10, so a long career would stop advancing its
era. `year0` is stamped at `start()`; a save without one started in 2026.

### The contract binds

Two rules that were written down and never ran.

**The season goal is resolved at the winter.** `deal.goal` — the promise for the
season, `{type, value}` — was written by `newDeal()`, rendered on the
hub and on the offer sheet, and read by nothing. Meeting it moves reputation;
missing it moves reputation the other way AND takes market value off the figure
the winter's offers are drawn against. That is the demotion: `offerBar()` spaces
the tiers 18 apart, so a missed goal costs most of a tier's worth of interest
without needing a second rule to say so.

**The goal is a kind.** `GOAL_KINDS` in `js/career/career.js`: `champPos` (a
drivers' championship position — the first kind and the fallback for an unknown
type, so every older deal keeps its meaning), `teamPos` (a constructors' position
off `expectedConstructor()`), `beatMate` and `beatRival` (finish the season ahead
of a named seat; its own independent roll, `RIVAL_SHARE`, so adding it did not
re-bucket the other three kinds' draws). `goalFor()` draws the kind from the career
seed and the year.

**The target is a RUNG THE PLAYER PICKS, not a number the game chose.**
`deal.ambition` indexes `AMBITION`, and each kind shifts its target by
`AMBITION[i].delta` — for `champPos`, `goalValueFor()` =
`expectedFinish(team) + AMBITION[i].delta`:

| rung | `key` | target | met / missed | missed also costs |
|---|---|---|---|---|
| 0 | `modest` | 3 places softer | ±3 REP | −6 market value |
| 1 | `expected` | `expectedFinish()` | ±5 REP | −12 market value |
| 2 | `ambitious` | 3 places better | ±8 REP | −20 market value |

**Rung 1 is what every contract used to be** — delta 0, the old `GOAL_REP` 5 and
`GOAL_MV` 12 exactly — so a deal signed before the picker existed carries no
`ambition`, reads as index 1 through `ambIdx()`, and resolves byte-identically.
That is why the table is ordered and indexed rather than keyed, and why no
`CAREER_V` rung is owed for the new field.

Two fields, and they are not the same thing. `deal.ambition` is what was
**signed** and is what `rollover()` prices the season by. `career.amb` is the
**pending** pick — what the next contract signs at — so moving the picker in
March cannot retroactively re-price the contract already running. `setAmbition()`
re-stamps `goal.value` on every offer still on the table, because the sheet
prints that number and offers are drawn at rollover, before the pick exists.

**No money either way, deliberately** — and ambition does not change that.
`tools/car/career-economy.mjs` measures this economy against the catalog, and a
once-a-season bonus it does not model would invalidate every figure in "The
economy, measured" above. Reputation is the channel that already carries
season-long form, and it is the right one for the promise besides: reputation
and market value are what decide which seats `offerBar()` opens next winter, so
promising more buys a better car sooner and missing costs you the ladder.

`career.goalResult` is transient, like `career.moves`, and the end-of-season
sheet draws it — a rule the player never sees fire is barely better than one that
does not run. Absent on an older save, the block simply does not render, so no
`CAREER_V` rung is owed.

**Offers are drawn in the winter the term expires.** `deal.left--` ran while
`makeOffers()` ran unconditionally beside it, so every winter opened the offer
sheet and re-signing reset the term — "3 seasons" on the CONTRACT card could
never become 2. `career.offers` is now `[]` while `left > 0`, which is the
empty-list path the hub has always handled (it is the same one MY TEAM takes).
Leaving a seat early would be a feature with a control that says so; a silent
yearly re-shop was not that control.

`Career.acceptOffer(i)` rewrites `deal`/`team`/`seat`. **Moving** re-seeds `owned`/`fitted`
from the new team's factory preset — you do not take the old team's parts with you, and
that is also what re-opens the R&D economy for a second season instead of arriving with
a maxed car. **Renewing** leaves the garage alone; loyalty is not a punishment.

`career.seats` reaches the grid through the existing `Career.driverOverride(teamId, seat)`
that `makeCars()` already calls — one path, not two. The gate moved: it used to return
early for `flavour !== "driver"`, and now it defers to an ungated `seatDriver()` so a
market swap applies in MY TEAM as well, while the player's own seat still outranks it.

## The economy, measured

`tools/car/career-economy.mjs` sims a season per starting team through the **real**
`Career.settleRound()` and prices the income against the catalog. It exists because
`QUALI_TRIM` shipped as a reasoned guess and was **27% wrong**, and `RESEARCH_MULT`
/ `PRIZE` / `BUDGET_MULT` had never had the same treatment.

It found one immediately. `salaryFor()` read `(4 - team.tier) * 15` while its own
comment said salary *"falls with the quality of the car you are given: a back-marker
has to pay you more to sign"*. Tier 0 is the **best** car, so the code did the exact
opposite of the sentence above it.

| | before | after |
|---|---|---|
| tier 3 season (Alpine / RB / Haas / Williams) | 5,766 – 7,516 cr | 6,486 – 8,236 cr |
| tier 4 season (Audi / Aston / Cadillac) | **4,014 – 4,764 cr** | **5,454 – 6,204 cr** |
| worst-to-best spread | 2.3× | 1.7× |

The slowest cars on the grid also earned ~35% less to fix themselves with. The mode
already hands them the disadvantage; the economy was compounding it.

**Read the re-spec figure, not the catalog percentage.** The fitted cap means you can
never run more than a fraction of what you own, so nobody needs the whole catalog —
what says whether a season is worth playing is how many complete *cars-worth* of
research it buys. Below ~1 is a grind; above ~6 solves the car in year one.

`RESEARCH_MULT` is the single knob. Re-measure after touching it, the `PRIZE` ladder,
or `salaryFor()`.

## Sponsors — MY TEAM's second income

A driver is paid a **salary**; an owner is paid by **sponsors**. That is the income
the two modes should not share, and it was the one thing MY TEAM had none of — it
started with more money and then earned exactly like a driver.

A sponsor is a **multi-round brief**: the round objective asks how a weekend went, a
sponsor asks how the *season* is going, which is what a principal is judged on. Built
from the same parts as the round objective — a type, a value, a pure draw off the
career seed — rather than as a second system. Windows tile the season. One big
result can meet a points deal on its own (P5 scores 10, the full ask for a tier-2 team), and one
retirement, penalty or corner cut fails a clean one. A window shorter than its kind's length
(cut by the finale, or a pick longer than its slot) pays pro rata; its ask scales too, rounded up, so it may not drop.

Progress is read off `career.results`, the rows the season already records, so there
is no second ledger to keep in step. `career.paidSponsors` records which windows have
paid, so a reload cannot double-pay and an unmet window cannot be retried.

## The facility — the sink that does not run out

Ownership only grows and the budget ladder stops at three, so a successful career
converged on owning everything with nothing to spend on: the mode had no end game.
Eight levels (FACILITY_MAX = 8), each a permanent cut to research cost — a geometric price
against a linear, capped discount, so it is always affordable in principle and never
trivialises the catalog. The discount lands inside `researchCost()` rather than at the
point of sale, so the garage's price and what the balance is charged cannot disagree.

## Extra funds

Opt-in, off by default, stored **outside** the save (`apex26.career.freeMoney`) —
a preference about how you want to play, not a fact about one career. The career
garage hides FREE BUILD precisely because an unlimited parts budget would hand away
the economy; this is the same trade made explicit and reversible instead of hidden.
Money stops being scarce, **the fitted cap does not move**, and every other rule
stands — so a bottomless balance still cannot put more on the car than the rules
allow, which is the constraint that actually makes a weekend a choice.

## Qualifying

A `session`, not a game state. The player's flying lap **is** a time trial: one car,
the existing lap timing and validity, and ONE timed lap (`lapsTarget = 1` in
the qualifying branch of `startRaceBody()`, `js/game.js`). There is no standing out-lap:
`js/race/flying-start.js` drops the car in on the road before the line at speed and
hands it over, and the lap clock starts at the line crossing, so the lap that counts
is a flying one.

The rest of the field is **modelled**, not driven — a full AI field round a real
lap costs a second or more of frozen UI on a phone. `lapTime()` inside
`Quali.create()` (`js/race/quali-model.js`; create-local, not exported) is a
quasi-steady lap simulation: the cornering limit at each sample, a forward pass for
what the car could accelerate to, a backward pass for what it must brake for. It
reads the same `LAT_MAX`/`BRAKE` the driving model uses (acceleration through
`G.aTop()`, the pace-scaled ceiling, so it matches `G.vTop()`) and the same
curvature the road is built from, so a simulated time and a driven one land on one
scale without a per-track fudge factor.

`gridUp(preOrder)` takes the classification. **Map it onto the live cars by
`driverId`** — `startRace()` calls `makeCars()` again, so the car objects the
classification captured are orphans by the time the grid is built. Handing those
over places cars nobody is driving and leaves the real field at `prog: 0`, where
`fieldState()` reports `Teams.LIST` order and looks plausible enough to fool a
careless check. `Quali.order(live)` returns `null` unless every car maps.

A one-off Grand Prix defaults to its hardcoded P12 start, but the persisted
`raceGrid` race-settings GRID row can qualify one (`gridFromQuali` accepts either a
championship with `SeasonCal.quali()` on, or a qualifying grid rule outside time
trial; `raceQuali` is the boolean VIEW of that rule the lobby still ships).
The rule is applied by `gridOrderFor()` to whatever order the session produced:
`tier` (the P12 pace order), `quali`, `rev10` (the qualifying top ten reversed —
Formula 2's sprint rule, never an F1 one), `revchamp` (the standings inverted,
championship only) and `random` (one `simRnd()` per car, the same single draw
`gridUp()` would have spent). A championship weekend that qualifies ignores the
rule. A championship with qualifying OFF has its own rule, `champGrid`
(`apex26.champGrid`, default `champ` = STANDINGS: the drivers' championship order,
FIA 2026 SR B2.5.4(a) / B2.3.4(a); round 1, before anyone has scored, keeps the
default pace order, and drivers on zero sit behind every scorer in pace order —
`SportingRegs.champOrder`). A saved `revchamp` carries over; the one-off's rule
is untouched. SEASON quali is format-gated — a weekend format can turn quali off
or add a sprint. A SPRINT weekend with qualifying on qualifies TWICE: SPRINT
QUALIFYING grids the sprint, and the Grand Prix runs its own session
(B2.2.1, B2.4.1(b)); `SeasonCal.award()` drops `qualiOrder` after either leg. With
qualifying off the GP no longer copies the sprint result (the old `sprintOrder`
save field is dropped on load; an old mid-weekend save that already qualified
keeps that order for its GP).

**Sprint weekends are a standalone-Season format; a career never sprints.**
Season SETUP's SPRINT RACE row (`js/career/season-ui.js`) offers OFF, ON (every
round) and SPRINT ROUNDS (only the rounds marked SPRINT in the calendar list,
`sprintIds`). A sprint runs a third of the race distance (`SPRINT_FRAC`, at
least `SPRINT_MIN` = 2 laps) before the Grand Prix and pays `SPRINT_POINTS`
(8-7-6-5-4-3-2-1). Both legs score into one round's `roundPts`. All of it sits
behind `fmtActive()` in `js/career/season-cal.js`, which is true only when
`flow === "season"`. So `sprintOn()` is false in a career save, and a career
weekend is always qualifying then the Grand Prix. The career code still reads
`sprintOrder` and `stage` (`Career.objectiveLocked()` and the season rollover
in `js/career/career.js`), but only to stay safe on shared season fields.

**Every round qualifies, and the classification never outlives its weekend.** Two
bugs came out of getting that wrong, and both looked like working grids:

- The results screen's NEXT ROUND went straight to `startRace()`, so only the round
  entered through race settings was ever qualified for. Rounds 2–24 of a season
  lined up on round 1's classification — which `Quali.order()` dutifully remapped
  onto the new cars by `driverId`, producing a plausible grid for a session that
  never happened. NEXT ROUND opens the sheet for a championship now;
  `openQuali()` clears the previous classification, then `quali.begin()`
  restores a persisted driven order from `season.qualiOrder` (the sheet-reopen
  fix) — the weekend's order is dropped by `SeasonCal.award()` at round close.
- `gridUp()` accepts any `preOrder` whose length matches the field, and the
  classification survived `quitToMenu()` — so the next **Grand Prix** started on a
  season's qualifying order, silently losing the P12 climb that mode exists for.
  The read is gated on `gridFromQuali()` rather than on every exit having
  remembered to clear (that gate includes the GP `raceQuali` path above).
  `quitToMenu()` clears the in-memory classification only — the persisted one
  stays until award/abort, so CONTINUE keeps the grid.

## Debug hooks

```js
__apex.info()                 // + flow, session, career
__apex.career()               // the save, or null
__apex.career({teamId, seat, name, code, num, seed})   // start one, skipping the UI
__apex.career(true)           // resume and open the hub
__apex.careerState()          // compact snapshot
__apex.careerMoney(n)         // get/set the balance
__apex.careerReset()          // wipe the save
__apex.careerSim(n)           // settle n rounds WITHOUT driving, through the real
                              //   settleRound(). Needs a track + grid staged, and
                              //   reuses that ONE circuit for every round — the
                              //   per-round variation is the seeded draw, not 24
                              //   headless track rebuilds
__apex.careerRollover()       // force the rollover -> {champion, offers, history}
__apex.ratings(code?)         // five axes + overall; no args = the whole grid
__apex.qualiSim(playerTime?)  // the lap model for the loaded track, NON-destructive
__apex.carAt(i)               // + code, seat, tierV, skill, ratings,
                              //   retired, dnf, dnfAt, finPos
__apex.reliability("real")    // the RELIABILITY setting — off | low | real
__apex.retirements()          // the armed plan: who stops, why, and at what
                              //   fraction of race distance
__apex.retire(1, "gearbox")   // retire a car NOW (no arg = the player)
```

## Career history (`#career-history`)

A career that has run three seasons used to show no trace of the first two. This
screen is the record: **CAREER TOTALS** — seasons, race starts, wins, podiums,
points, championships, best championship finish, teams driven for — then **SEASON
BY SEASON**, one `.res-row` per archived year, newest first.

**The totals are a stored tally plus the live season.** `careerTotals()` in
`js/career/career-ui.js` reads `career.tally` (written as each season is archived)
and adds the season in progress from `career.results` and `career.season.pts`.
It does not sum `career.history`, which keeps only the last `HISTORY_MAX` seasons
and supplies just the best championship finish and the teams driven for.

Race starts are `tally.starts`, counted under each season's own calendar; a save
from before that field estimates its closed seasons from today's. Only `__apex.careerRollover()` can archive a short season,
and it is a debug hook. Best championship is over **finished** seasons only — a
mid-season standing is not a career best.

The way in is a **card at the foot of the hub's left column** (`.cr-record`), not a
fourth button in `#cr-foot`. At 844x390 the sheet's left column — which is what the
foot sits inside at two-column widths — is ~370 px, and four buttons at the shared
`.sheet-foot .bigbtn` 110 px floor need ~440 px, so a fourth wraps the action bar
and costs a button's height out of a 390 px-tall screen. A card also states what it
opens, which a row of exits cannot.

Registered in all three screen registries — the `UiLayers` layer list
(`js/ui/layers.js`, which MenuNav reads), `ScrollFade.SCREENS`, and
`AriaState.ROOTS` — or it silently loses keyboard nav, scroll
fades and screen-reader state. Styles are in `css/career.css`; the season rows are
the shared `.res-row` vocabulary, podium classes included, so a title-winning year
lights up gold with no new CSS.

## Tests

The browser specs are in the `test:modes` group (`tests/groups.json`; there is no
`test:career` group):

- `tests/specs/career.spec.js` — the mode axes, the save and its migration, the
  isolation guarantees (*"career team development does not reach a Grand Prix"*), a
  settled round, the ratings, the R&D garage, MY TEAM's two cars and its wage bill.
- `tests/specs/career-season.spec.js` — the objectives, reputation, the rollover,
  the market and the contracts, career history, and RELIABILITY: *"OFF is the shipped
  default and nothing ever retires"*, *"a seeded season retires the same cars for the
  same reasons every time"*, *"a retirement classifies below every finisher and scores
  no points"* and *"the reliability draw does not move the sim RNG stream"*.
- `tests/specs/career-hub.spec.js` — the CAREER MODES picker and slots, the hub,
  extra funds, the hire's contract.
- `tests/specs/quali.spec.js` — qualifying.

`tests/specs/ui-audit.spec.js` (`test:gallery`) screenshots the career picker, setup,
guide, hub and offers sheet in both orientations.

Agents do not run these locally (AGENTS.md rule 5): a pushed PR gets the
change-aware selected browser legs on CI (`tools/ci/select-specs.mjs` maps
`js/career/` edits onto these specs; a garage edit also selects the `car` specs). A
whole-group run (`remote-group.mjs modes`) is Bryce's opt-in.

## Upgrade parts — the catalog

The upgrade categories, the 780 cr `Parts.BUDGET`, and the measured effect of each on
the four stats. Extracted from the agent brief. `AGENTS.md` keeps only the rules another
subsystem has to respect.

---

**THE ERS PART RUNS THE BATTERY.** Every category moves the four stats
(`speed`→`vmax`, `accel`→`ACCEL`, `cornering`→`LAT_MAX`, `braking`→`BRAKE`), and
every category has real spread — but ERS's options *describe* battery behaviour
("harvests extra energy under braking", "maximum recovery window", "immediate
deployment") and for a long time did none of it. `Parts.ersProfile(setup, team)`
returns two 0..1 axes read from the catalog: an option may set explicit
`deploy` / `regen` (0..1 battery biases); otherwise `deploy` falls back to the
option's `accel` span and `regen` to its `speed` span. SIGNATURE rows inherit
explicit axes from their `equivalent` when unset. They drive
`drainFor`/`regenFor`/`otTimeFor` in game.js. Measured:

| ERS part | deploy / regen | boost lasts | recharge | OT push (0.5 MJ) / cooldown (until 2026 rules) |
|---|---|---|---|---|
| `harvest` | 0.00 / 0.43 | 3.8 s | 5.4 s | 3.2 s / 14.0 s |
| `standard` | 0.22 / 0.29 | 4.3 s | 5.9 s | 3.6 s / 12.9 s |
| `overcharge` | 1.00 / 1.00 | 7.1 s | 4.0 s | 5.2 s / 9.0 s |

AI cars use the team's `FACTORY_PRESETS` aero/ERS (SIGNATURE equivalents
already differ). A car with no resolved setup still sits at the midpoint.
`physState()` reports `ersDeploy`, `ersRegen`, `drain`, `regen`, `otTime`,
`otMJ`. (The cooldown column is historical: since the 2026 Overtake rule there is
no lockout — one 0.5 MJ allowance per earned lap, js/race/overtake-mode.js.)

`Parts.CATALOG` — an **array** of category objects (ordered, not keyed by id):
`engine`, `aero`, `suspension`, `brakes`, `tyres`, `ers`, `gearbox`, `fuel`,
`exhaust`, `floor`, `cockpit`, `wheels`. Each
category is `{ id, label, options:[…] }`; each option has
`{ id, label, cost, desc, speed?, accel?, cornering?, braking?, supplier? }`.
Budget = 780 cr (`Parts.BUDGET`) for a non-career garage build; in career the
cap is `Career.budget()` instead (works-car cost × the RAISE THE CAP multiplier,
clamped by the catalog-derived `budgetCap()` — see *Economy and R&D* above) and the
unlimited toggle is ignored (`js/garage/setup-sheet.js`). `Parts.getMods(setup, team)`
takes a `{id, engine}` team object and returns `{speed, accel, cornering,
braking}` multipliers. A human car races on `Parts.playerMods`, the same figures divided by the team's works
build, so the factory car is ×1.0 (PHYSICS.md §Parts parity). Supplier-exclusive options (e.g. `manu_mercedes`) are
only shown when `team.engine` matches. `unlimitedBudget` (localStorage
`apex26.unlimitedBudget`) removes the 780 cr cap outside career.

Every option also carries a parametric `visual` **recipe** consumed by `Car3D`
(`getVisualTiers().._visual`); `VISUAL_FIELD_REGISTRY` names the one consumer of
each recipe field, and `tests/specs/parts-physics.spec.js` fails on an unregistered or
stale field, a duplicate recipe within a category, or an engine that repeats
another's six-field bodywork shape. The newer STRUCTURE knobs are
`aero.plate/casc/swan/tvane` (endplate profile, cascade count, swan-neck mount,
T-wing), `aero.duct/board/slot` (2026 upper pod ram, in-wash wakeboard, floor
mouse-hole), `engine.chimney`, `brakes.scoop`, `ers.conduit`, `fuel.filler`,
`exhaust.pipes/bore/flare/wastegate/wrap` and `floor.fences/fenceH/skid/edgeLip`
— each defaults to the shipped geometry, so an option written before them is
unchanged. EXHAUST and FLOOR took over geometry that used to be hardcoded (the
tailpipe derived from `engine.twin`, and a fixed five-fence floor edge); both
still derive exactly that when their recipe leaves the field at its default.

Prefer knobs that change WHAT EXISTS over knobs that scale what is already
there. A category whose recipe is all scalars gives every team the same part at
a different size — `tyres.shoulder`, `brakes.discFace` and `suspension.rocker`
exist because those three read as near-identical across the grid without them.

**SIGNATURE options** (`tag: "SIGNATURE"`, `teams: [id]`) are cost- and
physics-identical clones of the universal option named in `equivalent` — they buy
a distinct mesh, never an advantage, and the test suite enforces that. Every team
fields one in every category via `FACTORY_PRESETS`, except the four on a
manufacturer-exclusive FACTORY power unit (that unit is already team-unique).
`FACTORY_PRESETS` drives AI meshes and the works aero/ERS the AI now runs, and
seeds a new career save's `owned` + `fitted` build via `Parts.getFactorySetup`
(`js/career/career.js`); a non-career garage build still goes through the
garage, not this table.

---

## Design notes

Moved verbatim from code comments in `js/career/career.js` (2026-11-10) to keep the boot wall inside its byte budget.

### Winter driver development (`career.js`, above `CRAFT_DEV`)

```text
One winter of driver development. Three additive terms, each saying something
different, because a single "form" number produces a grid that only ever sorts
itself into the order it already had:

GROWTH  where a driver is in their arc. `experience` is the age proxy — a
30-rated rookie gains ~+2.7 a year, a 100-rated veteran loses 1.5.
FORM    did the season beat what the CAR should have done. Bounded ±3, so a
great year in a bad car is worth more than a title in the best one.
NOISE   development is not a formula. ±2, from the stateless career hash.

THE PLAYER'S `craft` AXIS IS THE ONE EXCEPTION, and it is the whole point of
measuring race craft. For an AI seat every axis has to be inferred from the
result, because there is nothing else to go on. For the player there IS: a
season of settled rounds that recorded how each one was driven. Taking their
craft drift from that instead of from half their pace drift is what closes
the loop — drive cleanly and the rating that feeds the silly season
(`overall()` ranks the grid with it) and a simulated round's race-day swing
moves with the driving, not with a dice roll. Same ±3 bound as FORM, so it
is a season's worth of evidence weighted like a season's worth of results.

Stored as per-axis deltas over the shipped DriverRatings table, never absolutes,
so updating the real 2026 ratings never invalidates a save.
```

### The contract rival (`career.js`, above `rivalSeatFor`)

```text
WHO THE RIVAL IS. Ranked by the rating the grid already races on, so the
benchmark is a driver you are actually close to rather than a random seat:
a backmarker is no promise and the championship leader is not a contract, it
is a wish. Your own garage is excluded — that is beatMate's job, and a
contract that quietly duplicated it would read as two goals and settle as one.
"Your own garage" is the garage the contract is FOR — the OFFERED team — and the
player is rated at that team's tier: a move offer used to name a rival from the
pool of the team being LEFT, then sign a different one (and often the new
team-mate) once career.team had moved.

AMBITION MOVES THE RIVAL, not a threshold. champPos shifts its target position
by AMBITION.delta; here the same delta walks the ranked list, so ambitious
(-3) names someone three places quicker and modest (+3) someone three slower.
One lever, no second balance number invented for this kind.
```

### Ambition (`career.js`, above `AMBITION`)

```text
THE PROMISE YOU MAKE WHEN YOU SIGN. Without it a contract's season goal is
one number the game chooses for you — expectedFinish(team) — and the only
lever on a career that feels too easy or too hard is the AI difficulty race
setting, which is per-race and blunt. Ambition is the same dial taken from the other
end: you tell the team where you will finish, and the paddock prices it.

THE MIDDLE RUNG IS THE LEGACY CONTRACT — delta 0, rep 5, mv 12, the legacy
GOAL_REP/GOAL_MV exactly — so a deal signed before this existed
carries no `ambition`, reads as index 1 through ambIdx(), and resolves
byte-identically. That is why this table is ordered and indexed rather than
keyed, and why no CAREER_V rung is owed for the new field.

PAID IN REPUTATION, NOT CREDITS, and deliberately. The settlement comment in
rollover() says a per-season cash bonus would go stale against
tools/car/career-economy.mjs and every figure in docs/CAREER.md. Reputation
and market value are the better currency anyway: they are what decides which
seats offerBar() opens next winter, so promising more buys a better car
sooner, and missing costs you rungs on the ladder the hub shows all season.
```
