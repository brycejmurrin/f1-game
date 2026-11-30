# Staging pass 2026-11-30c: tonight's hunts and the UI survey, batched

Kind: decision · Re-measure-by: 2026-12-07 (re-check: by then each batch below has landed, been claimed or gone stale)

Bryce's ask (2026-11-30 ~11:02Z, relayed by the orchestrator, task `plan-staging-2026-11-30c`): "Launch 10 more hunters
planners gardeners architects etc". This is one of the planners. It turns the un-batched staging rows into
batch issues, in the shape set by `ISSUE-TRIAGE-2026-11-30b.md` (PR #7690).

- **Tree:** the deploy tip `3f87fef6`. The brief named `fdabaa92`, which is an ancestor of this tip.
- **Sources:**
  - the UI survey #7694 (16 rows at 852×393; gallery <https://claude.ai/artifact/MeibLTk9hvJLYvfnQ3iTPx>);
  - the `## Batch proposals` of the hunts #7660 (input), #7662 (net and Data Hub), #7663 (track designer, drills
    and share), #7664 (audio and fx), and #7665 (car and garage). #7665 is the source of the garage batches H12-H15.
- **Rules:**
  - D-059: a staging issue closes at hand-off, with a row ledger;
  - the B1 batch shape: at most 3 members, from one area or the same files;
  - D-033: open PRs may share files.
- **Cap:** 29 batches were open against the D-059 cap of 30. Bryce's 11:02Z ask lifts the cap for tonight.
- **GitHub writes:** relay 1 (21 batches #7708-#7728 and 2 park comments) was posted by the orchestrator at
  ~11:38Z, after #7632 merged at 11:35:59Z. This session posted the closes and the PR itself.
  The relay 1 bodies are on branch `claude/triage-relay-2026-11-30c` (`relay/triage-2026-11-30c/`), which is not for
  merge.

## Method

1. The hunted slices are unchanged between the hunt tip `23411a7a` and `3f87fef6`. `git diff` is empty for js/input,
   js/net, js/data, js/editor, js/learn-drills, js/share, js/audio, js/fx, js/car, js/garage and js/game.js.
   No CSS file has changed since the survey tip `5b6e5f10`.
2. Five `finding-verifier` runs re-read every cite on `3f87fef6`:
   - **44 hunt rows:** all CONFIRMED, none stale or refuted. Some carry a caveat:
     - #7663 row 3 reads as intended;
     - #7664 row 2's closed-context premise is NEEDS-BROWSER;
     - for #7664 rows 3 and 6, the code path is confirmed but was not traced end to end.
   - **16 survey rows:** none stale or refuted. 10 are CONFIRMED in code. 6 are NEEDS-BROWSER, resting on the survey
     captures: rows 3, 7, 8, 9, 15 and 16. Rows 5 and 6 had their cite corrected (see U04).
   - **Survey cites the verifier corrected:**
     - row 3: `.sheet` is at `components.css:156`/`:201`, not `dialogs.css:60`;
     - row 4: `loading.css:86-95`, where `--plate-opaque` is 74% alpha;
     - row 5: the landscape dock rules, not the portrait rules at `touch-controls.css:392`.
3. Fold check. The only open batch that edits a file these rows touch is #7674, for `css/touch-controls.css` (survey
   row 5). #7674 already has 3 members, so the row went into U04 with a rebase note. No other open batch shares a file
   other than `js/game.js`: H09 edits the render fx block, away from the open PRs' edits.

## Filed batch issues (launch order)

Ranking:
1. player-facing bugs before perf, and perf before tidy;
2. no wait on an open PR first;
3. one batch per file family at a time.

