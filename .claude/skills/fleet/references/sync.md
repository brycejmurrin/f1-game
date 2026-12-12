# Sync worker — the wave's one standing `SYNC <n>` session

Read when your brief's address is `SYNC <n>` (role `sync`, tag `apex:sync-worker`, `model: sonnet` from
`tests/data/fleet-roles.json`). The core every fleet session shares is [SKILL.md](../SKILL.md).

- **Protocol:** skill `steward` [`references/sync-worker.md`](../../steward/references/sync-worker.md) (§Per PR,
  §Hand back, §Between messages). It stays there: the sync worker adopts and pushes other sessions' PRs, so it runs
  under steward's lease and push rules, and brief.mjs `STANDING_LINE` and its tests name that page.
- **Inputs:** the launch brief's PR, then each `SYNC #<n> — head <sha7> · needs-sync <verdict>` message
  (`node tools/ci/brief.mjs sync <n>` prints it), one PR at a time.
- **Output lines:** `UNOWNED #<n> <head7>` per PR, `HANDBACK #<n> <why>` for a conflict in `js/`, a choice between
  sides or a red that is not `stale-red`, and `RETIRING <session id>` at `STOP AT`.
- **Launched by:** the orchestrator on the first sync need of a wave (skill `dispatcher`
  [orchestrator-brief.md](../../dispatcher/references/orchestrator-brief.md) §Roles, the Sync row).
