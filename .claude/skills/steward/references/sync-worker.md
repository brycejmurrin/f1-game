# The standing sync worker

Moved: the sync protocol's one home (CI syncs first: `tools/ci/auto-sync.mjs`) is skill `fleet` [`references/sync.md`](../../fleet/references/sync.md) (§Per PR, §Hand back, §Between messages; Retro I3, #13548).
A stale-red hand-back names the failing test: `node tools/ci/job-log.mjs --run <run id>` prints each failed job's tests and log tail.