| rank | id | issue | members | area | waits on | model |
|---|---|---|---|---|---|---|
| 1 | H13 | #7720 | #7665 rows 2, 4, 7: phone prebuild released (RACE! freeze), room key, crew rig | garage | — | Opus |
| 2 | H12 | #7719 | #7665 rows 1, 3, 10: livery atlas rebuilt every frame, race rim, wheel key | garage | — | Opus |
| 3 | H09 | #7716 | #7664 rows 1, 6, 9: fx emitters fed raw dt while paused, latched sparks, hypot | render | — | Opus |
| 4 | H04 | #7711 | #7662 rows 2, 3, 6: host-left rules, clock-step blanking, nostr count | net | — | Opus |
| 5 | H07 | #7714 | #7663 rows 2, 5, 8: FIX ALL grade wall, drag nudge, comment | track | — | Opus |
| 6 | H06 | #7713 | #7663 rows 1, 7: unclean drill runs score, setup.laps | race | — | Sonnet |
| 7 | U04 | #7726 | #7694 rows 5, 16, 6: dock in the safe area, title row, ENDURANCE tile | ui | rebase on #7674 if open | Sonnet |
| 8 | U03 | #7725 | #7694 rows 2, 15: garage dock over the sheet, My Team customise | ui | — | Sonnet |
| 9 | U01 | #7723 | #7694 rows 3, 4, 1: see-through standings and loading card, export button | ui | — | Sonnet |
| 10 | H11 | #7718 | #7664 rows 2, 7: voicesLive on rebuild, rain with SFX off | audio | after H10 (#7717) | Sonnet |
| 11 | H10 | #7717 | #7664 rows 3, 4, 5: limiter before auto upshift, synth blip, synth rivals | audio | — | Opus |
| 12 | H05 | #7712 | #7662 rows 1, 5, 4: WATCH slot, telemetry rejection, New Year flip | net | — | Sonnet |
| 13 | H01 | #7708 | #7660 rows 2, 3: pad pause frame still drives | input | — | Opus |
| 14 | H02 | #7709 | #7660 rows 1, 5, 6: stale phone edges, decode allocs, dead hook | input | — | Opus |
| 15 | U05 | #7727 | #7694 rows 8, 9, 14: Photo Studio pad, flyby editor, camera tuner rows | ui | — | Sonnet |
| 16 | U02 | #7724 | #7694 rows 11, 12, 13: Data Hub column, selects, gaps | ui | after U01 (#7723) | Sonnet |
| 17 | U06 | #7728 | #7694 rows 10, 7: double disclosure arrows, designer point row | ui | after H07 (#7714)/H08 if designer.js | Sonnet |
| 18 | H14 | #7721 | #7665 rows 5, 6, 12: Sprint Soft band, flags, arrival guard | garage | — | Sonnet |
| 19 | H15 | #7722 | #7665 rows 8, 11, 9: garage and cockpit per-frame allocations | perf | after H14 (#7721) | Sonnet |
| 20 | H03 | #7710 | #7660 rows 4, 7: pad rest cap, dead steer setters | input | after H01 (#7708) | Sonnet |
| 21 | H08 | #7715 | #7663 rows 4, 6, 9: share blob, country slice, randomise seed | track | after H07 (#7714) | Sonnet |

U04 and U03 rank above the other UI batches because they sit on Bryce's own phone cell: the HUD buttons, the title
screen, and the garage at UI SIZE 115.

Open batches after this pass: 29 + 21 = **50** (the cap is lifted for tonight). The hunts still in flight are not counted.

## Parked and not filed

- **#7148** (a question for Bryce): #7663 row 3, Dive RETRY keeps the earlier guess. `dive.js:138` says "a new higher
  run asks again". Line to paste: `decision: 7663 row 3 <A|B>`, where A keeps the guess and B asks again.
- **#7151** (refactor backlog): #7665 row 13, the `GREY` copy in `scene-dress.js:643`.
- **Dropped:** #7664 row 8, the `grade-tint.js` hue/sat arrays. It is negligible, per the hunter's own note. Fold it
  into any later `js/fx/` PR.
- **Runtime-hunt suspects** (skill `runtime-hunt`; not filed):
  - #7660 N1: `hold-buttons.js` calls `elementFromPoint` on every pointermove;
  - #7662: transport `gathered()` misses the null candidate;
  - #7665: the `car-mesh.js:10` FIFO size on a career grid;
  - #7664: a one-frame dip when the engine samples swap.

## Staging issues closed (D-059)

#7660, #7662, #7663, #7664, #7665 and #7694. Each close comment carries a row ledger: row → batch, park or drop.

