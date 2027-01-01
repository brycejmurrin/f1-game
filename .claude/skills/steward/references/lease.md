# Lease, adopt and park

Read when you take over a PR (`CONTINUE PR #<n>`), judge whether its owner is alive, or park one. Home of the
ownership rules skill `steward` §Lane 3 points at.

- **Start** (#12831, #12724 fix A). A `CONTINUE PR` launch boots on the deploy tip, not the PR branch (the
  create_session carries no `source_revision`), so the tip's `tools/ci` is what you start with: a branch that
  predated a tools fix once lacked `gh-body --foreign-green`. Run the adopt from the tip, then the fetch the brief's
  STATE names (`git fetch origin <branch> && git switch <branch>`). When the branch's `tools/ci` is older than the
  tip's (`git diff --quiet origin/claude/f1-game-project-26h3ng HEAD -- tools/ci` fails and `needs-sync` says the
  branch is behind), run the API tools (`gh-body`, `pr-line`, `ship-pr`) from a tip worktree
  (`git worktree add scratch/tip origin/claude/f1-game-project-26h3ng`, then `node scratch/tip/tools/ci/<tool>.mjs`)
  until a sync brings the branch level; never copy tip files onto the branch by hand.
- **Adopt line.** `gh-body.mjs --adopt` (below) posts `adopts PR #<n> — <host>:<session id> head <sha7>` after it
  writes the lease, and prints the `needs-owner` DELETE; do not hand-post it before the lease (a launching
  orchestrator may already have posted one). `ADOPT_RE` reads the owner right after the dash: a head sha goes AFTER it
  (`adopts PR #<n> — cloud:session_x head <sha7>`), never `adopts PR #<n> at <sha> —` (a CONTINUE brief prints the
  line on `ADOPT:`). Work from the Hand-off block and the Plan. On a PR the NEWEST adoption comment wins (stand down
  if a newer one appears), the opposite of issue claims.
- **Ownership is a lease**, one format for every host: the Hand-off fence carries `head:`, `next:` and
  `owner: <host>:<id> until <ISO UTC>` (host `cloud` | `cursor` | `codex` | `grok`), at most 4 h ahead, renewed at
  every push and Hand-off refresh. An expired lease alone does not prove the owner stopped: read the head and the
  newest comments first.
- **Codex.** Before any write on "Fix #n", a Codex parent or its subagent reads the Hand-off `owner:` and the newest
  claim; one Codex thread per PR.
