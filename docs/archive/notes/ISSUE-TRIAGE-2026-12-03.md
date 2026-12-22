# Issue triage 2026-12-03: all 90 open issues

Kind: decision · Was due: 2026-12-22 (measure pending, re-dated 2026-12-09) (re-check: by then the EDIT rows below are applied or dropped and the
NEEDS-BRYCE rows answered)

Archived 2026-12-21 (#14323), not re-measured: a finished one-off triage list. The figures keep their original date.

Bryce's ask (2026-12-03 09:05Z, relayed by the orchestrator, task `issue-triage`): "Launch a session to use subagents
to sort read all open issues and consider what is still applicable, needs editing, closing, batching, planning etc".
He then chose "Close the clear ones". This session closes only issues proven done or exact duplicates, each with an
evidence comment. Edits, merges, batches and plans go to the orchestrator as the lists below.

- **Tree:** deploy tip `3f7a7b71` (green; #8347 merged #8272 and #8326).
- **Scope:** 90 open issues at 08:50Z (PRs excluded).
- **Method:** eight read-only Opus subagents, about 11 issues each, grouped by area. Each read the body, the comments,
  the cited code on tip and the merged PRs or commits that cite the issue. One `finding-verifier` run then re-read
  every close candidate on tip. It found 7 CONFIRMED, 0 stale and 0 refuted. Two of the 7 were held back anyway
  (see Closes made).
- **Not touched:** issues with a label Bryce set (hold, needs-decision, priority) or a `decision:` comment from him;
  issues labelled epic, tracking or needs-device; and the issues live sessions are working: #7148, #7854, #8075,
  #7965, #7835, #8113 and #8329. Their rows record a verdict for the orchestrator only.
- **Intake:** paused under D-059 (33 open batches against a cap of 30). The batch proposals below feed the
  orchestrator's plan; nothing was launched.

## Counts

| Verdict | n | Issues |
|---|---|---|
| CLOSED (CLOSE-DONE, verified) | 5 | #8171 #8170 #8164 #8160 #8146 |
| CLOSE-DONE, protected (not closed) | 3 | #7798 (Bryce `decision:`), #8335 (tracking), #8019 (tracking + `decision:`; two measured Done-whens to confirm) |
| NEEDS-BRYCE | 3 | #8268 #8137 #7920 |
| BATCH | 2 | #8349 + #8350 |
| EDIT | 39 | 9 issues listed in Proposed edits, plus rescopes of 30 batch umbrellas (see full table) |
| KEEP | 38 | see full table |
| CLOSE-DUP / MERGE-INTO / PLAN / STALE-QUESTION | 0 | none found |
| **Total** | **90** | |

## Closes made

Each close has one evidence comment that cites the merged PR, the code on tip and the pin test, and quotes Bryce's
delegation. State reason: completed.

| Issue | Fix | Comment |
|---|---|---|
| #8171 SC-in cue while debris holds the SC | PR #8209 (e7e87ff2) | <https://github.com/brycejmurrin/f1-game/issues/8171#issuecomment-7373041154> |
| #8170 Hold Boost stuck after a keyboard activation | PR #8199 (3e0a0675) | <https://github.com/brycejmurrin/f1-game/issues/8170#issuecomment-7373041683> |
| #8164 Results picker Retry shows a false empty state | PR #8211 (a261097d) | <https://github.com/brycejmurrin/f1-game/issues/8164#issuecomment-7373042228> |
| #8160 Cancelled STOP DUEL changes the Jump In seat | PR #8211 (8cd551dc) | <https://github.com/brycejmurrin/f1-game/issues/8160#issuecomment-7373042737> |
| #8146 Race starts after a failed results-sheet load | PR #8175 (90904d58) | <https://github.com/brycejmurrin/f1-game/issues/8146#issuecomment-7373043224> |

**Verified but held open:**

- **#8166:** the CSS fix (PR #8173) and its unit pin are on tip. Done-when line 2 also asks for a CI HUD spec or a
  device check that both buttons can be tapped in 393×852 portrait Pitwall. No spec covers `#hud-pit-actions`.
  Proposed: add a portrait Pitwall row to #7149, or write a spec, then close.
- **#7920:** m1 and m2 are done. m3 met Done-when 2 by relabelling `lengthKm` to later layouts (Indianapolis
  2008-13, Jacarepaguá 1996-2005), not by re-surveying the F1-era laps as the Fix line says. Accepting that is
  Bryce's call (NEEDS-BRYCE below).

## NEEDS-BRYCE

1. **#8268:** three tools define "this sha is green" differently: `base-green.sh:39-41` (any success),
   `reuse-draft-fast.sh:76-83` (a run with attempt > 1 counts as red), and `pr-board.mjs:139-152` (the newest run
   decides). Which definition wins? The fix touches config paths, so it needs config-ok. It has no `needs-decision`
   label yet.
2. **#7920:** accept the m3 relabel (and close the batch), or file a dated F1-era re-trace of Indianapolis and
   Jacarepaguá as a new issue?
3. **#8137:** the #8113 Home Screen fill check. #8113 has been closed since 12-02 03:16Z and the tooling blocker
   #8149 is fixed, but no bridge command was ever posted. Run the check now, or fold it into the #7149 device queue
   and close this thread?
4. Raised inside other rows:
   - **#6884:** A2 TT medal storage key (`ttMedals.v1` sibling vs `learnMedals.v1`; only an agent's pick exists, in
     #7502) and the G1 finishable-career scope.
   - **#8337 row 2:** title doors on the 852×283 window cannot all stay on screen (#5150) and also paint at 44 px
     or more.
   - **#7926 m7:** the GLX carves have no `decision:` of Bryce's own (the gardener CARVE gate).
   - **#3899:** remove the retired `dispatch:pause` label?
   - **#8331 row 2:** keep the two LOD bins as the crown-test pin, or delete them?

## Proposed edits (ranked by value)

Bodies whose stale text misleads the next worker come first.

1. **Release stale claims** (the orchestrator's act):
   - #8188: the Codex claim expired 12-02 10:40Z, with no PR.
   - #7932, #7931 m3 and #7924 m2: Codex claims expired 12-02, with no PR.
   - #8036, #8034, #8023, #8022 and #8020: `claimed` stays from sessions whose step already shipped.
   - #7879: claimed 12-02 15:51Z, still no PR after about 17 h; check it is alive.
2. **Rescope batch umbrellas to the open remainder.** The ticks, PRs and remaining members are in the full table.
   - Close to finished:
     - #8020: only #7906 m1 is left, and it waits on PR #8259.
     - #8021: only guards-record is left (PR #8305 in flight).
     - #8023: only #7917 m1 is left.
     - #7922: only m3, pedal-proportional regen, is left. It can launch now.
     - #7925: only m4, the `const ROOT =` codemod over 894 files, is left.
   - Mostly done: #8036, #8035, #8034, #8022, #7934, #7930, #7929, #7926, #7875 and #7918 (5 of 11 done).
   - Barely started: #7919, #7924 and #7935.
3. **#7464** (needs-device, so the edit is the orchestrator's or Bryce's): rewrite Done-when to the open remainder:
   A, the iPhone reading on #7149; B, 3 cold CI passes of track-switch-memory, then remove its quarantine row before
   it expires on 2026-12-05.
4. **#8101:** the fix landed in PR #8122. What remains is 3 cold CI passes, then removing the flaky-quarantine row
   before it expires on 2026-12-09.
5. **#7109:** it now waits on #8022's revert-first row (was #7048) and on 2026-12-08 03:24Z.
6. **#1566** (epic): tick tyre care, quali bias and ERS bias (PR #5510, `driver-ratings.js:11` STYLE_AXES). Leave
   only line style, parked by Bryce's `decision:`.
7. **#6884** (epic): rewrite to the open remainder (A2, G1, H → #7149, D1-D3 → #6545 P9).
8. **#3899** (tracking): `dispatch:merge-pause` is still read by `land.yml:144,324`; `dispatch:pause` is retired.
   Drop the WORKERS.md lines.
9. **#7151:** tick the was-#7110 and was-#7120 lines (PRs #7583 and #7581). Fold the three comment additions into
   the body and refresh the tip.
10. **#8087** (tracking): tick C2, C5 and C7 (#8039, #8040). 6 of 9 rows are open.
11. **Hunt and gardener reports:**
    - Fold their addenda into the body checklists: #8345 F2-F5, #8334 rows 9-13, #8337 row 3, #8340 rows 13-16 and
      #8332 (4 rows).
    - Refresh moved cites: #8337 `game.js:8847` → `:8861`; #8328 `sw.js:1635` → `:1649`; #8268 cites
      `tools/ci/lib/conclusions.mjs` (landed 160c7b46).
12. **#7854 Part 1:** rotation at about 700k (was 400k), the orchestrator's REST run cancel (#8075 c7324509260), and the Codex
    self-land. The owner applies it.
13. **#8154:** add an area label (area:track) so it routes.
14. **#7932:** the area label should be area:data, not area:net.

## Proposed batches (ranked by value)

Intake is paused (D-059), so these feed the plan; none was filed.

1. **Perf-census receipt integrity:** #8349 + #8350 (tools/gfx and tools/perf census tooling, one worker).
2. **Pit-box latch envelope:** #8345 F1 + #8342 row 4 (both in `pit-lane.js`). Sequence after open PR #8282.
3. **Race-control storm/handoff:** #8345 F4 + #8342 rows 1-2 (`race-control.js`). Also after #8282.
4. **Small physics/input guards:** #8343 rows 3-4 (one steer-tuning string reader) + rows 5-7 (one-line finite
   guards).
5. **Dead JS slim-bloat:** #8346 rows 2-4 + #8331 rows 1 and 3 (one slim-bloat PR).
6. **A11y waves from #8334:**
   - CSS contrast: rows 1, 2, 5, 6 and 12.
   - i18n catalog: rows 7, 8 and 13.
   - HUD aria: rows 3-4, after #8282.
   - Focus and nav: rows 9-11, plus #8339.
7. **HUD fit:** #8348 after #7923 (both edit the hud.js fit code).

## Launchable now (gate met, no owner)

- **#8032** G11b career save: G11a #8031 merged via PR #8280. m3 needs a phone check first.
- **#7922 m3** pedal-proportional regen: its m2 precondition (#8151) has landed.
- **#7909:** the curtain blocker #7971 merged. It still waits on the bridge readings A, A2 and B on #7149.
- **#8035 m1** mirror fold: #7813 closed via PR #8248, so its wait is gone.
- **#8297** (G4b bootApex) carries `needs-owner`; **#8294** (#7923 m6) needs an owner.

## Plans

No issue needed a new plan. The epics already carry theirs:

- #6547: 11 of 12 steps open; the next is the LodLadder table.
- #6545: P7 GameModes → P8 → P9 → P12. Check that #7401's close covered P2-P6, P10 and P11.
- #6559: steps 16 and 18 and the D3 branch are open.

## Full table

Rows as the subagents returned them (labels dropped and long cells shortened to fit the 40 KB note cap; the full evidence for each close is in its issue comment), after the verifier's adjustments. #8166 and #7920 moved to EDIT and
NEEDS-BRYCE; the five closes are marked CLOSED.

### Tooling, perf, race and input bugs

| # | title | verdict | evidence | proposed action |
|---|---|---|---|---|
| #8350 | Count each resolved TLX GPU frame once in … | BATCH | Filed today on b4587201 (ancestor of tip 3f7a7b71); no commits since touch tools/gfx/gpu-game-check.mjs or live-frame-census.mjs … | Batch "perf-census receipt integrity": #8349 + #8350 (same tooling lane, one worker); keep both issues open as separate Done-whens. |
| #8349 | Reject invalid WebGPU first-race census receipts | BATCH | tools/perf/first-race-census.mjs unchanged since b4587201; only a null-pipes check exists (:226 "No P = the hook is lost"), no … | Batch with #8350 (perf-census receipt integrity). |
| #8348 | Profile and reduce forced HUD layout in the … | KEEP | Stack still on tip: js/ui/hud.js:464 layoutRect, :815 fitPass, :839 `wide`; hud.js changes since b4587201 (9748836b) are … | Keep; consider sequencing after #7923 (HUD module refactor) since both touch hud.js fit code. |
| #8268 | "this sha is green" has three definitions … | NEEDS-BRYCE + EDIT | All three still diverge on tip: base-green.sh:39-41 (any success), reuse-draft-fast.sh:76-83 (attempt>1 = red) … | Add `needs-decision` (which definition wins). Edit: "the planned conclusions.mjs" -> "tools/ci/lib/conclusions.mjs (landed … |
| #8255 | debris: LAZY_DEBRIS design — debris-pools.js as … | KEEP | js/physics/debris-world.js still 1314 lines, no debris-pools.js; `_loadState = 2` at :181, registerFurniture :541, updatePanels … | Keep as a deferred design item; no action until a worker takes the lazy-load design. |
| #8239 | Stacked merge train re-counts parent train's … | KEEP | PROTECTED: land path (#8020 G1, Bryce's). Bryce chose "fix it" (https://github.com/brycejmurrin/f1-game/issues/8239#issuecomment-735 … | Keep; closes when #8259 lands. |
| #8218 | Career exports can silently omit a slot while … | KEEP | Fix PR #8300 open with `land` (lane:cursor), not merged; earlier attempt #8270 closed unmerged; train #8312 closed unmerged. | Keep; closes when #8300 lands. |
| #8216 | Qualifying can leave a blank screen if its … | KEEP | Fix PR #8281 open with `land` (lane:cursor), not merged; #8267 closed unmerged; train #8323 closed unmerged. | Keep; closes when #8281 lands. |
| #8210 | perf: deferred car-warm kind over 4 ms budget … | KEEP | js/car/car-draw.js:1048-1063 unchanged: `if (!first && k < 2 && _warmMs[k] > t0 + budget - at) { i++; continue; }` — a skipped kind … | Keep as written (needs an iPhone 15 TLX WebGPU budget check before choosing split vs quiet-window drain). |
| #8188 | bless route: only shard 2 uploads the … | KEEP | .github/workflows/browser-group.yml:237-244 still uploads `blessed-baselines-<group>-<shard>` per shard with no merge/freshness … | Keep; the claim is stale: drop `claimed` and requeue. Fix touches a workflow (config-ok). |
| #8171 | race control: storm easing announces SC in … | CLOSED (verified; see Closes made) | PR #8209 merged (e7e87ff2; fixes 0cb70bd2 + e47e6016, both ancestors of tip). js/race/race-control.js:337 gates the cue on the … | Close citing #8209 / e7e87ff2. |
| #8170 | phone controller: Hold Boost stays on after … | CLOSED (verified; see Closes made) | PR #8199 merged (3e0a0675; fix 165383c5, ancestor of tip). js/input/phone-pad-page.js keydown/keyup plus bounded semantic pulse … | Close citing #8199 / 3e0a0675. |

### UI, data, track and physics

| # | title | verdict | evidence | proposed action |
|---|---|---|---|---|
| #8166 | HUD: Broadcast Pitwall hides pit actions in … | EDIT (fix verified; Done-when line 2 device or spec check open) | PR #8173 merged 12-02 06:18Z (86eafbaf, on tip). css/hud.css:500-505 + :733 (`:has(...)` sets --pit-actions-display:flex); unit … | Close citing PR #8173 / 86eafbaf. |
| #8164 | Data Hub Results: picker Retry shows false … | CLOSED (verified; see Closes made) | PR #8211 merged (a261097d; 8cd551dc + 349ccc9e on tip): js/data/results.js onPending; pin tests/unit/data-hub-picker.test.mjs … | Close citing PR #8211. |
| #8160 | Data Hub: cancelled WATCH STOP DUEL changes … | CLOSED (verified; see Closes made) | PR #8211 (8cd551dc "defer seat/lap until launch accepts", on tip): js/data/real-race-tab.js + hub.js; pins … | Close citing PR #8211. |
| #8154 | survey-track: Silverstone Maggotts-Becketts … | KEEP | No geometry change since #8151: last js/circuits/silverstone.js commits are barrier kits/kerbs/lamps (c3983a04, c37d0668 … | Keep as written; add labels area:track (or survey-track lane) so it is routable. |
| #8153 | tune-physics: restore trail-brake rotation at … | KEEP | Tip pins still at the accepted measurement, not >1.02: tests/unit/trail-brake-turnin.test.mjs:108-112 … | Keep; optionally edit "0.964" → "0.965 (pinned at that value in trail-brake-turnin.test.mjs:108 and … |
| #8146 | race entry: gate on results bundle (failed … | CLOSED (verified; see Closes made) | PR #8175 merged 12-02 06:18Z (90904d58 on tip): js/game.js:2485 loops `lazyBundles.ensureResultsSheet()` through the Retry/Back … | Close citing PR #8175. |
| #8137 | Phone bridge 2026-12-02 — #8113 Home Screen … | NEEDS-BRYCE | 0 comments: no apex-cmd/apex-result ever posted. #8113 closed 12-02 03:16Z by fix commits d2ee106d/8706db34; tooling blocker #8149 … | Bryce: run the 4-step bridge check now (#8149 fixed makes geom.fill valid), or fold it into the #7149 device queue and close this … |
| #8112 | TLX bloom upsample: 4 paired linear taps on … | KEEP | Tip still 9-tap only: js/render/three/tsl-post.js:194-207 `makeUp`; postCtx passes no backend flag … | Keep; blocked on #7875 (one-line postCtx `webgpu` addition). |
| #8101 | settings-reload: pm-pit-choice-sel empty after … | EDIT | PR #8122 merged 12-02 04:27Z (25de56e8): spec waits `waitPitChoiceOptions` (tests/specs/settings-reload.spec.js:106-109), boot … | Corrected Done-when: "Fix landed (PR #8122). Remaining: 3 cold CI passes of settings-reload.spec.js without retry (or the 20/20 … |
| #7798 | fix(ai): fanned AI keeps fanned lane (lane … | CLOSE-DONE | PROTECTED: Bryce `decision: #7798 a` (https://github.com/brycejmurrin/f1-game/issues/7798#issuecomment-7320389086). PR #8129 merged … | Close citing PR #8129 (decision a implemented as written). |
| #7464 | Game gets slower with each map switch in Time … | EDIT | PROTECTED: needs-device, Bryce's own report. Leak fixed PR #7487; re-measure PR #7669 (no per-switch growth); picker hunt 12-03 … | Keep open; rewrite Done-when to the remainder: "A: iPhone reading (heat vs device-only leak), queued on #7149. B: 3 cold CI passes … |
| #7109 | measure: re-measure merge throughput after 7 … | EDIT | #7046 (PR #7530) and #7047 (PR #7730, 12-01 03:24Z) merged; #7048 closed 12-01 19:02Z as combined into umbrella #8022 (G3), still … | Corrected line: "Waits on the revert-first row of umbrella #8022 (was #7048) and on 2026-12-08 03:24Z (7 days after PR #7730); then … |

### Hunt reports (tracking)

| # | title | verdict | evidence | proposed action |
|---|---|---|---|---|
| #8346 | BLOAT-HUNT-JS: dead JS still shipping to players | KEEP (PROTECTED: tracking) — 0/4 done, 4 open | No commit cites #8346 (`git log --grep`); cited files unchanged a5a27ba0..3f7a7b71. Tip: `SceneryThemes.variant` still exported … | Keep open. Rows 2-4 are small dead-code deletes (one slim-bloat PR); row 1 (SurveyHud to LAZY_AGENT) needs the #5032 share-link … |
| #8345 | Hunt: pit stop stopping just short of garage is … | KEEP (PROTECTED: tracking) — 0/5 open (F1 + addendum F2-F5) | pit-lane.js/pit-geom.js/driving-coach.js/engineer.js unchanged since a5a27ba0; no commit cites #8345. Addendum F2-F5 … | EDIT body to list F2-F5 as checklist rows. BATCH F1 with #8342 row 4 ("pit-box latch envelope", both pit-lane.js approach/latch) … |
| #8343 | Hunt: physics, input, camera (CODE-HUNT-PHYSICS) | KEEP (PROTECTED: tracking) — 0/7 open | All cited files unchanged a5a27ba0..tip. Tip: debris-world.js:585 still `(xOver \|\| 0) * 60`; wall-end-face.js:29 still `!c.human` … | Keep. BATCH rows 3+4 (steer-tuning string-vs-number reader, one fix); rows 5-7 are 1-line guards suitable for one small PR. |
| #8342 | Hunt: race control handoff, blue flags, AI pass … | KEEP (PROTECTED: tracking) — 0/6 open | race-control.js changed since a5a27ba0 only by #8278 (7d3c51cd, red-flag line settle), not `stormTick`/`stormSince` … | Keep. Row 4 → batch with #8345 F1 (pit-box latch); rows 1-2 wait on #8282 (race-control.js, sporting-regs test); row 6 needs a … |
| #8339 | Hunt (play): Find a setting "night" focuses Mix … | KEEP (PROTECTED: tracking) — 0/1 open | js/ui/settings-search.js and js/ui/appearance-studio.js unchanged a5a27ba0..3f7a7b71; no commit cites #8339. | Keep; single low-risk focus fix + settings-search unit. Could BATCH with #8334 (UI a11y/focus rows). |
| #8337 | Phone touch hunt: portrait opt-in pauses, short … | EDIT (PROTECTED: tracking) — 0/3 open (2 + addendum) | Rows still live: title-layout.js:119 `FIT_MIN = 0.1`; `#rotate-race` handler now js/game.js:8861 (body says :8847; game.js drifted … | Update line cite `js/game.js:8847` → `:8861` (and :4317/:4318 by the same ~+10 drift); add the addendum as row 3. Row 2 vs #5150 … |
| #8335 | tracking: race entry and restarts — no new leak … | CLOSE-DONE (PROTECTED: tracking) — 4/4 rows [x], no defect filed | Body: all four checklist rows ticked, "No new confirmed defect"; fixes "none". Only open part is the real-GPU/phone hand-off … | Close as a completed survey; if the hand-off matters, dispatch the gpu-census run / phone-bridge check as its own item rather than … |
| #8334 | Hunt: HUD contrast, aero names, locale holes … | KEEP (PROTECTED: tracking) — 0/13 open (8 + addendum 9-13) | Tip: css/hud.css:868 ax-none still `rgba(255,255,255,0.28)`; :848 ot-cool still `opacity: 0.5`; a11y-opts.js 0 `I18n` refs … | EDIT to append rows 9-13. BATCH: CSS contrast (1,2,5,6,12), i18n catalog (7,8,13), HUD aria (3,4 — after #8282 on hud.js) … |
| #8331 | Bloat: unfetched pack models and … | KEEP (PROTECTED: tracking) — 0/5 open (3 + addendum 2) | All 7 bins still in assets/pack/models (k_grandstand, k_tentclosed, k_billboard, k_tent, palm/pine/tree_lod1); 13 `js/game/` cites … | Keep; one slim-bloat PR can take rows 1, 3 and the 173-B rule + .pane-pair comments; row 2 needs the crown-test pin decision. |
| #8330 | Hunt: editor, learn drills, agent hooks … | KEEP (PROTECTED: tracking) — 0/5 ranked open (+6 note-only rows) | js/agent, js/learn-drills, js/editor unchanged a5a27ba0..tip; apex-drill.js:42-48 still echoes `variant` without passing it to … | Keep. EDIT optional: promote the six "also ranked in the note" items to checklist rows so the count is honest (11). Drill medal … |
| #8328 | Hunt: systems slice — quota slot switch, share … | KEEP (PROTECTED: tracking) — 0/6 open | career.js:414-419 `useSlot` still `save()` + `!lastSave.ok` only; sw.js changed since a5a27ba0 only by f622f07a (#8290 … | Keep; fix line cite sw.js:1635→:1649. Slot-switch row coordinates with #8300 (store.js). |

### Gardener plans and orchestration

| # | title | verdict | evidence | proposed action |
|---|---|---|---|---|
| #8341 | Gardener plan: systems slice (audio, net … | KEEP (PROTECTED: tracking) | Filed 12-03 07:41Z on tip a5a27ba0; a5a27ba0..3f7a7b71 touches none of js/audio, js/net, js/share, js/xr, js/workers. Spot-check: 3 … | Keep as the staging list (D-059). 8 rows open, 0 done. A carve starts on Bryce's pick. Row 3 waits on batch #7929. |
| #8340 | Gardener plan: tools/ and tests/ structure | KEEP (PROTECTED: tracking) | Filed 07:41Z on a5a27ba0. Since then only `tools/mcp/lsp-mcp.mjs` (+28) and `tools/check/vm-filename-lint.mjs` (+9) changed, and … | 16 rows open (12 body + 4 addendum), 0 done. Rows 7 and 12 need config-ok (12 is a PROTECTED hook path, Bryce's own tap). Fold the … |
| #8338 | Gardener plan: js/editor and js/learn-drills | KEEP (PROTECTED: tracking) | Filed 07:40Z on a5a27ba0. No js/editor or js/learn-drills change since. charge.js:34-36 is still the function medal rule; its … | 11 rows open plus the "lower" list, 0 done. Row 1: record that the function is deliberate (#6559 §1a) before any unify. Its pin … |
| #8333 | Gardener survey: race, track, circuits, career … | KEEP (PROTECTED: tracking) | Filed 07:39Z on a5a27ba0. Since then race-control/lap-retry/flying-start, indianapolis/jacarepagua and save-file.js changed, none … | 13 rows open, 0 done. Row 12 collides with #8300 and row 1 with #8282. Both are still open Cursor PRs per #7854 c7372508604. |
| #8332 | Gardener: render, lighting, fx, camera structure | KEEP (PROTECTED: tracking) | Filed 07:38Z. Since then only tlx.js (2 lines), tlx-shadow.js (4) and game.js changed, via #8325. photo-kit.js:51 still clamps with … | 8 rows + 4 addendum open, 0 done. Row 6 waits on a `decision:` (WGX freeze D-049). Row 8 is unblocked: #8325 merged (67d826da). Row … |
| #8329 | GARDEN-DOCS: docs and agent-config … | KEEP (PROTECTED: tracking; live-session list) | Rows 1/2/4 still true on tip: vendors.md:21 "Cursor has no issue-write tool"; 5 `issue_write` hits in … | 10 rows open, 0 done. Overlaps #8075 row 17(c) and #8087 K6/row on vendors.md. Land row 2 together with #8075 17(c), not twice. |
| #8327 | Gardener: UI, garage, and CSS structure | KEEP (PROTECTED: tracking) | Filed 07:36Z on a5a27ba0. Still on tip: 3 `function oneOf` in js/ui (row 3); 2 `WHEEL_RADIUS = 0.34` in js/garage (row 6). Since … | 9 rows open, 0 done. The two "waiting on an open PR" rows still wait: #8294 and #8282 are open per #7854 c7372508604. |
| #8087 | Orchestration parity: Grok/DAD + Cursor lane at … | EDIT (PROTECTED: tracking) | Done: C7 (#8039 merged, 4ad30492); C2 (handoff/SKILL.md:37-41 `lineage: n/8`, fresh root at ≥6, via #8040 8d2e0969); C5 … | Tick C2, C5, C7. C3 is partial: `brief.mjs lineage` covers Claude sessions only, not the cursor/grok owners. Open: C1 (no … |
| #8075 | Orchestration gap audit: leases, trains, Codex … | KEEP (PROTECTED: live-session list, tracking, Bryce `decision:` … | Orchestrator re-verify on b4587201 (c7372449713): 0/18 refuted. Row 14 is mostly done (c467f2b1); the other 17 are open or partial. … | Keep. 17 of 18 rows open. Rows 4/5/6/10/16 are PROT. Row 18's the decisions recorded in #8075 c7324505406/c7324509260 are decided … |
| #8019 | Retro: orchestrator hand-offs drop sessions and … | CLOSE-DONE (PROTECTED: tracking + Bryce `decision:` c7320398063) | All 8 members are on tip. A1/A2/B1/B2: e6d036ff (#8040 8d2e0969). C1/D1/D2: 7355393b (#8045 06ca1d56). Code: roles.mjs:64,83 … | Close as done after the orchestrator confirms the two measured Done-whens: the live mirror ≤ 8 KB (D2) and predecessor-live ≤ 10 … |
| #7854 | Cross-host orchestration (Claude, Codex … | KEEP (PROTECTED: live-session list; needs-orchestrator) | Live inbox: the last comment is 08:45Z today (c7372708998). The Claude-leads / DAD-runs-Cursor split is set (c7370817627). Body … | Keep as the shared inbox. Optional EDIT of Part 1 by its owner: rotation at ~700k; orchestrator REST run cancel per the #8075 … |
| #7151 | Refactor backlog — rolling (gardener carves) | EDIT | 72 unchecked boxes, 0 ticked. Two Part A lines are done: "audio small twins" (was #7110), 16779531 via #7583 (01e9bdc2); "track … | Tick the was-#7110 and was-#7120 lines. Open: 25/27 Part A + 45 Part B. Promote the 3 comment additions (c7232955459, c7277316859 … |

### Batch umbrellas G1-G15

| # | title | verdict | evidence | proposed action |
|---|---|---|---|---|
| #8036 | G15 garage/car assets: pickTier, pack-decode … | EDIT | DONE: #8014 m1 pickTier/nextTierDown (`assets.js:626,634`) + #8015 cross/smooth twins (`hi-prims.js:28`, `crew-draw.js:59` … | Body: members left = #8014 m2, #8015 m1, #8015 m2, all LAZY (LazyBundles group + failure path + stub, design PR first, per … |
| #8035 | G14 WebGPU diag: stage receipts, LightsNode … | EDIT | DONE: #7946 m1+m2 PR #8120 (87280dfe); #7948 m2 GPU timer PR #8233 (fbc92a55). OPEN: #7947 note (no docs/ hit for LightsNode) … | Body: left = #7947 measurement note, #7948 m1 mirror fold; strike "waits on #7813/#7892 PR B" (unblocked, #8248 merged); cite moved … |
| #8034 | G13 TLX GPU B: lamp radius, far-CSM, crowd … | EDIT | DONE: #7942 m1+m2, #7943 m1-m3 PR #8186 (194f16d7). OPEN: #7945 m1 (`scene.js:1538` still full `refillTexture` of whole atlas, no … | Body: left = #7945 m2 → m1 only; strike PR #7999 wait; device row on #7149 for garage scenes. `claimed` (05:09Z 12-02 session … |
| #8032 | G11b career save: SaveFile.apply, LOAD FILE … | KEEP | Gate met: G11a #8031 CLOSED; SaveMigrate/SaveFile.read landed PR #8280 (9e63e39b), #8196. Nothing of m3-m6 on tip … | Launchable now ("Starts after G11a" satisfied — edit that line to "G11a merged (#8280)"). m3 has a human phone-check first … |
| #8024 | G4b spec helpers: bootApex, pageErrors … | KEEP | DONE: #7925 m8+m3 PR #8117 (b50ced3d). IN FLIGHT (open): m1 bootApex PR #8297 (land,needs-owner), m7 pageErrors PR #8298, m2 reveal … | Keep; closes when #8297/#8298/#8263 merge. #8297 has `needs-owner` — orchestrator re-own. Overlap: all rows are #7925 m1/2/3/7/8 … |
| #8023 | G4a unit harness: VM boot reuse, --list memo … | EDIT | DONE: #8016 m1-m3 PR #8144 (bea47791); #7925 m5/m6/m9/m10/m11 PR #8213 (77bf6f48, 685b3783, 9d5b60d1, edb6cae8). OPEN: #7917 m1 — … | Body: left = #7917 m1 only (boot once per option set, before/after runtime). Claim (step 2 session) done — release `claimed`. |
| #8022 | G3 tools/ci: dashboard rows, --taps, tip sweep … | EDIT | DONE step 1 PR #8193 (35649eb9): GH-N `gh-rows.mjs:49-50`, ready-sweep hold, LANES 20. OPEN: #7905 (no `--taps` in `pr-board.mjs` … | Body: left = #7905 m1/m2, #7907, #7048 + 2 stale text fixes (ci.yml:2406, .claude/rules/ci-tools.md:10). #7048 still ordered after … |
| #8021 | G2 protected tooling: CI readers, hooks/MCP … | EDIT | PROTECTED (hooks/ready-gate). DONE: #7886 m1 #8257, m2 #8258; #7917 m2 #8307; #7935 m1 junit #8303, conclusions #8304, apex-sha … | Body: left = #7935 m1 guards-record (#8305 in flight) + branch-PR helper (verify or drop). Closes when #8305 merges if the … |
| #8020 | G1 land path & trains: classify reds, fewer … | EDIT | PROTECTED path (land.yml/merge-train). DONE PR #8063 (f582406c, b8e5cee9, ccc8a5da, 01710cfe): #7916 m2/m3/m4/m6, #7877 P1/P2 … | Body: left = #7906 m1 only; launch after #8259 merges; Bryce config-ok on its head. Release 12-01 claim. |
| #7935 | tools tidy: CI readers, shared libs, git-run … | EDIT | PROTECTED (Bryce `decision:` c7320610047). DONE: m2+m8 #8203; m9 via #8021/#8308; m1 mostly (#8303/4/6, #8305 open). PARTIAL: m3 … | Body: open = m3 rest, m4 rest, m5, m6 (decision go, #7330 merged), m7; m1/m9 tracked on #8021. Overlap: #8021 carries m1+m9; #8022 … |
| #7925 | test harness: bootApex, garage, root.mjs, git … | EDIT | Split to #8023 (m5/6/9/10/11, all DONE #8213) and #8024 (m3/m8 DONE #8117; m1 #8297, m7 #8298, m2 #8263 open). m4 open: 894 unit … | Body: only m4 owned here (codemod ≤400-line PRs + shrink-only count; 894 files); point m1/m2/m7 at #8024. Overlap with #8023/#8024 … |

### Tidy batches A

| # | title | verdict | evidence | proposed action |
|---|---|---|---|---|
| #7934 | batch: audio tidy — canSpeak, volRadio, voice … | EDIT (PROTECTED: Bryce `decision:` c7320606079) | Done on tip 3f7a7b71: m6+m2 #8132 (1ebdc616), m4 #8174 (6fe37a0b), m1 #8202 (06077a89). Open: m3 `announcer.js:26` PREFERRED + … | Rescope body to "Remaining: m3 (one voice ladder, PR D, Opus), m5 (AudioHost, PR E, after #7151 registerLayer)"; drop the stale m1 … |
| #7932 | batch: js/data tidy — DataTabUtils … | EDIT | Done: m4 + bracket #8110 (8cbe8d43); m3/m5 mostly #8005 (2dae06bc, dcd04999); m1 slice #8143. Open on tip … | Rescope to: m1 rest (5 hub helpers + session-select carve), m2 residue (lapStartMs/dateAtLapT rule, replay/context loops), m3 … |
| #7931 | batch: simulation core — sim-state census … | KEEP | Nothing landed (no commit cites #7931). Tip: `lap-retry.js:30` KNOWN GAP still present (m3); `sim-state.js` has no life/describe … | All 8 members open; Codex m3 claim c7333799429 expired 10:40Z 12-02 with no PR: release. Keep the 12-01 triage cite corrections. … |
| #7930 | batch: race control — SessionKind, penalty … | EDIT | Done: m1 #8002 (165dfc74); m2+m3 #8208 (7aa64cc1, 69345a7d; `js/race/session-kind.js` exists). In flight: PR #8282 (m4 + m5a … | Rescope: remaining m4 + m5 (PR #8282 then m5 rest: game.js/race-radio readers, carRule, hazard record), m6 AiPitWall, m7, m8 (after … |
| #7929 | batch: js/net tidy — LobbyRoster, RULES, EV … | EDIT | Done: m6+m7 #7996 (07cf4f39), m1+m2 #8118 (2396691d), m3 #8136 (2581e8e5). Open: m4 — 43 `ok: false` literals in js/net (lobby 20 … | Rescope to PR D only: m4 (NetBytes.ERR per file + literal-count ratchet) and m5 (M4.clamp/tyre-class PR, then strategy rows). No … |
| #7927 | batch: track engine, camera, lighting tidy — … | EDIT (PROTECTED: Bryce `decision:` c7320602864) | Done: m5 #8121 (0ea1edd1); m2 row 2 (fd48f190). In flight: m1 PR A terrain-query #8293 (land). Deferred m2 rows 7/24 on eager … | Rescope: m1 rest (build-run, registry, start-line carves, one per PR, after #8293), m2 rows 7 + 24 (after #8293 frees eager bytes … |
| #7926 | batch: TLX/GLX tidy — isWebGPU, TSL leaves … | EDIT | Done: m1,m3,m8 #7998 (0ddce636); m2+m5 #8215 (51215243); m6 via #8197 (tlx-xr.js); m4 first carve tlx-shadow-math.js (18ca3a45). … | Rescope: m4 rest (soft-waiters→softblit, post-discard; one carve per PR), m7 GLX carves (needs Bryce's own `decision:`; c7351134852 … |
| #7924 | batch: UI shell — settings-apply pin … | EDIT | Done: m1 + m11 rows 3,16 #7991 (3df19f89). Open on tip: no `batch(fn)` in `js/core/store.js` (m2), no HudEnv (m3), no … | Rescope to m2–m10 + m11 row 18. Codex m2 claim c7333417784 expired 10:40Z 12-02, no PR: release. Overlap: #7923 m2 HudFit waits on … |
| #7923 | batch: js/ui carves — HudWrite, HudFit, reset … | EDIT (PROTECTED: Bryce `decision:` c7320368966) | Done: m1,m4,m10 #8044 (05c9cc5d); m3 (130d886f on tip). In flight: m6 PhotoLibrary PR #8294 (land, needs-owner). Deferred on … | Rescope: open m8 (deps bags, one file per PR), m9b results-coach + lapClock→Dom.fmtLap, m11 Season chips (go); deferred until an … |
| #7922 | batch: realism — Regen+ copy, speed-keyed DF … | EDIT | Done: m1 #7979 (1d310011, 864cba89); m2 #8151 (84f68a4d; `consts.js:20-21` speed-keyed μ, pins re-measured 05d6b6b2). Open m3 … | Rescope to m3 only (pedal-proportional regen, PR C); its precondition (m2 landed) is met per orchestrator c7351114965 — launchable … |
| #7921 | batch: Claude Link bridge — soakRestarts … | EDIT | Done: m1 soakRestarts #8190 (61f818b1, 4a32f8a7; `apex-bridge.js:990`). Open: `FLOWS` `apex-bridge.js:804` still only tt/race (m3) … | Rescope to m2–m5; reopen comment c7341971415 says "members 2–6" — the batch has 5 members, fix to 2–5. Future PRs must use … |

### Tidy batches B

| # | title | verdict | evidence | proposed action |
|---|---|---|---|---|
| #7920 | batch: circuits vs real places — Zandvoort pit … | NEEDS-BRYCE (m1 and m2 done; accept the m3 relabel?) | m1 #8286 (fffacc7a): `zandvoort.js:18` `pit: { side: 1 }`. m2 #7987 + #8116: `grep "curated FIA-aligned" js/circuits` empty on … | Close: all 3 members landed and Done-when 2/3 met (verify-track ran on the PRs). m3 met it by relabelling to the later layout, not … |
| #7919 | batch: APEX tier phases (aerialPersp … HD … | EDIT | m1 aerialPersp #8235 (b4d4c2ac); `quality-preset.js:47` `APEX = { contactSS, aerialPersp }`. m9 part 1 (HD gate C0) #8249 … | Tick m1 and m9-C0. Open: m2–m8 and the m9 content (propKitHd, packUhd, heroBody, terrainMacro). Fold in the c7338550263 … |
| #7918 | batch: boot and load (marks, census, bundles … | EDIT | m1+m2 #8001 (fcf6a459). m3 #8212 (4dc10d9d). m4 #8287 (f06fe693). m7 #8290 (d4f26407). Still open on tip: `awaitIntroWarm` called … | Tick m1, m2, m3, m4, m7 (5 of 11). Open: m5, m6, m8, m9, m10, m11. Update the cites to `game.js:3687` def, `:3829/:3843/:3903`. … |
| #7910 | batch: permanent circuits — masts, kit.tyre … | EDIT | m1 #7976 (ddfe9855). m2 #8204 (c3983a04, then d4ab9b43/27c3c53b drop Spa/Monza/Shanghai/Zandvoort): spa.js:91, monza.js:91 … | Open: m3 catch fence, plus the m2 follow-up (c7339215441): sink the TecPro block 2 cm in `structures.js` and restore Spa, Monza and … |
| #7909 | batch: progress-aware intro cap + phone … | EDIT | Cites moved: `game.js:3793` `cap = _studio.cardUp ? 30000 : driveCap`, `:3795` throw. `prebuild.js:119` phone-hold holds. Curtain … | Update the cites to :3793/:3795 and drop the curtain gate. The only remaining gate is the bridge readings A/A2/B on #7149. The … |
| #7883 | batch: race carves (#7347 R2, R4-R10) | EDIT | PROTECTED: Bryce `decision:` c7320372903. R2/R4/R5/R6 #8043 (8eb16c0e). R8/R9 #8198 (052b323d). No `js/race/mastery-store.js` or … | Open: R7 (mastery-store) and R10 (pit-lane split → pit-strategy.js); neither has an owner or a PR. R3 is still parked on #7148. |
| #7879 | batch: career carves (backup split … | KEEP | PROTECTED: Bryce `decision:` c7320384162 plus the "launch it" go (c7350999887). Nothing has landed: no CareerMarket or backup … | All 4 members are open. Refresh the line counts. The claim by session_017YzwxynS1LqmYyikbDas9R (2026-12-02 15:51Z) has no PR after … |
| #7875 | batch: TLX scopes, tlx.js carve, facade surface … | EDIT | m1+m3 #7956. m2 #8109 (mirror), #8134 (matpack), #8197 (XR); tlx.js is now 6980 lines (was 7428). m4: no facade surface id in … | Tick m1–m3. Open: m4 (facade surface id, Monaco, desktop tiers; the Mac check goes on #7149) and the stale-drain follow-up, which … |
| #7874 | batch: grounding fleet — terrainYAt→groundAt … | EDIT | m2 #7962. m1 #7988 (mont_tremblant, dijon, monaco) and #8191 (zolder, spa, portimao). Raw `terrainYAt(` on tip: 146 in 41 … | Open: m1 for the rest (singapore, donington, then the next three-circuit sets; recount monaco, which is still at 8) and m3 … |
| #7965 | batch: flyby planner cost vs frame-report score … | KEEP | PROTECTED: live session (brief list; claim c7372380849 by session_01BEw9UFXk1cXMiH3DFPcDTs, 2026-12-03 08:31Z). #8135 (90dff331 … | Keep for the live session. Closing needs either a fix or Bryce accepting the named dips; that is NEEDS-BRYCE if the session can't … |

### Long-lived rolling issues and epics

| # | title | verdict | evidence | proposed action |
|---|---|---|---|---|
| #7149 | Device checks — rolling queue (phone / Mac) | KEEP | Live intake: newest row 2026-12-03 08:26Z (c7372262652, #5730 postSubmit baseline); rows added 11-27..12-02 (#8111, #8186). Folded … | Keep open. Optional body fix already noted in c7232956400: "#7093 … R7" points at a closed issue; strike or repoint that line. |
| #7148 | Bryce decisions — rolling queue | KEEP | PROTECTED: needs-decision + named live-session issue. Active: `decision: 7899 A` 12-01 19:31Z, `decision: A` 12-01 20:20Z. Body … | Keep; no action (live sessions work it). |
| #6884 | Roadmap: next work after the current queue … | EDIT | PROTECTED: epic. Struck rows done: A1 #6998, A3 #7063, B #6575, C #6993/#7168/#7209, D4 #7163, F1 #7159 (c7265794327). `ttMedals` … | Rewrite body to the open remainder only: "A2 TT medal collection — key (`ttMedals.v1` sibling vs `learnMedals.v1`) is a Bryce pick … |
| #6559 | LEARN drills: unified contract + build plan … | KEEP | PROTECTED: epic + Bryce `decision: D1 no, D2 yes, D3 yes, D4 wait, D5 yes` (c7232480262). Tip … | Keep. Open remainder (3): step 16 Stint, step 18 pit-duel (waits AI pace retune), D3 "Drive the out-lap" branch. |
| #6547 | Architecture proposal: models, tracks, scenery … | KEEP | PROTECTED: epic. Step 1 done (PR #6659, c7174539087). `LodLadder`/`lodReach` absent on tip (grep js/ tools/ empty). Triage … | Keep. Open: step 2 LodLadder table + derived FEATURES/TrackDetail/phoneEffects; steps 3-12 after it (11 of 12 open). |
| #6545 | Architecture proposal: menus … | KEEP | PROTECTED: epic. D1 #6562, P1 #6674 merged; P2-P6, P10, P11 moved to #7401 phases (#7401 now closed completed). … | Keep. Open: P7 GameModes → P8 → P9 → P12 (file P7 as sub-issue). Check #7401 closed-completed actually landed P2-P6/P10/P11; if … |
| #3899 | Dispatch | EDIT | PROTECTED: tracking. Still load-bearing: `.github/workflows/land.yml:144,324` read `dispatch:merge-pause` on the open "Dispatch" … | Corrected body: "Owner switch read by land.yml: `dispatch:merge-pause` here → land.yml arms nothing and the stale-gate sweep skips. … |
| #2945 | Deferred: plan repository history cleanup | KEEP | PROTECTED: Bryce `decision: #2945 defer` 2026-12-01 18:05Z (c7320392940). 0/5 boxes done; plan doc + … | Keep blocked; nothing actionable until a Bryce `go`. |
| #2394 | Flaky tests (daily tally) | KEEP | Machine-owned: `.github/workflows/flake-tally.yml:80` (`flake-tally.mjs --issue`) rewrote it 2026-12-03 06:54Z (91 failed runs … | Keep; no action. |
| #1780 | Board | KEEP | PROTECTED: tracking. Live: `.github/workflows/tip-alarm.yml:51` BOARD_ISSUE "1780"; orchestrator rotation blocks 2026-12-03 07:17Z … | Keep; no action. |
| #1566 | Add the deferred personality traits | EDIT | PROTECTED: epic + Bryce `decision: defer line style` (c7142456407). Body still lists tyre care/quali bias/energy as open, but PR … | Body: tick composure (#4714), tyre care, quali bias, ERS bias (#5510); drop "Link #4703"; one open row "Line style — parked under … |