## Wave 2: the new hunts

The new hunts are batched as the orchestrator forwards them. Each one first gets a fold check, then a finding-verifier
pass on the tip. The new batches are added to this table.

| id | issue | members | area | waits on | model |
|---|---|---|---|---|---|
| P1 | #7732 | #7705 rows 1, 6, 7: manual-gearbox rescue gear, player paceVmax, banking calls | physics | rebase after #7647/#7695/#7699 (`rescuePlayer`) | Opus |
| P2 | #7733 | #7705 rows 2, 3: flatSpot from the κ lock, stale `_wsV` | physics | — | Opus |
| P3 | #7734 | #7705 rows 4, 5: dead `fuelLoadMul`, BAND_CEIL comment | physics | — | Sonnet |
| R1 | #7745 | #7735 rows 1, 4: a refused grid cue is never re-offered, quiet queued cards | race | — | Sonnet |
| R2 | #7746 | #7735 rows 2, 3: retire place before the rank update, spotter closure | race | — | Sonnet |
| R3 | #7747 | #7735 rows 5, 6: one nextSlot helper, COMMIT_M comment | race | after #7671 / PR #7698 | Sonnet |
| S1 | #7748 | #7736 row 1, #7737 rows 2, 7: settings import reload, CAREER FILE cleanExtra, registry own-keys | career | — | Opus |
| S2 | #7749 | #7736 rows 2, 4, 3: deep-link staging, unknown door, CVD set twice | ui | — | Sonnet |
| C1 | #7750 | #7737 rows 1, 5, 9: rollover throw, UNLIMITED brief copy, dead identity/export | career | — | Opus |
| C2 | #7751 | #7737 rows 3, 4, 6: GO vs a pending hire, badge toast, orphan careerSetup keys | career | after #7750 | Sonnet |
| C3 | #7752 | #7737 row 8: title rounds()/canRace() read the setup cfg | career | — | Sonnet |
| G5 | #7753 | #7738 rows 1, 9: trophy cabinet at 5+ wins, unused scene.js names | garage | rebase after #7720 | Sonnet |
| G6 | #7754 | #7738 rows 2, 5, 7: previewKey parts read, double garageCtx, typeof guards | perf | after #7722 | Sonnet |
| G7 | #7755 | #7738 rows 6, 8: CUT fallback copies, elevation clamps | garage | after #7754 | Sonnet |
| G8 | #7756 | #7738 rows 3, 4: setup-sheet per-option lookups, syncDeps | perf | — | Sonnet |
| G9 | #7757 | #7738 rows 10, 11: car3d dead arms, isVisor copy | garage | — | Sonnet |
| G10 | #7758 | #7738 rows 12, 13: car-wheels latent nut colour and rotor count | garage | — | Sonnet |

- **#7705 (js/physics):** verified on `24d7378d`, 7 of 7 CONFIRMED. There was no fold, because #7676 already has 3 members.
  N1, the end-face strike booked at about 1/5 of its severity, is a runtime-hunt suspect. #7705 is closed with a ledger.
- **#7735 (race), #7736 (ui logic), #7737 (career and saves), #7738 (garage and car):** verified on `24d7378d`. All 32
  rows are CONFIRMED (rows 12 and 13 of #7738 are latent).
  - No fold was possible: the same-file open batches (#7720, #7721, #7722, and #7671's `pit-lane.js`) are full or
    in flight. #7736 row 1 and #7737 row 2 share `settings-export-body.js`, so they went into one batch (#7748).
  - Not filed: #7736's per-device screen-looks design question (Bryce's call); #7738's two NEEDS-BROWSER rows
    (pinGarageRes, `role` reflection).
  - All four hunts are closed with ledgers.
- **Open batches:** 68 at ~11:47Z (`search/issues`, label:batch). That count includes batches filed by other sessions.

## Next

The five new hunts (js/race, js/career and saves, garage scene and car, js/ui logic, js/physics) are batched as the
orchestrator forwards their numbers. All five are done (#7705, #7735-#7738). Each one first gets a fold check against this table.
