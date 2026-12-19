# The deploy branch: union verification and the live check

Deploy branch: `claude/f1-game-project-26h3ng` (`pages.yml` →
https://brycejmurrin.github.io/f1-game/). Work reaches it only through a PR that
GitHub merges (skill `steward` §Land); a direct push is refused (GH006).
Never force-push. Never rebase published history.

```sh
node tools/ci/deploy.mjs --plan       # fetch, show their commits / ours / conflicts / touched circuits — runs nothing
node tools/ci/deploy.mjs --gate-only  # the deploy gate on the merged union (its steps: --help); pushes nothing
```

The local floor is AGENTS.md rule 3, not `--gate-only`: the PR's tiers
and the `gate` check run the union. Plain `deploy.mjs` ends in a refused
deploy-branch push, and `deploy.mjs --pr` opens a READY PR without the template
body (no draft, no Hand-off block, no `ready-gate`): use skill `steward` §Open.

What changed underneath it, and why the old steps are gone:

1. **No union re-bump.** `pages.yml` stamps the shell generation while staging
   (`2000 + git rev-list --count HEAD`, `bump-cache --apply --at N --root _site`),
   so the committed `version.json` / `<meta name="apex-build">` are a consistent
   placeholder and the repo's tags read `?v=dev` (nothing to bump). Two sessions cannot
   land the same build; `index.html`/`version.json` were the only files that
   ever conflicted and `deploy.mjs` resolves them to either side + a hash-only
   `--apply`. Pinned by `tests/unit/deploy-stamp.test.mjs`.
2. **Sweeps only when the union can move geometry.** `ci.yml` runs
   `test:sweeps` (and the split-out `sweeps-parts`) on the same diff, so a
   local run duplicated 10 minutes for most changes — but `deploy.mjs` does
   run `test:sweeps` itself when the merged union touches geometry (its own
   `--plan` prints which of the two it chose, and one float-equality failure
   that only the sweeps catch is why). `verify-track` runs for touched
   circuits either way (2 s each).
3. **No in-repo live check.** `pages.yml`'s `verify-live` job polls the Pages
   CDN for the stamped build and fails the run if it never appears; read the
   run in the Actions tab. From a session, the host's fetch tool can read
   `version.json`, and `curl` reaches github.io too (see below) — never the
   in-repo wrapper.
4. **A PR is the path that lands work** — the deploy branch is protected: its
   ruleset "Deploy-reset" requires one check, `gate` (it binds admins), and forbids direct pushes
   (skill `steward` `references/vendors.md` §`LAND_TOKEN`). GitHub creates the merge commit, so the PR
   is a real record — a local fast-forward auto-closes the PR instead (#67).
   No session arms auto-merge: `land.yml` arms it once the `land` label is on a
   ready PR and the `gate` check passes. Merge commits only, never squash or
   rebase-merge (AGENTS.md §Coordination).

`deploy.mjs` refuses a dirty tree, loadavg ≥ 3, a live Playwright run, and any
conflict outside the generated files it can re-derive (`index.html`, `version.json`, ratchets, …). Everything below is the manual
equivalent of its union check, kept for when the tool itself is what broke.

## Protocol (commands and sharp edges)

```sh
git fetch origin claude/f1-game-project-26h3ng
git log --oneline HEAD..origin/claude/f1-game-project-26h3ng   # their new work
git merge-base --is-ancestor origin/claude/f1-game-project-26h3ng HEAD \
  && echo "already contains deploy — push will fast-forward"
```

### Union verification

- `npm run test:tooling-fast` — always.
- `npm run test:sweeps` — when EITHER side touched what the fleet build reads
  (`tools/ci/geometry-paths.mjs`, derived from `TRACK_VM`). Per-circuit clip/float/coplanar baselines are exact in BOTH
  directions; geometry green on each lineage alone can be red on their union.
- A grown count needs `node tools/track/coplanar-audit.cjs <id>` and a dated note in
  the test file before the baseline moves.
- A shrunk count means the baseline must come DOWN (the anti-staleness
  assertion fails a cap above the measured count).

### Live check

Live `version.json`: subagent **deploy-research**, or
`https://brycejmurrin.github.io/f1-game/version.json` via MCP fetch / WebFetch —
or `curl`, which reaches github.io from this container. For "is MY commit
live?" curl is the only option that works, because the answer is a `<meta
name="apex-sha">` in the shell and the fetch tool drops every meta tag:
`curl -sS <site>/index.html | grep -oE '<meta name="apex-sha"[^>]*>'`. Publish timings: AGENTS.md §Git branch & deploy and `docs/TESTING.md` §Release train (their one home). A NEWER push to the
deploy branch CANCELS the pending run (concurrency group) —
`gh run list --workflow pages.yml` when a build seems missing. Once `verify-live` passes after a deploy, `pages.yml`'s non-blocking
`notify-ui-archive` job sends a `f1-game-pages-deployed` `repository_dispatch`
(`sha`, `previous_sha`, `build`, `run_id`) to `brycejmurrin/f1-game-ui-archive` using the
`UI_ARCHIVE_DISPATCH_TOKEN` secret; it skips cleanly when that secret is unset
and never fails the deploy. A user reporting
a just-fixed bug is usually on the previous build: check live version FIRST.

### Sharp edges

- A PR into the deploy branch does NOT deploy until merged; a push there
  starts `pages.yml` (the train gates the tip; its `ci / …` rows are the verdict).
- After the deploy lands, clients may need one reload for the service worker to
  drop the old shell (`pwa-cache-service-worker`).
