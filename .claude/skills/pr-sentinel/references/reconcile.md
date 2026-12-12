# PR sentinel — the HOW 4b reconcile

The sentinel's protocol is [SKILL.md](../SKILL.md) §HOW; this is its step 4b in full. Agent `sentinel-pass` runs the
same reconcile once, read-only, and returns the rows instead of acting on them.

1. **The only reconcile route is `node tools/ci/sentinel-reconcile.mjs --watch-file scratch/sentinel/watch.txt`**: one
   line per watched PR from one pull GET each plus ci-watch's verdict; never a hand `for … gh api pulls/<n>` loop (11
   of 19 sentinel Bash calls on 2026-12-10, #10549). A `merged`/`closed` line is HOW 3; a `ci=failed` or
   `ci=cancelled` line is HOW 2b.
2. **When:** the SKILL.md §HOW 4b cadence (once per 20 min, the time of the last one in
   `scratch/sentinel/last-reconcile`); the reason: reconciling on every wake took a sentinel to 188k of 300k tokens in
   67 min (2026-12-08).
3. **The board:** save every page of `list_sessions {mine:true, limit:100}` to `scratch/sentinel/sessions-<page>.txt`
   and `node tools/ci/pr-board.mjs --json --sessions <each page> > scratch/sentinel/board.json` (read-only), then read
   only `jq -r '.rows[] | select(.ownerless != null or .ownerlessDraft != null) | "#\(.number) \(.ownerless) \(.ownerlessDraft) \(.sha[0:8]) \(.ci)"' scratch/sentinel/board.json`,
   never the pages or the JSON whole. Steps 3-4 in one read: `node tools/ci/sentinel-reconcile.mjs --board
   scratch/sentinel/board.json --watch-file scratch/sentinel/watch.txt --drafts scratch/sentinel/drafts.txt` prints
   one act per row (SUBSCRIBE, UNWATCH, REPORT-DRAFT).
4. **Act per row:**
   - an `ownerlessDraft` word: the ownerless-draft §Report lines row once per head (the heads sent are kept in
     `scratch/sentinel/drafts.txt`), no subscribe.
   - `true`: subscribe. pr-board marks every `train/` PR and every ready `land` PR leased to cursor:/codex:/grok:
     `true` (#10886), and an owner line of `landing …`, `released …`, `none`, `bot:` or empty, or an owner session
     archived, failed or disconnected; a bare `cloud:session_…` is not proof of a live owner (retro #8584 D1).
   - a watched `false` row: unsubscribe and send `SENTINEL #<n> handed to <owner>`.
   - a null `ownerless` (a draft, a foreign host's draft or non-`land` PR, or an unverified (unlisted) owner): leave
     existing subscriptions and ownership as they are.
   - a subscribe that says another agent holds the PR: leave it and say so once.
5. Then HOW 4c (publish) if watch.txt changed.
