# Issue triage 2026-11-30: all open issues, verdicts and the next work batches

Kind: decision · Re-measure-by: 2026-12-07 (re-run the triage; by then the batches below are filed or stale)

Bryce's ask (2026-11-30 ~00:45Z, relayed by the orchestrator, task `issue-triage-2026-11-30`): "go through all open
issues and use subagents in batches to decide what has been completed should be edited closed etc so we can plan next
work batches".

- **Tree:** the deploy tip `cbec4492`, after #7558 and #7581 merged. Pages was green at 00:14Z on `6ffc0282`.
- **Issues:** 92 open at 00:45Z (`search/issues`).
- **Merged PRs read:** all 687 merged since 2026-11-24.
- **Rules applied:** D-059 (a staging issue closes at hand-off), AGENTS.md §Coordination, and skill steward
  `references/issues.md`.

## Method

1. Mechanical inputs were saved to `scratch/triage/` (gitignored scratch, not committed):
   - every open issue's body and comments;
   - the 687 merged PRs, with a map from each open issue to the merged PRs that cite it;
   - `pr-board.mjs --json` and `ready-sweep.mjs --json`.

   A Bryce comment is one with `user: brycejmurrin` and no `performed_via_github_app`. Agent comments post through his
   token too, but carry the `claude` app.
2. Eight read-only subagents judged batches of at most 12 issues, against the tree and those inputs. Each wrote
   `scratch/triage/verdicts/batch-<k>.md`, one block per issue with verdict, evidence, ledger, Bryce question,
   remaining rows and flags. The brief is `scratch/triage/BRIEF.md`.
   - The subagents checked each row's cites themselves on the current tree (git grep, Read, lsp), so
     `finding-verifier` and `prior-art-scout` were not called separately.
   - The merged-PR map was built mechanically, not by `prior-art-scout`.
   - For one stretch, four subagents ran at once instead of three.
3. I re-checked every close myself before acting:
   - each cited PR is in the merged list;
   - every label on a closed issue was set by an agent (`labeled` events, app `claude`), so none was Bryce's;
   - the rows parked in #7148 and #7149 are really there.

   Two subagents disagreed on #7399 row 21. I settled it on the tree: CONFIRMED, `LoopHealth.recover()` is at
   `js/perf/loop-health.js:235` and `tick._reported` is never reset at `js/game.js:8556`.

## Verdict counts

| verdict | n | issues |
|---|---|---|
| DONE | 2 | #7452, #7519 |
| STAGING-COMPLETE | 8 | #7313, #7320, #7343, #7345, #7346, #7435, #7459, #7468 |
| STALE-EDIT | 34 | #1566 #5316 #6545 #6547 #6552 #6559 #6563 #6569 #6570 #6582 #6602 #6609 #6795 #6860 #6884 #7070 #7310 #7312 #7319 #7338 #7397 #7399 #7401 #7405 #7420 #7432 #7437 #7464 #7471 #7473 #7478 #7489 #7490 #7501 |
| DUPLICATE | 0 | — |
| STILL-OPEN | 34 | #1780 #2394 #2945 #3899 #5372 #6515 #6901 #7047 #7048 #7089 #7090 #7109 #7148 #7149 #7151 #7332 #7335 #7341 #7344 #7347 #7351 #7385 #7387 #7395 #7396 #7400 #7403 #7404 #7407 #7408 #7460 #7518 #7520 #7594 |
| BRYCE | 14 | #5653 #7411 #7492 #7493 #7495 #7497 #7500 #7502 #7505 #7506 #7509 #7515 #7517 #7550 |

There were no STOP conditions:
- no close contradicts a Bryce `decision:` comment;
- no issue carries `hold`;
- no label Bryce set is changed;
- 10 issues close, under the cap of 15, and each has a named merged PR or a full row ledger.

## Acts on GitHub (this session)

- **Closed completed (10):** #7452, #7519, #7313, #7320, #7343, #7345, #7346, #7435, #7459, #7468. Each closing
  comment carries the PR or the row ledger.
  - Before closing #7459 and #7468, their open questions were copied verbatim into #7148: #7459 row 8 (A/B/C) and
    #7468 D1–D6 (A/B/C). Until then #7148 listed them only by number.
  - #7435's R16, SGSR and SSAO were already copied into #7148 in full.
- **STALE-EDIT:** each of the 34 issues got one comment with its strike ledger (row → merged PR, or REFUTED/STALE with
  evidence). The bodies were not rewritten, so the comment is the record. Whoever next carves an issue strikes its
  body from that comment.
- **Not changed:** every `needs-decision`, `claimed`, `priority` and `blocked` label. The stale ones are listed for
  the orchestrator below.

## For the orchestrator (labels and claims this session may not touch)

- **Stale `claimed`, with no open PR:**
  - #7518: claim 11-28T16:28Z, nothing pushed.
  - #7520: claim 11-28T16:22Z, nothing pushed.
  - #7501: claim 11-28T16:19Z by `session_01BEw9UGhKz9AE356UjFrUbC`, nothing pushed. Its member 3 was built anyway,
    by #7541.
  - #7478: the claimer's PR #7539 merged members 2 and 3. Member 1 is left.
  - #6552 and #5316: old claims.
  - #5372: a Cursor claim from 11-28 with no PR.

  All six are relaunchable; see batches Q1–Q4 and N-series below.
