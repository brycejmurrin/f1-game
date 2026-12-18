# After `sync-pr.mjs`: you are NOT on your own branch

`sync-pr.mjs <branch>` verifies on a temp branch and **checks it out**. Without
`--push` it pushes nothing and returns with `HEAD` on `sync-pr-<branch>`. Its
last line says so; the trap is that everything looks finished. An existing
temp branch is preserved and a fresh sync refuses. Do not rerun `--push` on an
existing result: use the printed manual push command after reviewing it, or
inspect/rename the branch before a fresh sync. `--plan` reads cached refs only;
`conflicts:null`/`conflictsChecked:false` means conflicts were not checked.
Verify is `--verify=fast` by default (tooling-fast `--jobs=3` + the node suites
`node-plan.mjs` needs for the branch's own diff; `full` = every suite, `none` =
clean merge only), each stage timed; a stopped stage prints
`sync-pr.mjs <branch> --resume --from=<stage>`, which re-verifies the kept temp
branch without a new merge. `--push` publishes at once (no queue hold since 2026-10-16).
A car of an open `train/` PR is refused before any fetch (exit 7, `ABOARD #<n> train #<t>: wait for it to merge or
close`; one open-pulls read, #13464): a push mid-train drops the car and stales the train. `--override-train` is the
orchestrator's alone.

```sh
node tools/ci/sync-pr.mjs <branch>              # verifies, leaves HEAD on sync-pr-<branch>
git rev-parse --abbrev-ref HEAD                 # CHECK THIS before anything else
git checkout <branch> && git merge --ff-only sync-pr-<branch>
git branch -D sync-pr-<branch>                  # then push / deploy as normal
```

Why it matters: running `deploy.mjs` from the temp branch pushes the RIGHT tree
to the deploy branch and leaves your own branch behind without the sync merge —
so what shipped and what your branch says shipped disagree. `--push` avoids the
dance entirely when you already intend to publish.

## Hand-written conflicts (prose, a help sheet, a ratchet's FORM)

Re-run with `--leave-conflict`: on real conflicts `sync-pr` checks out
`<branch>` itself with the merge IN PROGRESS (MERGE_HEAD kept, the temp
branch deleted) and prints the unmerged files (a `(moved to <path>)` tag in
the STOPPED line = re-apply their edit there) and the exact commit, floor and
push commands; never hand-run `git merge`. Keep BOTH sides' intent in each
hand-written file, cure generated leftovers at the source + `npm run gen`
(AGENTS.md rule 11), then run the printed lines (plain push, never force).
Without the flag it aborts back to where you started and keeps
`sync-pr-<branch>` as an unmerged copy of the PR head.
