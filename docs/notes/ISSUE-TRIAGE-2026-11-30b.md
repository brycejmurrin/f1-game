# Issue close-out 2026-11-30b: verdicts, filed batches and the launch order

Kind: decision · Re-measure-by: 2026-12-07 (re-run the close-out; by then the wave below is filed or stale)

Bryce's ask (2026-11-30 ~09:12Z, relayed by the orchestrator, task `issue-closeout-batches-2026-11-30b`): "In the mean time
launch 5 opus hunters, 2 gardeners, 5 workers and 1 to close out and plan issues in batches". This is the "1 to close out
and plan". It follows the 00:45Z pass in `ISSUE-TRIAGE-2026-11-30.md`.

- **Tree:** the deploy tip `23411a7a` (red: perf-frametime heap, fix #7659).
- **Issues:** 88 open at 09:10Z (`search/issues`).
- **Merged PRs read:** all 715 merged since 2026-11-24.
- **Rules applied:** D-059 (a staging issue closes at hand-off), AGENTS.md §Coordination, and the B1 batch shape (at
  most 3 members from one area or the same files).
- **GitHub writes:** none from this session. The working-tree guard apply in the brief was reverted at ~09:21Z on the
  orchestrator's instruction, after a classifier refusal on another worker. Every write went to the orchestrator as a
  relay block (Bryce's "orchestrator relay" choice). The bodies and the manifest are on branch `claude/closeout-relay-2026-11-30b`, under `relay/closeout-2026-11-30b/`.

## Method

1. Mechanical inputs were saved to `scratch/triage/` (gitignored):
   - every open issue's body and comments;
   - the 715 merged PRs, with a map from each open issue to the merged PRs that cite it;
   - `pr-board.mjs --json` and `ready-sweep.mjs --json`.

   The merged-PR map was built mechanically, not by `prior-art-scout`.
2. Six read-only judge subagents took batches of at most 12 issues, three at a time. 69 issues were judged this way. I
   settled the other 19 by rule: the exempt, rolling and epic issues, plus the claimed issues whose PR is open.
3. Three `finding-verifier` runs re-read the 45 cites behind the batch members on the tip. 38 were CONFIRMED and 7 were
   REFUTED or partly refuted. I dropped the refuted rows or fixed their cites, and each dropped row is named in its
   batch body:
   - #7403 row 20;
   - #7407 item 8;
   - #7616 rows 4, 5, 12 and 19;
   - #7493 Q3b;
   - #7495 row 1: its cite is corrected, and the defect stands.
4. **Relayed answers.** The 2026-11-30T01:15Z `decision:` comments carry the app marker. They relay Bryce's
   AskUserQuestion answer "Accept all picks", so I treated them as decided, with the same standing as D-059's own
   relayed answer. These relays are on 13 issues: #5653, #7411, #7492, #7493, #7495, #7497, #7500, #7505, #7506,
   #7509, #7515, #7517 and #7550. They are not yet recorded in `docs/DECISIONS.md`.

No Bryce-own comment has been posted since 2026-11-28T03:09Z.

## Verdict counts

| verdict | n | issues |
|---|---|---|
| CLOSE (staging complete) | 8 | #7437 #7399 #7502; the five 11-30 hunts #7611 #7612 #7613 #7615 #7616 once B01-B19 exist and their PARK rows sit in #7148/#7149 |
| DONE (non-staging) | 0 | none: every built non-staging issue had already closed via its PR |
| STALE-EDIT | 2 | #7405 (1a built by #7421; 1b, 1c, 2 open, relaunchable as is) · #7070 (P1b only, PROTECTED; strikes already posted 01:02Z) |
| STAGING-NEEDS-CARVE | 46 | #5316 #5653 #6552 #6563 #6569 #6570 #6582 #6602 #6609 #6795 #6860 #7310 #7319 #7332 #7335 #7338 #7341 #7344 #7347 #7351 #7385 #7387 #7395 #7396 #7397 #7400 #7401 #7404 #7407 #7408 #7411 #7420 #7432 #7471 #7473 #7489 #7492 #7493 #7495 #7497 #7500 #7505 #7506 #7509 #7515 #7517 |
| STILL-OPEN | 32 | exempt or rolling: #1780 #2394 #3899 #7148 #7149 #7151 · epics: #1566 #6545 #6547 #6559 #6884 · deferred: #2945 · claimed with open PR: #7635 #7636 #7638 #7639 #7642 #7643 #7657 · waiting or unclaimed: #6515 #6901 #7047 #7048 #7089 #7090 #7109 #7403 #7464 #7550 #7631 #7653 #7655 |

There were no STOP conditions:
- no close contradicts a Bryce `decision:`;
- no issue carries `hold`;
- every label on a close target was set by an agent (`labeled` events, app `claude`);
- 8 closes, under the cap of 15, each with a row ledger.

**Intake.** The `batch` backlog was 9 before this pass and is 28 after B01-B19. That is under the D-059 pause of 30, so
46 staging issues keep rows that are not filed yet. They close as the wave below is filed, once the backlog drains.

## Filed batch issues (launch order)

Ranking:
1. player-facing bugs before perf, and perf before tidy;
2. batches with no wait on an open PR go first;
3. one batch per file family at a time.

Issue numbers come from the orchestrator's relay reply (2026-11-30 09:48Z: #7671-#7689). The closes, parks and carve comments were posted at the same time, and the draft PR is #7690.

| rank | id | issue | members | area | waits on | model |
|---|---|---|---|---|---|---|
| 1 | B01 | #7671 | #7495 rows 1-3: late weather stop, defend vs lapped, lane home | ai | — | Opus |
| 2 | B13 | #7683 | #7492 P4, P11a, P11b: SRI no-retry, title before backend | core | — | Opus |
| 3 | B05 | #7675 | #7497 rows 5, 6, 9: undefined tokens, border shorthand | ui css | — | Sonnet |
| 4 | B14 | #7684 | #7493 Q2, Q3a: lamp swap levels, spill eviction, Interlagos lake | render/track | — | Opus |
| 5 | B03 | #7673 | #7615 rows 3-6: mirror grade parity | render | — | Opus |
| 6 | B15 | #7685 | #7500 row 2: governor tier climb on a pinned phone | perf | — | Opus |
| 7 | B18 | #7688 | #7407 items 3, 7: GameAudio.enabled, sound button parity | audio | — | Sonnet |
| 8 | B08 | #7678 | #7612: TV director cost, pooled camera outputs, interpolated ghost | camera | — | Opus |
| 9 | B10 | #7680 | #7612 D4, N2; #7611 N4: flyby phone aspect + two pose probes | camera | — | Opus |
| 10 | B09 | #7679 | #7612: rig speed scale, dead helmetShake, photo look restore | camera | after B08 (director.js) | Sonnet |
| 11 | B02 | #7672 | #7615 row 2, #7611 C4: rippled sun spec, puddle WET_ON | render | #7649 | Opus |
| 12 | B06 | #7676 | #7613 rows 7-10 + pit probe | physics | #7647, #7654 | Opus |
| 13 | B07 | #7677 | #7611 A1, A4: gravel edge, kerb KW/KH0 | track | #7648, #7654 | Opus |
| 14 | B04 | #7674 | #7497 rows 7, 8, 10: cascade (tyre chip, cam picker, two chips) | ui css | #7566 | Sonnet |
| 15 | B17 | #7687 | #7403 rows 19, 21, 17: settings search, thumb trainer, bumpDock | ui perf | #7566 | Sonnet |
| 16 | B11 | #7681 | #7616 rows 6, 16, 17, 10: build-props verdicts, billboard seat | track | #7650, #7651 | Sonnet |
| 17 | B12 | #7682 | #7616 rows 7, 15, 11 + palm: fins, unnote, crank plate | track | #7651 | Sonnet |
| 18 | B16 | #7686 | #7616 row 18, #7385 S1, #7387 row 11: scenery build perf | perf | after B11 | Opus |
| 19 | B19 | #7689 | #7616 rows 20-22, 14: circuit scenery tidy, Red Bull motorhomes | track | — | Sonnet |

Already ready and unclaimed, ahead of the new wave where a lane is free:
- #7653 (after #7648);
- #7655 (after #7650 and #7651);
- #7631;
- #7550 (decided A);
- #7405 (as filed).

## Parked today

- **#7148** (Bryce questions, 14 entries):
  - #7611 D3 · #7613 rows 5, 6 · #7616 row 8;
  - #7495 row 7 · #7471 row 14 · #7432 N1;
  - #7408 rows 28-30 · #7400 item 8 · #7351 C8;
  - #7347 R3b, R4 · #7344 12d · #7341 D-A, D-B · #6552 item 10;
  - and the relayed-answer note.
- **#7149** (device checks, 8 entries): #7615 N2 · #7500 · #7464 · #7397 P8 · #7411 (Mac) · #7401 P14 B · #5653/#4790 ·
  #5653/#5125.

## Next wave (file as the backlog drains below 30; at most 3 members each)

These are proposals, unfiled:

| id | members | area |
|---|---|---|
| W-01 | #7495 R4 (paceTrim into the applyVmax scale) + R14 (stale brake-target ref) | ai |
| W-02 | #7497 R14 (forced-colors outline), R15 (--fold-gap units), T (static token/cascade tests) | ui css |
| W-03 | #7347 R1 (M4.wrapMod, decided), R2 (isOut), R5 (WeatherArc.IDS) | race |
| W-04 | #7506 P1 + P8 (sporting-rule and pit-wall goldens, tests only) + P11 (compoundRuleMet) | race |
| W-05 | #7505 R6, R10, R8 (closing-refs pages and `GH-123`, lone skipped run) | tooling |
| W-06 | #7473 R14, G4, SB (shimmer to manual; sw.js routing; stale budget comment) | tooling |
| W-07 | #7471 R6, R7, R15c (worker rules name the TASK lane; handoff hunt ending; worker-prompt reads) | agent-config |
| W-08 | #7420 row 8 (culled-rival basis after the frustum test) + #7387 rows 14, 15 | render/track perf |
| W-09 | #7489 P9a (pure pickTier) + P10 (scene-moods; cross/smooth) | assets/garage |
| W-10 | #7408 rows 31, 26, 27 (decided) | tooling |
| W-11 | #7344 items 1, 5, 3 (HudWrite, Dom.h, RESET_* from SPEC); after #7566 | ui |
| W-12 | #7341 1a, 1b, 3 (ChunkBins keys, dprBase) | render |
| W-13 | #7351 C1, C3, C2 (Career.scored, Teams.byId, backup slot helpers) | career |
| W-14 | #7395 items 2, 4, 12 (settings RULES loop, owns predicate, NetSdp) | net |
| W-15 | #7396 items 5, 6, 9 (driverIndex, LIVE_* constants, pixel-ratio helper) | data |
| W-16 | #7400 item 3 + the 4-follow cleanup (one menu gate; redundant setSteer calls) | input |
| W-17 | #6563 F3 (brake regen × pedal force) + #7397 H3 (one FIXED_DT) | physics |
| W-18 | #5316-Z (Zandvoort pit side +1) | track |
| W-19 | #5653 HUDa + HUDb (re-land the pack-clear coalesce and REL sample); after #7566 | ui perf |
| W-20 | #6609 steps 2 + 6 (boot marks, LazyBundles.need) | core/perf |

Rows still with their staging issue for a later carve:
- every other CANDIDATE row in the judges' verdicts. The previous note's "Still with their staging issue" list stands,
  minus the rows filed above.

**PROTECTED, so Bryce's `config-ok` is needed at draft-green:**
- #7047, then #7048;
- #7070 P1b;
- #7387 T1;
- #7505 P1, P2, R12b;
- #7408 rows 28, 29.

## For the orchestrator

- **Stale `claimed`:** #5653 (11-18).
- **#7464:** not a staging issue. Its Done-when needs the device read now parked in #7149, and its quarantine row
  expires 2026-12-05.
- **#7473 Q2:** the quarantine row expires 2026-12-02.
- **#3899:** keep open while `land.yml` reads `dispatch:merge-pause` from it.

## BRYCE: decisions that would unblock work

Each line is the exact comment he would post. Post them only if the relayed answers above should not stand on their
own:
- record the 01:15Z relay in DECISIONS.md: `decision: 01:15Z relay stands` (one comment, on #7148);
- #7411 desktop tier: `decision: D2 A, D3 A, D4 A, D5 A, D6 A, D7 A` (already relayed; one judge read it as unanswered).

For the new #7148 entries, no agent pick was recorded. He fills in his option:

| issue | line to paste |
|---|---|
| #7611 D3 | `decision: 7611 D3 <A|B>` |
| #7613 rows 5, 6 | `decision: 7613 row 5 <A|B>, row 6 <A|B>` |
| #7616 row 8 | `decision: 7616 row 8 <A|B>` |
| #7495 row 7 | `decision: 7495 row 7 <A|B>` |
| #7408 row 30 | `decision: 7408 row 30 <keep|retire> <names>` |
| #7400 item 8 | `decision: 7400 item 8 <A|B>` |

## Verdict table (all 88)

The full evidence was in session-local judge files (`scratch/triage/verdicts/`, not committed). Each close comment
carries its own row ledger.

| # | verdict | evidence |
|---|---|---|
| #7611 | STAGING-COMPLETE once B02/B07/B10 filed (closed) | #7646 (merged 05:02Z, closes #7640 = B1+B2); tree `js/race/weather-arc.js:180` capLaps uses `SeasonCal.lapsFor`. A2 is in open PR #7654 (#76 |
| #7612 | STAGING-COMPLETE once B08-B10 filed (closed) | #7644 (R1+R3, closes #7637; `js/race/replay-broadcast.js:232` reelCutAt) and #7645 (D1+D2, closes #7641; `js/race/start-lights.js:116-117` c |
| #7613 | STAGING-COMPLETE once B06 filed (closed) | rows 2-4 -> #7635, claimed, open PR #7647; row 1 -> #7642, open PR #7654. |
| #7615 | STAGING-COMPLETE once B02/B03 filed (closed) | row 1 -> #7638, claimed, open PR #7649 (also in train #7656). |
| #7616 | STAGING-COMPLETE once B11/B12/B16/B19 filed (closed) | rows 1, 3, 13 -> #7636 (open PR #7650); rows 2, 9 -> #7639 (open PR #7651). The PR #7650 worker found the Mugello stand -> #7655. |
| #7653 | STILL-OPEN | it depends on open PR #7648 (#7643). There is no `kerbStrips` in `js/circuits/silverstone.js` or `miami.js`, and `tests/unit/kerb-strip-surf |
| #7655 | STILL-OPEN | it depends on open PRs #7650 and #7651 (both touch `js/track/scenery/`). No merged PR cites it. |
| #7631 | STILL-OPEN | both defects are still on the tree: `js/circuits/madrid.js:21` `lengthKm: 5.47` and `js/circuits/mexico.js:19` `gp: "Mexican GP"`. #7621 lef |
| #7550 | STILL-OPEN (decided, unbuilt) | `decision: A` is relayed (app:claude, 01:15Z). Unbuilt: there is no `refillTexture` in `js/render/glx/glx.js`, `js/render/webgpu/wgx.js` or  |
| #7517 | STAGING-NEEDS-CARVE | #7530 built phase 0 (merged 2026-11-28T17:53Z). `decision: D1-D6 A` is relayed (app:claude, 01:15Z). `tools/ci/ready-sweep.mjs` has no queue |
| #7515 | STAGING-NEEDS-CARVE |  |
| #7509 | STAGING-NEEDS-CARVE |  |
| #7506 | STAGING-NEEDS-CARVE |  |
| #7505 | STAGING-NEEDS-CARVE |  |
| #7502 | STAGING-COMPLETE (closed) |  |
| #7500 | STAGING-NEEDS-CARVE |  |
| #7497 | STAGING-NEEDS-CARVE |  |
| #7495 | STAGING-NEEDS-CARVE |  |
| #7493 | STAGING-NEEDS-CARVE |  |
| #7492 | STAGING-NEEDS-CARVE |  |
| #7489 | STAGING-NEEDS-CARVE |  |
| #7473 | STAGING-NEEDS-CARVE |  |
| #7471 | STAGING-NEEDS-CARVE |  |
| #7464 | STILL-OPEN. This is a non-staging bug, and its Done-when nee |  |
| #7437 | STAGING-COMPLETE (closed) | row 3 (the last open row) → #7629 merged 2026-11-30T03:20Z (batch N-10/#7604, Bryce's own `decision: D1 A, D2 A, D3 A, D4 A, D5 A` 2026-11-2 |
| #7432 | STAGING-NEEDS-CARVE | P1-P4 merged (#7439, #7441, #7442, #7456; #7595 later re-pointed fleet roles). Tree: `.mcp.json:42` `"timeout": 300000`; `.claude/skills/ste |
| #7420 | STAGING-NEEDS-CARVE | row 1 → #7429 merged (`tlx-post.js:429` `rt.texture.name = "output"`); rows 4, 5, 9 → #7630 merged (N-04): `tlx.js:2313` `mirrorRecVisible`, |
| #7411 | STAGING-NEEDS-CARVE (judge: BRYCE; the 01:15Z relay answers D2-D7) | phase 1 → #7458 merged (`js/perf/quality-preset.js:43-49` APEX = extreme + `gfxApex`, `contactSS`). No phase 2-13 PR in merged.jsonl. |
| #7408 | STAGING-NEEDS-CARVE | Bryce's own `decision: rows 26, 27, 30, 31 as picked` (02:36Z). Nothing built: no N-16 PR in merged.jsonl; `tools/shot/agent.mjs:347`, `apex |
| #7407 | STAGING-NEEDS-CARVE | Bryce's own `decision: D1 one predicate with flags, D2 leave, D3 registerLayer first` (02:36Z). Nothing built (no merged PR cites #7407; #75 |
| #7405 | STALE-EDIT | member 1a → #7421 merged (`tests/unit/page-closure.test.mjs` exists). |
| #7404 | STAGING-NEEDS-CARVE | rows 7 + 4 (carve 1) → #7624 merged (N-15): `tests/data/settings-live-export-2026-11-25.json` gone, no tracked reference; `tests/helpers/roo |
| #7403 | STILL-OPEN | open PR #7566 (pr-board: ready, `land`, ci success, gate passed) claims rows 2, 10, 11, 14, 15, 16. Built: 1, 4, 7, 8 → #7413; 5, 6, 9 → #74 |
| #7401 | STAGING-NEEDS-CARVE | Bryce's own `decision: D1 C, D2 A, D3 A` (02:35Z). P1 → #7421 merged + batch #7405 (open). No P2-P14 work on tree: no `settings-apply-pin.te |
| #7400 | STAGING-NEEDS-CARVE | items 1, 2, 4 → #7627 merged (N-17); Bryce's own `decision: D1 add mirror …, D2 share the maths and keep both rule sets, D3 one applyTune se |
| #7399 | STAGING-COMPLETE (closed) | row 21 (the last open row) → #7610 merged 2026-11-30T03:14Z (N-01): `js/perf/loop-health.js:250` `reportFatal()`, used at `js/game.js:8556`  |
| #7397 | STAGING-NEEDS-CARVE | Bryce `decision: D1 C, D2 A, D3 A, D4 B, D5 A` (02:29Z, own). P1 = #7446 (merged 11-28; tests/unit/transition-order-vm.test.mjs exists). P2  |
| #7396 | STAGING-NEEDS-CARVE | Bryce `decision: D1 leave (note in ARCHITECTURE), D2 one helper with the cap as a parameter` (02:36Z). Every blocker named in triage (#7326, |
| #7395 | STAGING-NEEDS-CARVE | Bryce `decision: D1 yes (non-DOM jobs only), D2 yes, D3 leave both` (02:35Z). #7633 (N-18, merged 04:41Z) built items 5, 6 and 7 for nostr/s |
| #7387 | STAGING-NEEDS-CARVE | `decision: #7387 row 8 A` (own). Rows 1, 2, 4 = #7426; 6, 7 = #7447; 8, 9 = #7393 (all merged). #7149 lists rows 5, 10, 12 (#7149 "#7387 (bu |
| #7385 | STAGING-NEEDS-CARVE | `decision: #7385 S4 A` (own). S4+S5 #7394, S3/S2-faces/A1 #7409, S6+A2 #7431, A8+A10 #7576 (all merged). #7149 lists N1, N3, N4. S1 unbuilt: |
| #7351 | STAGING-NEEDS-CARVE | no Bryce `decision:` on the issue. #7573 merged (01:38Z), so N-26's gate is clear. Unbuilt: `scored` copies at career.js:1281 and experience |
| #7347 | STAGING-NEEDS-CARVE | Bryce's own `decision: carve R1` (03:07Z, twice). R1 unbuilt: no `wrapMod` in js/core/mat4.js; inline floor-mods at js/race/pit-geom.js:279, |
| #7344 | STAGING-NEEDS-CARVE | no decision needed except 12d. Blockers #7325, #7284, #7304, #7294, #7413 merged. Unbuilt: no js/ui/hud-write.js, hud-fit.js, photo-library. |
| #7341 | STAGING-NEEDS-CARVE | nothing built or filed. js/render/webgpu/wgx-chunked.js:70-72 and :150-151 literal +1024/*4096; shared/frustum.js:142 same key; shared/asset |
| #7338 | STAGING-NEEDS-CARVE | Bryce `decision: B A, C A, D A, F A` (03:07Z, twice). A = #7536 merged; F needs no work (pick A). #7573 merged, so C is unblocked. Unbuilt:  |
| #7335 | STAGING-NEEDS-CARVE | Bryce `decision: #7335 A` (02:35Z). P1 #7334 = #7410 merged (11-28 22:34Z). P2 unbuilt: no own/release registry (no `release(scope` in js/re |
| #7332 | STAGING-NEEDS-CARVE | Bryce `decision: rows 4 B, 5 B` (03:07Z, twice). Row 1 = #7333 -> #7356 merged (groundAt; tests/data/scenery-terrainyat-baseline.json). Row  |
| #7319 | STAGING-NEEDS-CARVE | merged.jsonl has #7331 (R1-R3), #7359 (R4, Bryce's A, agent-relayed), #7381 (R5, R6) and #7579 (R8, R12; R11 recorded as an intentional dupl |
| #7310 | STAGING-NEEDS-CARVE | #7573 (merged 2026-11-30T01:38Z) built R1, R5, R10, R11, R13 and R15. Tree checks: |
| #7109 | STILL-OPEN | the 7-day clock needs #7047 and #7048 merged. Neither is built: TRAIN_IDLE_MIN is absent from .github/ and tools/, and .github/workflows has |
| #7090 | STILL-OPEN (ready, unclaimed, not on pr-board) |  |
| #7089 | STILL-OPEN (ready, unclaimed) |  |
| #7070 | STALE-EDIT (strikes were posted as a comment at 01:02Z; the  | #7206 merged (rows 2 and 6). P1b is unbuilt: .claude/hooks/session-start.sh:90-91 prints `lsp: tsc … (apex-lsp)` (a binary check), and git g |
| #7048 | STILL-OPEN | there is no .github/workflows/revert-*.yml and no helper on the tip. The merge order puts it after #7047, which is unbuilt. |
| #7047 | STILL-OPEN |  |
| #6901 | STILL-OPEN | this is a hold issue for #6883 rows 8-12 and en-XA nowrap. It has no owner or build, and only `en` ships. |
| #6860 | STAGING-NEEDS-CARVE |  |
| #6795 | STAGING-NEEDS-CARVE | #6824 merged (rows 4 and 6; index.html:1799 pace help mentions coast drag). #6923 merged (SLIDE DEAD ZONE). Row 2's copy is not on the tree: |
| #6609 | STAGING-NEEDS-CARVE |  |
| #6602 | STAGING-NEEDS-CARVE (architecture review; D1–D5 answered via | phases 0–3 + D5 merged: #6748, #6655, #6802, #6841, #6646 (all in merged.jsonl / merged-map). Tree: |
| #6582 | STAGING-NEEDS-CARVE (research; D1–D5 answered via relayed As | units built #6586 (2,3,11), #6610 (1), #6594 (7), #6641 (10), #6709 (AP-b), +#7529 fixes. Tree: |
| #6570 | STAGING-NEEDS-CARVE | #6814 (rows 1,7,8), #6807 (rows 2,3), #6810 (row 5), plus #6745. Tree: `js/career/season-ui.js` has 4 `sel-chip` and |
| #6569 | STAGING-NEEDS-CARVE | #6592 (rank 1), #6613 (rank 2), #6689 (rank 3), #6706 (rank 4, `race-flow-fixes-vm` only), #6650 (rank 7). Tree: |
| #6563 | STAGING-NEEDS-CARVE | R1a → #6685 merged. Tree: `js/physics/consts.js:20` `LAT_MAX: 22` (fix 1 unbuilt); `consts.js:14` `BRAKE: 22`; brake |
| #6552 | STAGING-NEEDS-CARVE (Bryce M2, relayed 11-25: items 1–9 in p | item 1 → #6617, #6718, #6739, #6791 (offender ceiling 0). Tree: `tools/lib/stats.mjs`, `tools/ci/lib/junit.mjs`, |
| #6515 | STILL-OPEN (not staging; unbuilt; no open PR; no decision ou | no facade surface id in js/: `js/track/scenery/facade.js` is the neon curtain-wall geometry (SceneryFacade, header |
| #5653 | STAGING-NEEDS-CARVE. The question is decided: `decision: 565 | impact-1 rows dispositioned. #6364 (#6327: legacy saves + year clamp) merged; #4896 → #6191; the rest are PRESENT per |
| #5316 | STAGING-NEEDS-CARVE | built #5287, #5506, #5078, #5511, #5566, #5619, #5620, #5687, #5667, #5626, #6121, #6225, #6329, #6414. Tree: |
| #1780 | STILL-OPEN | exempt (Board) |
| #2394 | STILL-OPEN | exempt (flake tally) |
| #3899 | STILL-OPEN | land.yml still reads dispatch:merge-pause from it |
| #7148 | STILL-OPEN | rolling decisions queue; today’s parks added |
| #7149 | STILL-OPEN | rolling device queue; today’s parks added |
| #7151 | STILL-OPEN | rolling refactor backlog |
| #6884 | STILL-OPEN | epic |
| #6559 | STILL-OPEN | epic |
| #6547 | STILL-OPEN | epic |
| #6545 | STILL-OPEN | epic |
| #1566 | STILL-OPEN | epic, blocked |
| #2945 | STILL-OPEN | deferred by Bryce |
| #7635 | STILL-OPEN | claimed, PR #7647 |
| #7636 | STILL-OPEN | claimed, PR #7650 |
| #7638 | STILL-OPEN | claimed, PR #7649 |
| #7639 | STILL-OPEN | claimed, PR #7651 |
| #7642 | STILL-OPEN | claimed, PR #7654 |
| #7643 | STILL-OPEN | claimed, PR #7648 |
| #7657 | STILL-OPEN | claimed, PR #7658 |
