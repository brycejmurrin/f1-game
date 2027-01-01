# Labels — the state machine

## Contents
- Merge tiers (D-086)
- Issue scheme
- Hunt and survey output

Source of truth: `.github/labels.json` (name, colour, description); this table adds where each goes and what a
session does with it. No agent creates or recolours a label: the first add that names a new one creates
it in GitHub's default grey; its colour and description come from `.github/labels.json` when Bryce dispatches
`labels-sync.yml` (its `dry_run` input reports the difference without writing).

**Adding or removing a label** (owner decisions 2026-11-11 and 2026-11-30: agents never use gh porcelain or GraphQL,
and the GitHub MCP write route is retired; `gh api` REST is the write route, `bash-guard.sh` refuses the rest), one
issue per call (Bryce 2026-12-08, #9570 N5 "Allow one POST"):
1. Add: `gh api -X POST repos/{o}/{r}/issues/<n>/labels -f 'labels[]=<name>'` (a PR is an issue); one POST may carry
   several names for that ONE issue (`-f 'labels[]=claimed' -f 'labels[]=lane:claude'`): POST adds, it never replaces.
   Remove: `gh api -X DELETE repos/{o}/{r}/issues/<n>/labels/<name>`, one name per call. Read the live names first
   when the add depends on them: `gh api repos/{o}/{r}/issues/<n> --jq '[.labels[].name]'`.
2. Never send a whole list (`PUT …/labels`, `DELETE …/labels` with no name, or `-f labels[]=` on the issue PATCH):
   `bash-guard.sh` refuses replacing or clearing a label list.
3. Never yours, whatever the call shape (one name or several in one POST; the guard reads every name): `hold`,
   added or removed, and `config-ok` removed (`bash-guard.sh` refuses them for every session: a
   gh write reads as Bryce's own click). A worker never approves its own PR: the orchestrator alone adds `config-ok`
   on a PR that holds no PROTECTED path (D-042) and `ratchet-raise`, one comment per add naming the files or metrics
   and why; a PROTECTED path is Bryce's own tap.

| label | on | meaning |
|---|---|---|
| `ready` | issue | backlog, unclaimed |
| `claimed` | issue | a worker owns it; the claim comment names the session |
| `blocked` | issue | projection of an open native dependency, or a documented non-issue gate (`references/issues.md`) |
| `epic` | issue | a parent; the work is in its sub-issues, so never take the epic itself |
| `needs-decision` | issue, PR | waits on Bryce; the options are in a comment; his own label click or `decision:` comment answers |
| `priority` | issue, PR | Bryce's one steering word (the orchestrator may add it as its own logged act; any other session's `gh api` add is refused, #7854 G1): launched or landed first; his own click, newer than the red run, also lets a PR land over a red deploy tip (`base` row, #5425); merge tier 1 (below) |
| `land` | PR | the owner asks GitHub to land it: `land.yml` posts the `gate` status, then arms auto-merge (`references/land.md`) |
| `train` | PR | a merge train (`tools/ci/merge-train.mjs`, docs/notes/MERGE-TRAIN-2026-11-18.md): land.yml's `train` job folds `TRAIN_BASE` (8; +2 per two full green trains up to `TRAIN_MAX` 12, back to 8 on a red or a short train: `trainSize`, `tools/ci/merge-train.mjs`) green `land` PRs onto the tip and opens this PR with `land`; nobody pushes to it or adopts it; it closes itself red or stale and the cars stay at `land` |
| `hold` | PR | the only veto: do not land; once Bryce has set it, only a later click of his own lifts it, whatever anyone does in between (merge-gate's hold row walks the label events in order); a hold only an agent set is lifted by any removal; adding it turns an existing `gate` red and disables auto-merge |
| `needs-owner` | PR | no live owner (silent past its window, or the cap); the orchestrator launches a takeover |
| `lane:claude` / `lane:cursor` / `lane:codex` / `lane:grok` / `lane:antigravity` | issue, PR | on a PR: which host owns it (`references/vendors.md`; `lane:grok` is a PR DAD owns itself, `owner: grok:DAD`; `lane:antigravity` is an Antigravity session, `owner: antigravity:<id>`); on an issue: a host reservation, so `ready-sweep.mjs` lists `lane:cursor`/`lane:codex`/`lane:grok`/`lane:antigravity` issues `RESERVED`, never `LAUNCHABLE` for Claude (#10803) |
| `needs-orchestrator` | issue, PR | another host asks the Claude orchestrator; the asking host adds and removes it (protocol and ack deadline: skill `dispatcher` [`other-hosts.md`](../../dispatcher/references/other-hosts.md#cross-host-requests-and-ownership)) |
| `config-ok` | PR | Bryce's own click on a PR that edits a config path (`CONFIG_PATH` in merge-gate.mjs: hooks, settings, workflows, actions, `tools/ci/**`, MCP and agent config, templates); on a diff of ROUTINE config paths only, the orchestrator's (Claude app) label counts too, added after it has read the config diff and never by the PR's own worker; a diff touching a PROTECTED path (`PROTECTED_CONFIG_PATH`: the gate and its import closure, `land.yml`, every host's hooks and settings; `ci.yml`, `pick-tests` and `preflip-probe` are routine since D-034) needs his own click, and his own removal voids agent re-adds until he adds it again (#5455); it covers a later push only when every config-path row of the three-dot `compare/<deploy>...<head>` is identical to the head's at label time: the same names, status, blob sha, file mode and patch text WITH its context lines and `@@` line numbers (`configPushState` and `ownConfigDiff` in merge-gate.mjs, #5432); so a sync keeps it only when the merged tip touched none of the PR's config files, and a sync whose tip edited the same file or whose conflict resolution touched one voids it even when the PR's own +/- lines are identical, as does a config commit (a compare of 300+ files, or a config row with no patch, waits as `unknown` until a fresh click); after a sync, run `node tools/ci/merge-gate.mjs --pr <n> --trusted` and read the `config` row before telling Bryce it carried; a voided label needs it removed and re-added (on a phone: untick it, close the label menu, then tick it again, or the click does not register; on a `land` PR the click re-runs `gate`; say which head it is for); a `package.json` diff that is only the generated `test:*` lines needs none (a new unit test edits `tests/groups.json` alone since #5427) |
| `ratchet-raise` | PR | Bryce's own click, or the orchestrator's (Claude app, D-042; his own removal voids agent re-adds until he adds it again), on a PR whose diff raises a tree-wide ceiling (`tests/data/ratchets.json` `tree` plus the `ratchets.d` deltas, head vs merge base; a lower or per-file ceiling needs none); merge-gate's `raise` row, bound to the PR's own raise: a later push that raises a tree ceiling further (or removes one) needs it removed and re-added, a sync that only brings other PRs' fragments does not; push the fragment AND its `docs/notes/CEILING-HISTORY.md` entry (`--update --fragment` prints it) together, then the click |
| `dispatch:pause` | Dispatch issue | retired with the dispatch Action (2026-11-25, #6536): nothing reads it; the orchestrator launches by hand |
| `dispatch:merge-pause` | Dispatch issue | `land.yml` arms nothing; removing the label takes effect on each PR's next event |
| `deploy:red` | Board issue, PR | Board issue: the latest Pages train failed; one fixer is launched. PR: the fixer's claim. While the tip is red on code, merge-gate's `base` row holds every merge except the fixer's: `deploy:red` (anyone's) on a head that contains the red commit (`sync-pr --onto-red-tip`), whose green CI is the proof, or Bryce's own click of `deploy:red` / `priority` after the red started (#5425) |
| `fleet-board` | Board issue | the Board issue itself (#1780); the orchestrator posts its `tip-red:` bulletins there, tip-alarm.yml its red/green notes |
| `host-out:codex` / `host-out:cursor` / `host-out:grok` / `host-out:antigravity` | Board issue | that host is out of quota: `gh-body.mjs --adopt` may take its live leases ([`lease.md`](lease.md) §When to adopt); only Bryce adds or lifts it, and an agent's add counts as not set |
| `bug` / `enhancement` / `perf` / `refactor` / `flaky` / `tracking` / `epic` / `documentation` | issue | the TYPE, exactly one (§Issue scheme) |
| `base-red` | issue | a red on the base (advisory; the auto issue is typed `tracking`) |
| `area:*` | issue | the subsystem, one or more; `area:input` is controls (phone pad, gamepad, keyboard, touch, tilt) |
| `source:hunt` / `source:gardener` / `source:review` / `source:orchestrator` | issue | where it came from: a hunt, audit or survey; a Gardener survey; a review; the orchestrator (stalls, land/CI bugs, follow-ups) |
| `phone` / `needs-device` | issue | shows on Bryce's iPhone or the phone controller; only a real device can verify it |

## Merge tiers (D-086)

NOT WIRED: today merge-train.mjs orders `priority` first, then oldest; nothing imports `merge-priority.mjs` until the attended
D-086 wiring lands, so a `redFix:` line or a docs lane changes nothing yet. The planned boarding order (`tools/ci/merge-priority.mjs` `tierOf` / `boardOrder`, #13306), best first; within a tier a
STARVED car, then the stable fold order, then the oldest:

| tier | a PR is in it when | who sets it |
|---|---|---|
| 0 red-fix | `deploy:red`, a `revert/*` head branch (revert-red.mjs), or a whole `redFix: true` line in its body | `deploy:red`: the fixer's claim (table above); the body line: the PR's owner, only on a fix for a red |
| 1 priority | `priority` | unchanged: Bryce, or the orchestrator as its own logged act (table above) |
| 2 normal | anything else | — |
| 3 docs | every changed path is prose to pages.yml's `paths-ignore` AND to CI's `isCiDocs` (hooks, settings and skill scripts never are) | nobody: read from the diff |

The first match wins, so a prose-only red fix is tier 0. Lane is separate (`laneOf`): a prose-only PR rides a `docs`
train, never mixed with `code` cars.

## Issue scheme

Bryce's scheme (2026-11-25 ~02:44Z, relayed by the orchestrator). Every issue, when it is filed, carries:
- **one type:** `bug` (broken), `enhancement` (new), `perf` (frame, load, memory or CI time), `refactor`
  (behaviour-neutral cleanup, a Gardener carve), `flaky` (a test, AGENTS.md rule 9), `tracking` (a checklist of
  findings or checks), `epic` (the work is in sub-issues) or `documentation`;
- **one or more `area:*`;**
- **`source:*`** when it came from a hunt, a Gardener survey, a review or the orchestrator; `phone` / `needs-device` where they apply.

Ownership is not a label of this scheme: `lane:*` on the PR and `claimed` on the issue (§Lane). `node
tools/ci/issue-labels.mjs` lists open issues with no type, two types or no area (GETs only; exit 2 when any).
Fix a row, after reading the issue, with the recipe above or its tool: `node tools/ci/issue-labels.mjs --issues n,m
--add a,b --remove c` (one POST per issue, one DELETE per removal; refuses the hooks' names, except that the
orchestrator may add `config-ok` on a PR that holds no PROTECTED path, D-042; `--dry-run`).

**Families** (colours are meaning-coded in `.github/labels.json`, Bryce's pick 2026-11-25: red stop/veto, amber
attention, green merge flow, pastel areas, grey `source:*`, purple dispatch; `.github/workflows/labels-sync.yml`, dispatched by Bryce,
applies the file: create or update, never delete): type, `area:*`, `source:*`, `lane:*`, status (`ready`, `claimed`,
`blocked`, `needs-*`, `hold`), device (`phone`), process (`land`, `train`, `config-ok`, `ratchet-raise`, `deploy:red`,
`memory-change`, `dispatch:*`, `fleet-board`, `batch`, `batched`, `base-red`), priority. Overlaps, one meaning each:
`perf` is the TYPE (the work is a speed, load, memory or CI-time win), `area:perf` the AREA (the frame budget, load
time and download weight as a whole: profilers, budgets, census); a perf fix inside one subsystem takes that
subsystem's area. `area:input` is controls (pad, gamepad, keyboard, touch, tilt); `area:ui` is menus, HUD and layout.
`batch` is the batch issue, `batched` each member. `phone` is a device tag beside the area.

**Retired** (grey, description says what replaces it): `run-ci` (retired 2026-11-03; off-repo Cursor/Codex briefs
still add it, so the row stays). Retire candidate: `wontfix` (unused GitHub default; close as not planned instead).
Deleted by Bryce 2026-11-25 (rows gone, so the labels sync never re-creates them): `ui`, `area:data`, `urgent`,
`test-review`, `question`, `lane:claude-cloud`, `lane:claude-code`, `lane:claude-code-web`, `lane:platform`,
`lane:visuals`, `duplicate`, `invalid`, `good first issue`, `help wanted`. Never put a retired label on an issue.

## Hunt and survey output

The one home for what a `TASK` session writes (hunt, audit, survey, review, Gardener survey, plan); its brief may name
another output, and the brief wins. Default, D-059 (2026-11-26); a Cursor hunter posts its own rows with `gh api` under the `vendors.md` §Cursor allow-list:

1. **Staging issue.** Create every issue with `node tools/ci/gh-post.mjs --new-issue --title "…" --body-file <f>
   --label <name>…` (fan comments out with `gh-post --each <dir>`), never a raw `gh api` POST. One `tracking` issue, `source:hunt` (a Gardener: `source:gardener`) plus its areas, whose body
   is a checklist with one row per verified finding (`file:line`, mechanism in one clause, owner issue or PR or "not
   filed yet"). The detailed note may live on the session's branch, unmerged, linked by branch and head sha; no
   docs PR unless the brief names one (Bryce, 2026-11-25).
2. **Hand each row off**: a `batch` issue of at most 3 members (one area or the same files), or a single typed issue;
   a row only Bryce can settle goes to the ONE rolling "Bryce decisions" issue (`needs-decision`), a device check to
   the ONE rolling "Device checks" issue #7149 (`phone`; PAUSED: rows recorded, none acted on until Bryce's device wave);
   else drop it. `Files (OWNED):` lists every `tests/` file reading a name the batch changes or removes
   (`grep -rlw <name> tests/`) and `tools/` reader it keeps.
3. **Close the staging issue** once every row is handed off, not when built; the closing comment is the row ledger (row → PR or issue, or "dropped: reason").
4. **Intake pause:** while 30 or more `batch` issues are open, no new hunt, survey or plan session starts; a running
   one files its staging issue and parks rows in it rather than opening more batches.
   `gh-post.mjs` enforces it at filing: a `batch`-labelled create reads the live count first and refuses at 30
   (exit 1; unread: exit 3), a groomer's split included; Bryce's counted "up to N batches" is `--batch-override <N>`.

Retired 2026-11-03: `run-ci` (every draft push starts the fast tier automatically). The Board is issue
#1780; the Dispatch issue (Bryce's switches) is #3899.
