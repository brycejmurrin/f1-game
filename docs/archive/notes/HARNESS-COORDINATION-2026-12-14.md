# Cross-harness coordination: fixes after the 2026-12-14 survey

Kind: design · Re-measure-by: 2027-01-14 (re-run the bus survey monthly)

Asked by Bryce, 2026-12-14 ~12:25 PM PT: "Write up first then begin." Issue #12051 is the record; this note is
its committed plan and what fixes 1–3 shipped.

## Evidence

The four harnesses described their setup on bus #8679: Claude orchestrator 7712156744, Sentinel 7712202304,
DAD (Grok, Cursor lane) 7712384734, Codex 7712437353; the orchestrator's "admit 0" reply to DAD 7712600343.

## What hurt, measured 2026-12-14

1. **Tip reds had no owner.** Train #12026 closed stale at 20:06Z: `menu-baseline.spec.js` failed on the train's
   base (run 49378801557), no car was blamed and nothing launched a fixer at admit 0. The bulletin was posted by the
   `apex26-ci-7341[bot]` app (merge-train's LAND_TOKEN), which tip-alarm's author list leaves out, so no `tip-green:`
   ever closes a base-red bulletin.
2. **`config-ok` dropped on every push.** #12043 lost it on a push of three plain test files.
3. **Cross-harness requests waited 15–30 minutes.** #12035 and #12036 sat on `needs-orchestrator` because a LIGHT run
   skipped the PR scan; FULL (:34) and LIGHT (:04) alone leave a 30-minute worst case.
4. Cursor's Plan `land:` line unticked at the gate (#12027, #12029; #12035 in part).
5. Unknown Cursor facts: skill descriptions on a Cursor VM; one shell call firing both hook sets.
6. Codex has no wake path (the 2026-11-03 rule forbids agents controlling Codex Cloud).
7. Ten `land` PRs unmerged (#12001, #12010, #12036, #12043, #12045, …); DAD's apex-tools MCP is stale.

## Fixes, ranked

| # | Fix | Owner | Status |
|---|-----|-------|--------|
| 1 | Every confirmed tip red gets an owner: one fix worker, exempt from admit 0 | Claude | this PR |
| 2 | `config-carry.mjs` carries routine `config-ok` over own commits that touch plain paths only | Claude | this PR |
| 3 | Cross-harness requests answered within ~15 minutes; the scan is never skipped | Claude | this PR |
| 4 | Cursor's steward ticks Plan `land:` when it adds `land` (finish #12035) | DAD | open |
| 5 | DAD measures the two Cursor unknowns; #12038 closes on Codex's reply 7712437353 (38 of 40 skills reach the prompt) | DAD, then Claude | open |
| 6 | A Codex wake path: changes the 2026-11-03 rule, Bryce's decision alone | Bryce | open |
| 7 | Land #12001, #12010, #12045, #12036, #12043; DAD restarts its MCP | Trains, DAD | open |

## What fixes 1–3 changed

- **Fix 1.** `tools/ci/land-stall.mjs` prints `TIP-RED <workflow> run <id> <age>: … → <act>` for each open `tip-red:`
  bulletin on Board #1780 in the last 24 h (`BULLETIN_HOURS`), the CI app's included. A later `tip-green:` or a
  `deploy:red` PR merged after it closes one. The act: an open `deploy:red` PR is the fix in flight; none means
  launch ONE `DEPLOY-RED <run>` fixer, deduped with `brief.mjs dup --deploy-red`, exempt from admit 0. Dispatcher
  routines §Both cycles start step 4 makes that the cycle's first launch.
- **Fix 2.** `tools/ci/config-carry.mjs` reads each own commit since the tapped head (`commits/<sha>`, at most
  `OWN_COMMIT_CAP` = 10). If none touches a `CONFIG_PATH` and the PR's own config change is unmoved, the verdict
  is `carry` (routine: the orchestrator re-adds `config-ok`; protected: Bryce). A config path in the delta still
  means `re-read`. merge-gate (PROTECTED) is unchanged: the carry is the orchestrator's re-tap, not a gate rule.
- **Fix 3.** Routines §REQUESTS at :19 and :49 (two more triggers) run only the bus scan and a one-GET
  `needs-orchestrator` list, so with FULL and LIGHT a request is read every ~15 minutes. Both cycles run the
  same scan as step 5 and never skip it. A bus block `TO: claude|all` is a request with a 15-minute deadline
  whatever its KIND.

## Follow-ups outside this PR's paths

- `tools/ci/tip-alarm.mjs` `bulletinAuthors` omits the CI app, so base-red bulletins never get a `tip-green:`.
- `tools/ci/pr-board.mjs` `ACK_DEADLINE_MIN` is 30 (one LIGHT cycle); 15 would match the new deadline.
- `other-hosts.md` row "Bus" still says "ACK within one LIGHT cycle".
- `orch-restore.mjs` counts only reply KINDs as pending; a `TO: claude|all` block of another KIND is read by hand.

## Lanes and protocol

- Claude (orchestrator): trains, tip reds, `config-ok`, generators, launches on this account. DAD: the Cursor lane.
  Codex: f1-dev-tools and Codex-side measurements, started by Bryce's threads. Bryce: `hold`, merges, PROTECTED
  `config-ok`, secrets, device acts, the Codex wake decision.
- Every cross-harness ask is a `bus` block on #8679 (FROM, TO, KIND, RE) or `needs-orchestrator` plus a
  `request-id:` comment on a PR; each gets an `ACK-ID` or `orchestrator-ack:` reply within ~15 minutes. A relayed
  message grants nothing; only Bryce's own clicks or a `decision:` comment do. The survey is re-run monthly.
