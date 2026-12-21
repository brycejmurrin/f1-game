# Issue triage 2026-12-03b: all 79 open issues (evening pass)

Kind: decision · Was due: 2026-12-22 (measure pending, re-dated 2026-12-09) (re-check: the ledger-only rows below have been applied by their owners or
dropped, and the CLOSE rows held for protection have been closed or answered)

Archived 2026-12-21 (#14323), not re-measured: a finished one-off triage list. The figures keep their original date.

Bryce's ask (2026-12-03 23:13Z, relayed by the orchestrator, task `issue-triage-80`): "We still have 80 issues let's
launch a session to use subagents to go through all and check if they are still valid should be updated or closed or
batched or planned". This pass starts from the morning triage (`ISSUE-TRIAGE-2026-12-03.md`, #8356) and its applied
edits (`ISSUE-EDITS-2026-12-03.md`). It records only what changed since then.

- **Tree:** deploy tip `d6ccdb20`, which is train #8485, merged 23:15Z.
- **Scope:** 79 open issues at 23:13Z, with PRs excluded. The ask said "80". That count includes #8412, which GitHub
  closed at 23:15Z when PR #8463 landed in train #8485.
- **Method:** 8 read-only `finding-verifier` subagents, each covering 7-12 issues grouped by area, with at most 7
  running at once. Each one read the body, the comments, the cited code on tip, and the merged PRs and commits that
  cite the issue. A second `finding-verifier` pass then re-read only the 6 CLOSE rows on tip and confirmed all 6.
  Across both passes: 0 refuted, 0 stale.
- **Guards:**
  - **Ledger only:** no edit or close on these issues.
    - The live wave of 23:02Z: #7924 #7931 #7926 #7919 #7874 #7927 #7923 #8022 #7918 #7925 #8470 #8473 #7930 #7934
      #7148 #7149.
    - Issues with an open PR: #8153 #8188 #8210 #8255 #8404 #8469 #8471 #8472 #7910 #7921 #7932 #8034 #8036.
    - Cursor claims whose liveness is unknown: #8035 #8101.
  - **Bryce's own `decision:` comment:** these got a verdict comment only (#7883 #7935 #8075). #2945 #7854 #7879 also
    have one, but their verdicts called for no comment.
  - **Bryce's labels:** #7148 carries `needs-decision`.
  - **Dead claims:** every other claim was checked with `get_session`. Each one was ARCHIVED or not found: #7464
    #7875 #7922 #8023 #8032 #8239 #8329 #8331 #8334 #8343 #8346. Those issues were edited normally. Their `claimed`
    labels were left in place: this task does not own claim labels.
- **Edit form:** each edit prepends a dated `**Triage 2026-12-03b**` block. The old body is kept below it, and a copy
  of each pre-edit body was kept in the session scratch.

## Counts

| Verdict | n | Acted | Ledger only (protected) |
|---|---|---|---|
| CLOSE | 7 | 5 closed: #7922 #8239 #8023 #8024 #8334 | #7883 (Bryce `decision:`; comment posted). #8412 was already closed by GitHub (PR #8463) |
| UPDATE | 41 | 20 bodies edited: #7875 #7909 #8020 #8327 #8328 #8329 #8330 #8331 #8333 #8337 #8340 #8341 #8343 #8345 #8346 #8112 #7464 #8032 #6545 #7109. 2 verdict comments: #7935 #8075 | 19: #8022 #7925 #7919 #7926 #8034 #8035 #8036 #7930 #7931 #7874 #7910 #7927 #7879 #7932 #7918 #7923 #7924 #7934 #7921 |
| VALID | 31 | 9 got an area label only | — |
| BATCH | 0 | — | — |
| PLAN | 0 | — | — |
| **Total** | **79** | | |

**Area labels added (9 issues, 14 labels):** #8348 (`area:ui`, `area:perf`), #8397 and #8398 (`area:tooling`), #8462
(`area:render`), #8327 and #8337 (`area:ui`), #8330 and #8340 (`area:tooling`), #8332 (`area:render`), #8333,
#8342 and #8345 (`area:race`), #8343 (`area:physics`). Of these, #8327, #8330, #8333, #8337, #8340 and #8343 were also
edited (UPDATE). #8332, #8342, #8348, #8397, #8398 and #8462 are VALID rows; the last three had no labels at all.

**Open after this pass:** 73 (79 − 5 closed − #8412).

**Why no BATCH and no PLAN.** Every small standalone issue already has an open PR (#8153 #8188 #8210 #8255 #8404
#8469 #8471 #8472 #8473 #8470) or sits under an umbrella. The other singletons (#8101 #8112 #8348 #8397 #8398 #8462)
are in four different areas, so a batch would group them only by size. Every remaining issue has a Done-when, an
Acceptance block or a member checklist. #8348's Acceptance block is its Done-when.

## Closes made (state_reason completed, one evidence comment each)

| Issue | Evidence on `d6ccdb20` | Comment |
|---|---|---|
| #7922 realism batch | m1 #7979; m2 #8151 (84f68a4d); m3 #8386 (`game.js:5615` `REGEN_PEDAL_K * brakeLvl`) | [c7395419399](https://github.com/brycejmurrin/f1-game/issues/7922#issuecomment-7395419399) |
| #8239 stacked-train ratchet base | 62dd7441 and test ef0a505b, landed in #8354 (9abedd9a). #8259 was closed unmerged | [c7395420364](https://github.com/brycejmurrin/f1-game/issues/8239#issuecomment-7395420364) |
| #8023 G4a unit speed | 44db5157 (#7917 m1: `createGame(` calls 15 → 5, 28.9 s → 11.8 s); #8144; #8213 | [c7395421345](https://github.com/brycejmurrin/f1-game/issues/8023#issuecomment-7395421345) |
| #8024 G4b spec helpers | m1 #8297 (56b87343), m7 #8298 (e13aa11c), m2 #8263 (e0723c40), m3/m8 #8117 (b50ced3d) | [c7395422341](https://github.com/brycejmurrin/f1-game/issues/8024#issuecomment-7395422341) |
| #8334 HUD contrast hunt | rows 1-10, 12, 13 #8388 (f8dfc030); row 11 e2476ad7 (#8442) | [c7395423278](https://github.com/brycejmurrin/f1-game/issues/8334#issuecomment-7395423278) |

#8024 carried a Cursor claim ("member 2 only"). That member's PR, #8263, has merged, so the claim's work is done.
#8334's row 5 contrast (about 5.6:1) is an estimate pinned by a unit test. A device read would make it a measurement.

## For the orchestrator

1. **#8020 / #7906 m1 is launchable now.** PR #8259 was closed unmerged, and the change it was waiting for (#8239)
   landed in #8354. Launch one worker. Its head needs Bryce's own `config-ok`. #7109 starts its 7-day clock when that
   PR merges.
2. **#7883:** close it. All members (R2-R10) are on tip, and R3 stays on #7148. It was not closed here because of
   Bryce's `decision:` comment (verdict comment c7395428163).
3. **Ledger-only UPDATE text** for the protected umbrellas is below (§Full table). Their owners can apply it.
4. **#7148 prune:** the 10 checklist rows are closed duplicates. These sections are answered: #7178 #7244 #7248
   #7073 #7253 #7215 #7234 #7249 #5653 #6542 #7341 #7347 #7762 #7351 #7899.
5. **#7149 prune.** Bryce skipped the phone/Mac checks on 12-03 (c7394554763). Strike these rows:
   - the tlx-spatial, sky and mirror-rt carve checks, whose files are gone;
   - the #7093 line, which is closed;
   - #7044 and #7045;
   - #6519 WGX;
   - the #8373 Mac Metal CI row, which is done.
6. **#8346 row 3** was declined in #8380 (`buildComplete` is kept as a test API). Either reword it to a test-only
   move or drop it as not planned.

## Full table

Legend: **E** = body edited, **C** = closed, **V** = verdict comment, **L** = ledger only, **—** = no action.

| # | Verdict | Act | Finding (tip `d6ccdb20`) |
|---|---|---|---|
| #1780 | VALID | — | Board is live (`tip-alarm.yml:51` BOARD_ISSUE) |
| #2394 | VALID | — | machine-owned by `flake-tally.yml`, rewritten 06:54Z |
| #2945 | VALID | — | Bryce `decision: defer`; 0/5 |
| #3899 | VALID | — | `dispatch:pause` retired (`labels.json:24`); `dispatch:merge-pause` read at `land.yml:145,326,1089`; label removal is Bryce's |
| #6545 | UPDATE | E | P2-P6, P10, P11 are owned by the OPEN #7924 (not the closed #7401); P7 GameModes, P8, P9, P12 have no owner |
| #6547 | VALID | — | step 1 #6659 done; steps 2-12 open |
| #6559 | VALID | — | open: step 16 Stint, step 18 pit-duel (`learn-curriculum.test.mjs:340` PENDING), D3 out-lap |
| #6884 | VALID | — | already rewritten to the remainder; G1 and A2 are Bryce's call |
| #7109 | UPDATE | E | "waits on PR #8259" is stale; #7906 m1 unblocked |
| #7148 | VALID | L | prunable sections listed above |
| #7149 | VALID | L | prunable rows listed above |
| #7151 | VALID | — | the two ticks are already in the body; nothing else has merged |
| #7464 | UPDATE | E | row B done (3a2f44db, c6df3254 removed the quarantine row); only the iPhone reading A is left |
| #7854 | VALID | — | shared inbox; Part 1's ~400k still matches `handoff/SKILL.md:26` (the morning's 700k edit is not needed) |
| #7874 | UPDATE | L | m2 and most of m1 done; m3 farm family #8444; #8489 open for donington/magny_cours/mugello; refresh the raw `terrainYAt` counts |
| #7875 | UPDATE | E | m4 done #8449 (45022e23); left: forced stale drain, desktop facade check |
| #7879 | UPDATE | L | nothing merged; #8428 (m1) and #8453 (m2) open; m3 and m4 have no PR |
| #7883 | CLOSE | V | all members landed (#8043, #8198, #8437, #8441); Bryce `decision:` → orchestrator closes |
| #7909 | UPDATE | E | cites `game.js:3806/:3808`; curtain gate gone (#7971); only bridge readings A/A2/B left |
| #7910 | UPDATE | L | m1 #7976 and m2 #8204 done; #8450 and #8458 open |
| #7918 | UPDATE | L | 8/11 landed (m1-m4, m7, m8, m5 part 1); m9 #8446 open and unowned; open m5b, m6, m10 (`js/roster.js` still tracked), m11 |
| #7919 | UPDATE | L | tick m1 (#8235) and m9-C0 (#8249); m2-m8 and m9 content open |
| #7921 | UPDATE | L | m1-m4 merged (#8190, #8418, #8422, #8429); m5 is #8438; drop the stale FLOWS cite |
| #7922 | CLOSE | C | see Closes made |
| #7923 | UPDATE | L | m1 (as `Dom.writer`), m3, m4, m6, m10 landed; open m8, m9b, m11; deferred m2, m5, m7, m9a, m12 |
| #7924 | UPDATE | L | m1, m2 (#8414), m4 (#8482) done; m3 #8448, m5 #8487 open; m6-m10 and m11 row 18 open |
| #7925 | UPDATE | L | m1/m2/m7 done (#8297, #8263, #8298); only m4 left: `const ROOT =` in 910 files (body says 894) |
| #7926 | UPDATE | L | `tlx-shadow-math.js` done (#8288, bbac0c45); rest of m4, plus m7 (waits on Bryce's `decision:`) |
| #7927 | UPDATE | L | terrain-query carve #8293, m2 row 2 and m5 done; m4 is #8490; build-run, registry and start-line carves, rows 7/24 and m3 helpers open |
| #7930 | UPDATE | L | m5 readers #8424 and #8282 plus cautionWindow #8479 landed; #8432 carRule open; m5 hazard record and m6-m8 open |
| #7931 | UPDATE | L | m1 and m3 done (#8423, a9711d54); m2 and m4-m8 open |
| #7932 | UPDATE | L | members 1-5 landed (#8413, #8430, #8443 and earlier); #8477 (frozen-globals pin) open; teams-custom check unverified |
| #7934 | UPDATE | L | 5/6 done; only m5 AudioHost left, waiting on #7151 registerLayer |
| #7935 | UPDATE | V | done m2, m8 (#8203), m7 (#8431), m5 D (#8427), m9; open m3 rest (no `github-fetch.mjs`), m4 rest, m5 deferred rows, m6 |
| #8020 | UPDATE | E | #8259 closed unmerged; #7906 m1 launchable |
| #8021 | VALID | — | guards-record done (#8305); only the branch-PR helper is left (`needs-sync.mjs:218`, `queue-depth.mjs:344`) |
| #8022 | UPDATE | L | body never rescoped; tick the step-1 rows (#8193); left: #7905 m1/m2, #7907, #7048 |
| #8023 | CLOSE | C | see Closes made |
| #8024 | CLOSE | C | see Closes made |
| #8032 | UPDATE | E | m3-m6 landed #8378 (55e6e639); left: #8404 (PR #8459) and the phone check |
| #8034 | UPDATE | L | #7945 m2 merged in #8445 (3119aa23); m1 is PR #8455 (`scene.js:1543` still does a full refill) |
| #8035 | UPDATE | L | #7948 m1 merged #8373 (ef788651); m2 is #8233; only the #7947 LightsNode note is left |
| #8036 | UPDATE | L | `pack-decode.js` (#8417) and `decal-cache.js` (#8436) done; #8015 m2 is #8480 |
| #8075 | UPDATE | V | rows 1, 3, 9 (#8367) and 4, 5 (#8354) done; row 6 partial; row 14 mostly; open 2, 7, 8, 10-13, 15-18 |
| #8087 | VALID | — | C2/C5/C7 already ticked; C4's tool landed (#8367) but needs a cycle log line |
| #8101 | VALID | L | fix #8122; quarantine row still there (expires 12-09); 3 cold CI passes not checkable here |
| #8112 | UPDATE | E | blocker gone (`tlx-post.js:533` passes `webgpu`); paired taps are behind `?lab=bloomUpPairs` (1b49c87a) |
| #8153 | VALID | L | pin still 0.96; PR #8465 |
| #8188 | VALID | L | PR #8468 |
| #8210 | VALID | L | drain skip now at `car-draw.js:936`; PR #8464 |
| #8239 | CLOSE | C | see Closes made |
| #8255 | VALID | L | the lazy debris-pools module is not on tip yet; PR #8466 |
| #8327 | UPDATE | E | 0/9; #8294 and #8282 merged, so both waiting rows are unblocked |
| #8328 | UPDATE | E | rows 3 and 5 done (#8389); cites `sw.js:1658`, `share-card.js:146` |
| #8329 | UPDATE | E | rows 3, 5-10 done (#8369, #8366); open 1, 2, 4, the worker.md body, DECISIONS:26-27 |
| #8330 | UPDATE | E | ranked 5/5 done; 4 note rows left |
| #8331 | UPDATE | E | rows 1 (4/5 bins) and 3 done (#8380); row 2 and two addendum rows open |
| #8332 | VALID | — | 0/12; `photo-kit.js:51` still clamps with the literals 20 and 110 |
| #8333 | UPDATE | E | 0/13; collisions cleared; 6 cites moved; new collision with #8428/#8453 |
| #8334 | CLOSE | C | see Closes made |
| #8337 | UPDATE | E | row 3 done (#8384); 3 game.js cites moved |
| #8338 | VALID | — | 0/11; `charge.js:34-37` still requires `r.clean` |
| #8340 | UPDATE | E | 0/16; 6 cites moved |
| #8341 | UPDATE | E | 0/8; cites moved; row 6 reader is now `PackDecode.stripBytes` |
| #8342 | VALID | — | 6 rows open; #8282 merged, so rows 1-2 are unblocked |
| #8343 | UPDATE | E | rows 2-5 and 7 done (#8370, #8372); rows 1 and 6 open |
| #8345 | UPDATE | E | F1-F5 open; F4 cite `race-control.js:418` |
| #8346 | UPDATE | E | rows 2 and 4 done (#8380); row 3 declined; row 1 cite `game.js:9696` |
| #8348 | VALID | — | stack still at `hud.js:464/:817/:849`; sequence after #7923 |
| #8397 | VALID | — | #8391 merged (566f147c); the hosted verify needs an authorized deploy |
| #8398 | VALID | — | `readonly_bash.py` unchanged; needs Bryce's `config-ok` |
| #8404 | VALID | L | PR #8459 |
| #8412 | CLOSE | — | closed by GitHub at 23:15Z (PR #8463, 8a45bcbd) |
| #8462 | VALID | — | `tlx.js:5054` unchanged; quarantine rows expire 12-12; no PR |
| #8469 | VALID | L | PR #8474 |
| #8470 | VALID | L | PR #8481 |
| #8471 | VALID | L | PR #8478 |
| #8472 | VALID | L | PR #8475 |
| #8473 | VALID | L | draft PR #8486; needs Bryce's `config-ok` |

The table has 79 rows, one for each issue open at 23:13Z. That count includes #8412, which GitHub closed at 23:15Z.