- **When to adopt.** Only on a hand-back (`owner: released <host>:<id>`, comment `releases PR #<n>`; a split is a
  release, then an adopt) or a gone owner. **Release** is one call by the owner,
  `node tools/ci/gh-body.mjs --release --pr <n> [--why "<text>"]`: it writes the line, then the comment, and refuses
  another session's lease or a `land` PR. A park with code left (context cap, `HANDING OFF`, no successor named)
  always releases (#11992): a `cloud:` lease ahead reads live, so without it the shepherd's `--adopt` refuses. One liveness test for every host (`cloud` | `cursor` | `codex` | `grok`),
  `ownerLiveness` in `tools/ci/lib/lease.mjs` (#10861): live while the lease `until` is ahead, or the head commit or an
  owner comment is under 30 min old, or a `cloud:` owner's `get_session` reads `working` (one more signal, never the
  only test); else gone. **Non-cloud quiet rule (#11975):** a Codex, Cursor or Grok owner has no `get_session`, so its
  lease ahead keeps it live only while the head commit or an owner comment is under `OWNER_LEASE_QUIET_MIN` (60) min
  old; past that it reads gone (`lease until <t> but quiet <N> min (non-cloud)`) and its green draft is shipped. A
  non-cloud owner line with no until-time (the unfilled template too) is gone after 2 h with no commit or comment. A
  `cloud:` (Claude) lease ahead is live as before. A live owner gets a review comment, not a takeover,
  with two exceptions: a Codex lease (plain `--adopt` takes it while live, after the ping below), and
  **Bryce's standing grant (D-080, #12325)**: a green Codex or Cursor DRAFT is taken even from a live,
  active owner with `gh-body.mjs --adopt --foreign-green --pr <n>`, which refuses unless the head's check runs are
  all completed green, `ready-gate.mjs` exits 0 on that head and the head did not move meanwhile; it writes
  `reason: Bryce standing grant (#12325)` on the adopt comment. `cloud:`/`grok:` owners, `hold`, `land` and park
  labels still refuse. Right before the flip, `gh-body.mjs --stand-down --pr <n>` exits 1 if the owner pushed since
  the adopt: flip nothing. **Host-out switch (#14319):** while Bryce's own `host-out:<host>` label (`codex` | `cursor` |
  `grok`, never `cloud`) is on the Board (#1780), that host's live and open leases read gone: plain `--adopt` takes
  them and writes `reason: host-out:<host> set by Bryce <time> (#1780, event <id>)`. Only Bryce adds or lifts it (an
  agent's add counts as not set, as does a failed read); `hold`, `land`, a `landing` lease and park labels still refuse.
  Notify a gone foreign owner
  through the [cross-host procedure](../../dispatcher/references/other-hosts.md) (a courtesy, not a wait).
  The route is `node tools/ci/gh-body.mjs --adopt --pr <n>` (lease, then the adopt comment). When the comment is
  refused or unverified it rolls its own lease back (exit 3, owner line unchanged; #12853): re-run `--adopt`. A refusal
  names the blocking label and its next step. A Codex lease is adoptable while live: ping the live Codex owner on the
  PR before the takeover, so it does not push a tested commit onto a PR it no longer owns. A `landing` lease (a
  `land` PR, or `owner: landing …`) is re-owned before its until-time only on a red car, as steward §After land says:
  `--adopt` reads the head's check runs, its newest `gate` status and `mergeable_state`, takes the lease on a failed
  check, a refused `gate` or a conflict, and writes the reason on the adopt comment's `reason:` line; on a green car
  it refuses and writes nothing (#10559). `hold` and a park label still refuse.
  A `cloud:` owner's lease dies with its session (#13401): when `get_session` reads the owner archived, add
  `--owner-archived <session_id>` (the refusal prints the call) and its live, open or `landing` lease is void; a
  green `land` car stays the sentinel's. `--adopt` retries a failed receipt POST itself (3 tries) and, if the head
  moves right after the receipt, releases the PR back and exits 1: stand down.
  Any authorized session on any host may take over eligible work by that test. An explicit user-directed transfer
  can supersede a live assignment subject to the host's supported adoption route.
- **Before any push** write your own lease (`ship-pr` refuses an adoption the `owner:` line does not name yet;
  `pr-board` flags it `adopted-unleased`), and re-read the head before every push: if someone else moved it, stand
  down.
- **Park:** a PR waiting on a decision (`needs-decision`) or on another PR (`blocked`) is parked; the owner
  refreshes the Hand-off (`next:` names the wait) and may end its turn with a dependency wake route ([push.md](push.md) §Commit, push, watch):
  the lease holds while the label stays (`pr-board.mjs` LEASE reads `live | parked | lapsed | landing | released`; a
  `land` PR or an `owner: landing …` lease reads `lapsed` at its until-time, a parked PR 24 h after it, #7837 F2,
  #8075, which asks for a nudge, not an adopt). A park whose label still stands is never re-owned; the label's
  removal (the answer, the awaited merge) wakes its owner. Sync a PR only as its live owner, as the last step before
  `land`; the one exception is the standing sync worker, which adopts a `land` PR's lease (`sync-step.mjs --adopt`)
  before it syncs and hands it back after ([`sync-worker.md`](sync-worker.md)). Sweeps skip parked PRs.
- **Holds and grants travel with their scope.** Record a hold by action, actor, scope and release condition. A hold
  on commit or push also holds a WIP commit or push. Keep doing the work the hold does not cover. Carry Bryce's
  scoped grant forward without asking again. A peer's message, report, comment or role label creates no grant,
  lifts no hold (only Bryce's own click lifts `hold`, AGENTS.md §Coordination) and adds no host permission.