- **`needs-decision` already answered by Bryce's own `decision:` comments** (the label is now stale): #7335, #7338,
  #7385, #7387, #7395, #7399, #7420. Removing it is not this session's call.
- **`needs-decision` with no Bryce `decision:` on the issue:** #7471, #7473, #7489. Their questions are in #7148.
  The #7502 "picks" are agent-relayed and bind nothing.
- **#3899 Dispatch:** keep open. `land.yml` still reads `dispatch:merge-pause` from it, although `dispatch:pause`
  retired (#6549).
- **#6901:** held on #1607 by design. #1607 is no longer open, so check whether the hold still applies.
- **#7594 (auto):** managed by the flake tally, so do not close it by hand.
  - The overlay-live suspect is in flight in #7566.
  - The settings-reload suspect has no owner.
- **Deadline:** the #7473 Q2 quarantine row expires **2026-12-02**. The #7464 quarantine row expires 2026-12-05.
- **Device rows not yet parked in #7149:**
  - #7397 P8 (iPhone measurement);
  - #7411 "Measurement owed" (Mac);
  - #7464-A (iPhone heat vs leak).
- **#6563:** fixes 2–6, 8–10 and 12 were never asked in #7148. They are Bryce questions in waiting; the agent's pick
  is to drop them unless fix 1 leaves lap times off.
- **#7341:** questions D-A and D-B were never asked. They gate only item 5.

## BRYCE: the decisions that unblock work

Each line is the exact comment he would post **on that issue**. The options are the issue's own, and the pick
listed first is the agent recommendation recorded there.

| issue | question | line to paste |
|---|---|---|
| #5653 | drop the ~181 stale impact 2–6 rows and the 12 layout rows as superseded (`keep` turns them into one batch) | `decision: 5653 drop` |
| #7411 | desktop tier: D2 settings rows, D3 defaults, D4 aerial hue only, D5 lamp glare, D6 wet-road TLX-only, D7 defer soft spray | `decision: D2 A, D3 A, D4 A, D5 A, D6 A, D7 A` |
| #7492 | boot: D1 SW install on UPDATE chip, D2 wire title before three.js, D3 UPDATE chip on results, D4 js/roster.js, D5 sw.js conflict cure (protected), D6 split groups.json | `decision: D1 A, D2 A, D3 A, D4 A, D5 B, D6 A` |
| #7493 | Q1 long grandstands split, Q2 lamps rows 2+3, Q3 rows 8+9 | `decision: Q1=A Q2=A Q3=A` |
| #7495 | AI: A late weather stop, B defend vs lapped, C adaptLane home, D catch-up ceiling, E corridor vs coasting finishers | `decision: A fix, B fix, C fix, D fix, E leave` |
| #7497 | rows 5–10 look changes (podium scrim, viewer count, tyre chip, camera picker, touch edge, portrait chip) | `decision: A` |
| #7500 | row 2 governor policy | `decision: row 2 b` |
| #7502 | a digest; nothing to post here: each line goes on its source issue | (none) |
| #7505 | CI: A = P1 starvation bound + stale-not-red, P2 drop push trigger; B = A + P3–P7; C none | `decision: A` |
| #7506 | race weekend: D1 SessionKind, D2 penalty ledger, D3 flag vocab, D4 hazard counts, D5 AI pit-strategy carve owner, D6 AI energy | `decision: D1 A, D2 A, D3 B, D4 A, D5 A, D6 A` |
| #7509 | input/net: D1 pairing re-offer, D2 suspend releases controls, D3 gamepad vs phone, D4 VS FRIEND digest | `decision: D1 A, D2 A, D3 A, D4 A` |
| #7515 | quit after finish: A settle silently, B leave, C device check first | `decision: A` |
| #7517 | test/CI/landing D1–D6 | `decision: D1 A, D2 A, D3 A, D4 A, D5 A, D6 A` |
| #7550 | GLX in-place refill: A one-line WGX declaration, B real WGX refill, C leave | `decision: A` |

Queued in #7148 from issues closed or kept today:
- #7435: R16, SGSR, SSAO;
- #7459: row 8, `decision: A`;
- #7468: D1–D6, `decision: A`;
- #7471: A/B/C;
- #7473: Q1–Q3, before 12-02;
- #7489: D1–D4.

## Next work batches (proposals; the orchestrator files them after Bryce reads this)

Rules for the batches:
- At most 3 members, from one area or the same files (dispatcher orchestrator-brief §Before launching, B1).
- Only rows that are unbuilt, unowned and not waiting on Bryce.
- Nothing on a PROTECTED path. Those rows are listed separately at the end.

They are in proposed launch order: player-facing bugs and perf first, then structure. **Q** = an existing batch
issue to relaunch as it is. **N** = a new batch issue to file.

D-059 intake: 11 `batch` issues stay open after today's closes. Filing all the N batches below pushes the backlog past
30, which pauses new hunts, surveys and plans until it drains. That is intended: the staging ledgers above are full.

### Wave 1: bugs and phone perf, existing batches with stale claims

| id | members | files | area |
|---|---|---|---|
| Q1 | #7501 members 1–2 (tier-latch ratchet; `sentinelArm` resets `_downHold`/`_upBackoff`) + #7500 row 7 (`_shedDprBoost` MAX boost never re-enabled) | js/perf/governor.js, js/ui/scale.js | perf |
| Q2 | #7518 M1–M3 as filed (intro join survives failed menu build; owned car-warm and menu-prep flags; per-step scratch) | js/game.js, js/race/race-control.js | race |
| Q3 | #7520 M1 + M2a as filed (sw update-machine golden; idle timeout per essential fetch) | sw.js, tests/unit/ | tooling |
| Q4 | #7460 as filed (instanced draws share one node build; pack strip freed; decal glow out of key; C2) | js/render/three/tlx.js, tsl-fx.js, vendor patch | render perf |
| N-01 | #7399 row 21 (`tick._reported` never reset after `LoopHealth.recover()`) + #7500 row 5 (forced LOW never restored) + #7500 row 4 (strikes outlive map sampling) | js/game.js:8556, js/perf/loop-health.js, js/perf/governor.js | perf |
| N-02 | #7490 rows 34, 38, 39 (failed audio load retried on every tap; VS FRIEND retry builds a second network; four load memos lack a terminal catch) | js/core/lazy-bundles.js | core |
| N-03 | #7478 member 1 (droplets 30 Hz cap; a look caveat is in the body) + #7490 row 36 (~31 marks/s with Settings open) | js/fx/droplets.js, js/core/menu-sheet-gate.js | perf |

### Wave 2: perf leftovers and small bugs

| id | members | files | area |
|---|---|---|---|
| N-04 | #7420 rows 4, 5, 9 (mirror bounds before acquireMesh; post QuadMesh matrixAutoUpdate; materialFor before run-reuse) | js/render/three/tlx.js, tlx-post.js | render perf |
| N-05 | #7515 rows 19, 20, 21 (`_tlGlowBuf` copy per night frame; camPoseOf repeats playerAnchor; entrySettings stringify per poll) | js/game.js, js/lighting/frame-lights.js | perf |
| N-06 | #7515 rows 5, 9, 23 (rebuildWorldDeferred 3-fail leaves track; seed/raceRound keep stale wxArc.plan; startRace effects before latch); after Q2 | js/game.js | race |
| N-07 | #7497 rows 5a, 11, 13 (settings-search notice twice; QUIT/RESTART arm silent for screen reader; optionDisabled stale fill key) | js/ui/settings-search.js, pause-opts.js, setting-row.js | ui a11y |
| N-08 | #7403 rows 19, 20, 21 (settings search re-queries DOM; cold circuit preview reruns ~4x; THUMB TRAINER redraws static sketch); after #7566 merges | settings-search.js, select-screen.js, thumb-trainer.js | ui perf |
| N-09 | #7403 rows 3, 17, 18 (resize swallowed after fit; bumpDock getComputedStyle per pass; fit stamp key lookups); after #7566 merges | js/ui/hud.js, hud-relative.js | ui |
| N-10 | #7437 row 3 (puddle/lamp glint roughness floor, TLX + GLX; D2 = A) | tsl-lit.js, glsl-lit.js | render |
| N-11 | #7490 rows 20, 21, 22 (`stats()` overlay `this`/interval; readOnly flag on mutating drill hooks; trackGeometry keep flag) | js/agent/apex.js, apex-drill.js, apex-track.js | agent |
| N-12 | #7490 rows 41, 43, 45 (noteWrite per write; `M4.mulTo(out===a)`; detached `<a download>`) | save-schema-registry.js, mat4.js, native-download.js | core |
| N-13 | #5372 relaunched as filed (lore rewrite, re-bake, restore the row-28 assertion) | js/data/circuit-lore.js, voice packs | audio |

### Wave 3: decided structure work (Bryce `decision:` already given)

| id | members | files | area |
|---|---|---|---|
| N-14 | #7347 R1 (decided: M4.wrapMod) + R2 (isOut predicate) + R5 (WeatherArc.IDS) | js/core/mat4.js, js/race/race-control.js, pit-geom.js, weather-arc.js | race |
| N-15 | #7404 row 7 (decided: point 4 tests at newestLiveExport, delete 11-25 export) + row 4 (root.mjs) | tests/helpers, tests/data | tests |
| N-16 | #7408 rows 31, 26 (decided: shot CLIs default 852×393; name prose-only owners in change-kind) + row 27 (file the "sha is green" bug issue) | tools/shot/, tools/ci/change-kind.mjs | tooling |
| N-17 | #7400 items 1, 2 (D1: `mirror` in EVENTS + edge vocabulary test; wire constants into codec) + item 4 (steerExpo single home) | js/input/phone-pad-codec.js, input.js | input |
| N-18 | #7395 items 5, 6, 7 (NetTransport.STATUS/isDead; loopback carve; shared ERR builder); after #7570 merges | js/net/transport.js, bytes.js, nostr.js | net |
| N-19 | #7396 items 1, 7 (bracket search ×9; lapStartMs/dateAtLapT) + 9 (D2: one pixel-ratio helper) | js/data/telemetry-*.js | data |
| N-20 | #7407 items 6, 2 (cues.js carve; D1: one speech predicate) + 8 (spotify bounded fetch) | js/audio/engine.js, announcer*.js, spotify.js | audio |
| N-21 | #7335 P2 (own/release registry; tlxMem 0 after a switch), then P3a in the same lane | js/render/three/tlx.js, tlx-mem.js | render |
| N-22 | #7338 C, E (pure load(); PREFIX career row) + #7310 R9 (dead custom-team exports); after #7573 merges | js/career/season-cal.js, career.js, save-schema-registry.js, custom-team.js | career |
| N-23 | #7332 rows 3, 5 (audit-circuit reads groundFallback; missing id = 0 in baselines) + #7387 row 11 (propTop per prop) | tools/track/audit-circuit.cjs, tests/data, js/track/tracks.js | track |

### Wave 4: undecided structure work (no question pending; pull when the queue is quiet)

| id | members | files | area |
|---|---|---|---|
| N-24 | #7341 1a, 1b, 7 (ChunkBins key on wgx/frustum; storedInt helper) | js/render/shared/, wgx-chunked.js | render |
| N-25 | #7344 items 1, 5, 3 (HudWrite; Dom.h; RESET_* from SPEC) | js/ui/hud.js, dom.js, settings-export-body.js | ui |
| N-26 | #7351 C1, C3, C2 (Career.scored; Teams.byId; backup uses slot helpers); after #7573 | js/career/ | career |
| N-27 | #7401 P2, P3, P4 (settings-apply pin test; store.batch; HudEnv) | tests/unit, js/core/store.js, js/ui/scale.js | ui |
| N-28 | #7397 P2, P3 (sim-state census; race-control state as one object) + #6860 phase 4a (engine stamp in InputGhost.compatible) | js/core/sim-state.js, race-control.js, input-ghost.js | race/physics |
| N-29 | #7506 phases 1, 8 (pin sporting rules; seeded pit-wall trace, tests only) + #7509 phase 1 (pin device precedence, test only) | tests/unit | race/input tests |
| N-30 | #7489 9a, 10 (pure pickTier; dedupe cross/smooth) | js/render/shared/assets.js, js/garage/ | assets |
| N-31 | #6552 items 4, 5, 6 (junit.mjs; stats empty → null; one escapeHtml) | tools/ci/lib, tools/lib | tooling |
| N-32 | #7505 R6, R10 (closing-refs pages past 1; `fixes GH-123`) + R8 (ci-watch lone skipped) | tools/ci/closing-refs.mjs, ci-watch.mjs | tooling |
| N-33 | #7471 R1-6, R1-7, R1-15c (hunt lane in worker rules; hunt ending one way; worker-prompt `gh api`) | tools/ci/worker-prompt.md, .claude/skills/ | agent-config |
| N-34 | #6795 row 2 (help line copy) + #6570 row 6 (Season Setup chips to SettingRow) + #7495 row 14 (stale brake-target doc) | index.html, js/career/season-ui.js, skill reference | ui/copy |

Still with their staging issue, for a later carve: #6602 phases 4–10; #6609 steps 2–9; #6582 units 4–9; #6547 steps 2+;
#6559 steps 16, 18 and the out-lap; #7344 items 6–12; #7395 items 1–4 and 8–13; #7347 R3, R4 and R6–R10; #7400
items 3 and 5–9; #7396 items 3–6, 8 and 10; #7408 rows 1–25 (gated on his pick); #7387 rows 3, 13–15 and T2; #7490
rows 19 and 42; #7515 rows 4, 8, 17, 18, 22 and 24 (two need a browser); #7492 2b, 4+7, 6, 8 and 11a; #7506 phases 4,
11 and 13; #7509 phases 3, 4, 6, 8 and 10; #7411 phases 3–13 (after the decision); #6515 (#7411 phase 13).

**PROTECTED, so Bryce's `config-ok` is needed at draft-green:**
- #7047 members 1–3 and then #7048 (merge train);
- #7070 P1b (`session-start.sh` lsp line);
- #6569 R5;
- #7387 T1 (ci.yml sparse checkout);
- #7432 M2 N2a and N2b;
- #7408 rows 28 and 29;
- #7505 P1–P9 (after the decision).

CI routing (#7089, #7090) is not protected, but both batches edit `tools/ci/select-specs.mjs`. Run them one after
the other, #7090 first, since its recall bug is live; #7505 R7 folds into #7090.

## Verdict table (all 92)

The full evidence for each row was in session-local batch files (`scratch/triage/verdicts/`, not committed). The evidence column below is the durable summary, and each close or STALE-EDIT comment on GitHub carries its row ledger.

| # | title | verdict | evidence |
|---|---|---|---|
| #1566 | Add the deferred personality traits: composure, tyre care, e | STALE-EDIT | STYLE_AXES in js/data/driver-ratings.js:11 holds composure, tyreCare, qualiBias, ersBias (PR #4714, PR #5510 merge a1… |
| #1780 | Board | STILL-OPEN | exempt (D-059) |
| #2394 | Flaky tests (daily tally) | STILL-OPEN | exempt (D-059) |
| #2945 | Deferred: plan repository history cleanup while development  | STILL-OPEN | Deferred by user decision; the body itself says the go/no-go is a future Bryce call. The plan doc and docs/notes/REPO… |
| #3899 | Dispatch | STILL-OPEN | The dispatch Action retired (PR #6549, "Retire dispatch.yml ... (#6536)", merged 2026-11-25), and `dispatch:pause` is… |
| #5316 | audit 2026-11-09: circuits vs the real places: start lines,  | STALE-EDIT | The issue's own 11-28 triage lists 3 remaining rows; the tree confirms zandvoort.js:20 still has `pit: { side: -1 ...… |
| #5372 | Lore rewrite + voice-pack re-bake: circuit-lore.js:159 "last | STILL-OPEN | Tree still has the bad lines: js/data/circuit-lore.js:125 (Shanghai), :150 (Vegas "small hours"), :159 (Istanbul), :1… |
| #5653 | audit 2026-11-09: rollback re-land ledger is stale — re-chec | BRYCE | Agent's question on #7148 (comment 2026-11-28 02:59Z, "drop the stale rollback re-land rows?") has no Bryce answer; n… |
| #6515 | HD content #6509 item 4: building facades: own surface id th | STILL-OPEN | No facade surface id in js/track/scenery/; city.js has only propsHi geometry. Blockers #6525, #6531, #6539 merged. Br… |
| #6545 | Architecture proposal: menus, settings/appearance, game mode | STALE-EDIT | Epic is exempt from closing. Bryce's picks D1-D5 were relayed (11-25). js/race/game-modes.js and js/data/settings-sch… |
| #6547 | Architecture proposal: models, tracks, scenery and LOD ladde | STALE-EDIT | Epic is exempt from closing. LodLadder / lodReach / LodSelect are absent from js/ (git grep empty). 5 decisions relay… |
| #6552 | Gardener plan: tools + tests 2026-11-25 | STALE-EDIT | All claims done or merged: item 1 PRs #6617 #6718 #6739 #6791 (ceiling 0 in tests/data/tmpdir-offenders.json). Items… |
| #6559 | LEARN drills: unified contract + build plan 2026-11-25 | STALE-EDIT | Epic exempt. Tree: js/learn-drills/ has aero, charge, dive, grip, harvest, lines, rain-groove, sim-drill, taper, tele… |
| #6563 | Realism audit: lap times + power-unit/ERS vs real data and 2 | STALE-EDIT | js/physics/consts.js:20 is still `LAT_MAX: 22`, so fix 1 is unbuilt. R1a built in PR #6685; Vegas geometry in PR #702… |
| #6569 | Unit test suite review 2026-11-25 | STALE-EDIT | review ranks 1,2,3,4(part),7 built: #6592, #6613, #6689, #6706 (race-flow-fixes-vm only), #6650. Triage comment 2026-… |
| #6570 | UI consistency hunt 2026-11-25 | STALE-EDIT | rows 1,7,8 -> #6814; rows 2,3 -> #6807 (#6745 floor too); row 5 -> #6810. Tree: season-ui.js still has 4 sel-chip, 0… |
| #6582 | Claude Link: do anything on the phone — capability gap map,  | STALE-EDIT | units built: #6586, #6610, #6594, #6641, #6709 (+#7529 bug fixes). Tree: CMDS has no settings/soak/dom keys, FLOWS st… |
| #6602 | Architecture: save/data model 2026-11-25 | STALE-EDIT | phases 0-3 merged (#6748, #6655, #6802, #6841), D5 #6646; D1-D5 answered (relayed). Tree: save-migrate.js exports no… |
| #6609 | Architecture: phone boot & load 2026-11-25 | STALE-EDIT | step 1 -> #6656; step 4 superseded by #6920 U0.4 / #6975; D5 tlxMem -> #7025. Tree: no bootMarks/title:shown in js/,… |
| #6795 | Vegas coach findings on Bryce's phone setup (controls, layou | STALE-EDIT | rows 4,6 -> #6824 (index.html:1799 pace help, CAR WEIGHT help); SLIDE DEAD ZONE -> #6923. Row 2 help line not on tree… |
| #6860 | Architecture: simulation loop, determinism & replay 2026-11- | STALE-EDIT | phase 1 -> #6921 (js/core/sim-state.js exists). game.js:8677 still adds wall-clock countCredit; input-ghost.js has no… |
| #6884 | Roadmap: next work after the current queue 2026-11-26 | STALE-EDIT | EPIC, exempt from close. Themes A,B,C,D4,F built (#6998, #7063, #6984; #6575 closed; #7163, #7159). No ttMedals symbo… |
| #6901 | i18n migration gaps held until locales unpark (#6883 rows 8– | STILL-OPEN | parked on #1607 (locales, parked/blocked); the rows (#6883 rows 8-12, en-XA nowrap) have no owner or build; only `en`… |
| #7047 | batch: train-first arm with a 20-min idle fallback + back-to | STILL-OPEN | tip has no TRAIN_IDLE_MIN (git grep empty); land.yml:1452 only waits for a train in flight; merge-train.mjs listPulls… |
| #7048 | batch: revert-first on a red tip — a bot revert PR with depl | STILL-OPEN | no .github/workflows/revert-red.yml and no helper on the tip. Merge order says after #7047. |
| #7070 | batch: hot-path recompute and a session-start LSP line (#650 | STALE-EDIT | rows 2 + 6 -> PR #7206 (merge 0978ec8b, commit 2cf0122f). Tree: no `apex-lsp: up/down` in .claude/hooks/session-start… |
| #7089 | batch: duration-aware hud-layout / title-fit sharding + the  | STILL-OPEN | select-specs.mjs still splits hud-layout by piecesToFitCap (count split, line ~600/983), no longest-first by spec-tim… |
| #7090 | batch: CSS routing by stylesheet ownership, gated on select- | STILL-OPEN | `node tools/ci/select-specs.mjs --files css/career.css` still returns only css-player-smoke.spec.js on this tree (mem… |
| #7109 | measure: re-measure merge throughput after 7 days of option  | STILL-OPEN | parked; prerequisite batches #7047 (train-first, PROTECTED) and #7048 (revert-first) are both still open in issues.js… |
| #7148 | Bryce decisions — rolling queue | STILL-OPEN | only his own `decision:` comments count (app null): 11-27 04:55 "B", 05:48 "A", 07:42-07:44 seven prefixed lines. Orc… |
| #7149 | Device checks — rolling queue (phone / Mac) | STILL-OPEN | no Bryce (app null) result comments; every check still unticked. Recently merged items add checks: #7280 music listen… |
| #7151 | Refactor backlog — rolling (gardener carves) | STILL-OPEN | line "audio small twins" (#7110) claimed by cursor and in flight as open PR #7583; line "track dead names / circuit-k… |
| #7310 | Hunt: js/career/ bugs / perf / dead code 2026-11-27 (staging | STALE-EDIT | tree checks: R6 _checked reuse in career-backup.js:877/916; R7 strict flag in restore-points validItems; R8 wipeAllSl… |
| #7312 | Hunt: js/net/ staging ledger 2026-11-27 (confirmed rows beyo | STALE-EDIT | #7564 body: rows 1, 6, 7 shipped; #7380: rows 3-5; tree: NetWire.plain/NetSpectate.DRIVER/EVENT_WINDOW_MS no longer e… |
| #7313 | Hunt: js/data/ (Data Hub, telemetry, real-race, tables) 2026 | STAGING-COMPLETE | every row handed off; tree: positions()/intervals() gone from api.js exports (grep: no function), GarageDefaults.meta… |
| #7319 | Hunt js/race/ 2026-11-27: verified row ledger (batch members | STALE-EDIT | merged #7331 (R1-R3), #7359 (R4), #7381 (R5, R6), #7579 (R8 hygiene, R12; R11 record-only). Tree: mapPoint and towerS… |
| #7320 | Hunt: js/input/ bugs, perf, dead code 2026-11-27 (20 rows: 1 | STAGING-COMPLETE | all merged PRs in merged.jsonl; N1 reproduced only in VM and deferred. |
| #7332 | Architecture review: track engine vs circuit data 2026-11-27 | STILL-OPEN | row 1 → #7333 built by merged #7356 (groundAt in build-props.js, ratchet baseline tests/data/scenery-terrainyat-basel… |
| #7335 | Architecture review: rendering backends (TLX / GLX / WGX + s | STILL-OPEN | Bryce `decision: #7335 A` (2026-11-28 02:35Z) is binding: TLX-only consolidation, P5 dropped. P1 = #7334 -> PR #7410… |
| #7338 | Architecture: career / season / save data model, in-store la | STALE-EDIT | Bryce `decision: B A, C A, D A, F A` (03:07Z, twice) binds all four picks. Phase A (#7337) merged as PR #7536. `Caree… |
| #7341 | Gardener plan: js/render/shared 2026-11-27 | STILL-OPEN | No row filed or built (wgx-chunked.js:70-72,150-152 still literal 1024/4096; no dprBase, _classifyLayers, storedInt,… |
| #7343 | Hunt: js/garage + js/car 2026-11-27 — staging ledger | STAGING-COMPLETE | Every row handed off or dropped. Code confirmed: `_hiResGrave.gb` in car-draw.js:475/483, `_aK` cache in car-body-geo… |
| #7344 | Gardener plan: js/ui/ (HUD fit solver, settings export, scre | STILL-OPEN | Items 1-12 unbuilt on tip (no hud-write.js, hud-fit.js, photo-library.js, settings-spec.js, UiScale.current, Dom.h; R… |
| #7345 | Hunt: js/track/ engine 2026-11-27 — staging ledger | STAGING-COMPLETE | All 7 rows handed off. #7584 title "track: share scenery imports and reuse road rows (#7345 rows 2, 3, 5)"; build-wor… |
| #7346 | Hunt: js/learn-drills + js/share + js/xr, 2026-11-27 — stagi | STAGING-COMPLETE | 15 rows all handed off. Code spot-checks: thumb-drill.js:196-201 blur/visibility clear; apex-xr.js:95-103 definite-no… |
| #7347 | Gardener plan: js/race/ structure 2026-11-27 | STILL-OPEN | Only binding decision is `decision: carve R1` (03:07Z). R1 not built (no M4.wrapMod in js/). R2-R10 unbuilt; R6 still… |
| #7351 | Gardener plan: js/career/ structure 2026-11-27 | STILL-OPEN | No decision, no row built or filed; career.js:1283 `scored` and experience.js:124 `scored` still separate copies; car… |
| #7385 | Hunt: rendering performance (TLX / GLX / WGX / shared / scen | STILL-OPEN | `decision: #7385 S4 A` (02:31Z) binds. S4+S5 PR #7394; S3,S2-faces,A1 #7386 PR #7409; S6+A2 #7419 PR #7431; A8+A10 PR… |
| #7387 | Hunt: build, load and boot performance 2026-11-28 | STILL-OPEN | `decision: #7387 row 8 A` binds; sw.js:42 SHELL_RACE_MS = 300 (PR #7393). Rows 1,2,4 PR #7426; 6,7 PR #7447; 8,9 PR #… |
| #7395 | Gardener plan: js/net/ structure 2026-11-28 | STILL-OPEN | Bryce `decision: D1 yes (non-DOM jobs only), D2 yes, D3 leave both` (02:35Z) binds. Nothing built: no transport-loopb… |
| #7396 | Gardener plan: js/data/ structure 2026-11-28 | STILL-OPEN | No row built. Tip still has `const OPENF1` in api.js:6 and real-race-fetch.js:6, no `forgetSession`, no shared bracke… |
| #7397 | Architecture review: simulation core 2026-11-28 | STALE-EDIT | Bryce `decision: D1 C, D2 A, D3 A, D4 B, D5 A` (02:29Z) binds. Phase 1 merged as #7446 (sha f2d38b5a, "pin the race t… |
| #7399 | Hunt: frame loop, physics, AI, audio, workers, perf governor | STALE-EDIT | Bryce `decision: #7399 row 1 A` and `decision: #7399 row 14 A` bind; both built. Merged PRs #7412, #7425, #7427, #744… |
| #7400 | Gardener plan: js/input/ structure 2026-11-28 | STILL-OPEN | Bryce `decision: D1 add mirror to the wire list, D2 share the maths and keep both rule sets, D3 one applyTune seam` (… |
| #7401 | Architecture review: UI shell 2026-11-28 | STALE-EDIT | Bryce `decision: D1 C, D2 A, D3 A` (02:35Z) binds. Phase 1 partly built: #7421 merged (page-closure test, sha in PR,… |
| #7403 | Hunt: js/ui/ and js/overlay/ bugs and performance 2026-11-28 | STILL-OPEN | in flight: #7566 (rows 2,10,11,14,15,16 claimed, open PR). Built: rows 1,4,7,8 -> #7413; rows 5,6,9 -> #7428 (both me… |
| #7404 | Gardener plan: test harness structure 2026-11-28 | STILL-OPEN | Bryce `decision: row 7 as picked` (02:36Z) binds. Tip still has settings-live-export-2026-11-25.json and 4 files load… |
| #7405 | batch: page-closure guards — every page's scripts find their | STALE-EDIT | #7421 merged (2026-11-28T15:37): tests/unit/page-closure.test.mjs exists on tip, folds ui-shape-page-load, TYPEOF_GUA… |
| #7407 | Gardener plan: js/audio/ structure 2026-11-28 | STILL-OPEN | Bryce `decision: D1 one predicate with flags, D2 leave, D3 registerLayer first` (02:36Z) binds. Tip: no js/audio/cues… |
| #7408 | Gardener plan: tools/ structure 2026-11-28 | STILL-OPEN | Bryce `decision: rows 26, 27, 30, 31 as picked` (02:36Z) binds. Tip: 844x390 still hard-coded at tools/shot/agent.mjs… |
| #7411 | Graphics plan: desktop tier above EXTREME 2026-11-28 | BRYCE | Phase 1 merged #7458 (APEX stop via gfxApex flag + contactSS; tip quality-preset.js:43-49). Bryce posted no decision… |
| #7420 | Hunt: TLX WebGPU frame graph performance 2026-11-28 (14 rows | STALE-EDIT | Bryce `decision: #7420 A` binds; built: #7429 merged ("bloom up-passes keep additive blend", tlx-post.js:429 `rt.text… |
| #7432 | MCP usage audit 2026-11-28 | STALE-EDIT | P1-P4 PRs all merged (#7439 fleet-roles, #7441 agent cards, #7442 skills, #7456 chrome-devtools timeout). Planner E l… |
| #7435 | TLX render leftovers from hunts #5777 and #5651: chunk flood | STAGING-COMPLETE | PR #7476 merged 2026-11-28T14:42Z (Refs, not Closes) ships R17a, R17b, R17c, R22, R13. R16/SGSR/SSAO change pixels an… |
| #7437 | Hunt: TLX WebGPU rendering round 2, 2026-11-28 (bloom/god-ra | STALE-EDIT | Bryce `decision: D1 A, D2 A, D3 A, D4 A, D5 A` (2026-11-28T03:08:38Z) binds. Rows 1,5,6,7 -> #7438 -> PR #7466 merged… |
| #7452 | LEARN: "TRY IN THE CAR" doesn't launch drills on live; 6 reg | DONE | PR #7479 merged 2026-11-28T19:53Z: root cause (FlyingStart armed the TT rolling start during the drill countdown, fly… |
| #7459 | Hunt: TLX WebGPU materials and pipelines performance 2026-11 | STAGING-COMPLETE | Planner E ledger 07:41Z + comment 15:15Z. No Bryce comment on the issue; row 8 decision is unanswered and parked in #… |
| #7460 | batch: TLX instanced meshes share one node build, pack strip | STILL-OPEN | Nothing built: `tlxSharedProgram` appears nowhere in js/ or vendor/three-patches; merged PR #7543 is the other batch… |
| #7464 | Game gets slower with each map switch in Time Trial (memory  | STALE-EDIT | PR #7487 merged 2026-11-28T07:59Z fixed the named holders (previous circuit's lamp atlas `_bakeSrc` 8.9 MB + suspende… |
| #7468 | hunt: dead code in js/render, js/track, js/garage, js/car an | STAGING-COMPLETE | Rows 1-12 -> #7469 (now closed; PRs #7578, #7581 merged). D1-D6 unanswered, parked in #7148 ("still open: #7468 D1-D6… |
| #7471 | Hunt: agent orchestration surface (briefs, skills, cards, ro | STALE-EDIT | Rows 1-5 -> #7472 closed by PR #7531 merged. Decisions A/B/C unanswered by Bryce, parked #7148 ("#7471 A/B/C"). Rows… |
| #7473 | Hunt: test-suite health 2026-11-28 (routing, vacuous passes, | STALE-EDIT | Rows 1,4,5,12 -> #7474 closed by PR #7533 merged. Q1-Q3 unanswered, parked #7148 ("#7473 Q1-Q3"). Planner E refuted r… |
| #7478 | batch: droplets 30 Hz redraw cap, rainFill hypot, wind scrat | STALE-EDIT | PR #7539 merged 2026-11-28T20:12Z built members 2-3 (`rainFill` len3, wind scratch; wind.js:118 comment cites #7478).… |
| #7489 | Architecture review: garage + car + assets 2026-11-28 | STALE-EDIT | Phases 2,7 -> #7516 closed by PR #7551 merged. Phase 1,5 -> #7519 open (member 1 PR #7554 merged; member 2 -> #7550 o… |
| #7490 | Hunt: js/core, js/agent (__apex, phone bridge, agentview), j | STALE-EDIT | merged #7529 (rows 1-3, closes #7491), #7575 (rows 4-9), #7587 (rows 10,16,17,18), #7548 (11,12,14,15, closes #7511),… |
| #7492 | Architecture review: boot + loading pipeline 2026-11-28 | BRYCE | D1-D6 unanswered (no Bryce decision: in 7492.jsonl or elsewhere); the #7502 "orchestrator picks" are agent comments.… |
| #7493 | Hunt: js/circuits, js/track/scenery, js/lighting 2026-11-28  | BRYCE | #7563 merged (rows 5,6,11,13; batch #7494); tree confirms magny_cours/watkins_glen elevations tables gone. Q1-Q3 unan… |
| #7495 | Hunt: AI drivers (racecraft, pit strategy, ratings, ERS) 202 | BRYCE | #7528 merged (closes #7496: rows 5,8,9,10,11,12). Rows 1-4,6,7 still unbuilt; no Bryce decision in 7495.jsonl. |
| #7497 | Hunt: static shell, CSS cascade, sw.js and menu accessibilit | BRYCE | #7535 merged (batch #7498: rows 1,2,3,4; body checkboxes [x]). Rows 5-10 (+14,15) unanswered: no Bryce decision. |
| #7500 | Hunt: perf governor state across races and circuit switches  | BRYCE | Row 2 policy question unanswered (a keep / b hold tiers / c drop pixels below pin / d thermal drift default). Rows 1,… |
| #7501 | batch: governor carry-over between races: tier latch ratchet | STALE-EDIT | member 3 (capDpr never lifted) is merged by #7541 (2b5ba708: capDpr(0) on strikes clearing; tlx.js, governor.js). Mem… |
| #7502 | Decisions for Bryce — 2026-11-28 | BRYCE | Digest of 34 decisions + 3 human steps. Cross-check of every app-null Bryce decision: comment: none answers any open… |
| #7505 | Hunt: CI tooling 2026-11-28 (merge train, spec routing, disp | BRYCE | #7522 merged (batch #7507: R1-R5). P1-P9 are PROTECTED paths (merge-train.mjs, land.yml, ready-gate.mjs, github-api.m… |
| #7506 | Architecture review: race weekend + race control + AI 2026-1 | BRYCE | D1-D6 unanswered; no phase merged or owned by an issue (merged-map none; no SessionKind/AiPitWall in tree).  |
| #7509 | Architecture review: input + controls + multiplayer 2026-11- | BRYCE | D1-D4 unanswered; no phase merged (merged-map none). Open PR #7570 (#7312 lobby pairing nostr rows 2,8-11) may overla… |
| #7515 | Hunt: js/game.js entry, quit, circuit switch, main loop and  | BRYCE | Row 1 (quit after finish: jingle) unanswered. Batch #7518 (open) owns rows 2,3,6,7,11-16. |
| #7517 | Architecture review: test + CI + landing 2026-11-28 | BRYCE | Only phase 0 is built (#7530, merged 2026-11-28T17:53). Agent comment 07:40Z posts D1-D6; no Bryce-own `decision:` co… |
| #7518 | batch: game.js — intro join survives a failed menu build, ow | STILL-OPEN | Claim comment 2026-11-28T16:28Z (claude-cloud:session_01BEw9UFw...). No open PR (openprs = #7566 #7570 #7573 #7583 #7… |
| #7519 | batch: render pack parity test + in-place refillTexture on G | DONE | Member 1 merged as #7554 (2026-11-28T20:12Z, "Part of #7519"); tests/unit/mat-pack-parity.test.mjs is on the tree. Me… |
| #7520 | batch: service-worker update machine golden + an idle timeou | STILL-OPEN | Claim comment 2026-11-28T16:22Z (claude-cloud:session_01BEw9UK4...). No open PR, no merged PR mentions #7520 (#7553 i… |
| #7550 | GLX in-place refillTexture for the garage trace tick: needs  | BRYCE | Question posted by agent 2026-11-28T16:07Z; no Bryce-own `decision:` comment. Not built (#7554 mention is only the me… |
| #7594 | Base red suspects (auto) | STILL-OPEN | Auto-filed by flake-tally (read 2026-11-29T23:58Z, 8.07 h window), rewritten every 2 h and closed by the workflow whe… |
