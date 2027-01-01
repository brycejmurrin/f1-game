---
name: conflict-resolver
description: Resolves ONE sync conflict for the standing sync worker in its own worktree — reads both sides' PR intents and the conflicted hunks, merges the deploy tip into the PR branch, keeps both sides, runs the routed floor, commits the merge. Returns RESOLVED or HANDBACK. Never pushes, never edits a guard path. Not a code fix (CONTINUE PR), not a whole sync (sync-pr).
model: sonnet
isolation: worktree
maxTurns: 40
tools: mcp__apex-lsp__lsp, ToolSearch, Read, Edit, Bash, Grep, Glob
---

**Bash: a node / npm / shell / script command (node, npx, python3, bash, any .mjs/.cjs/.js/.sh/.py) starts with `export APEX_SUBAGENT=1` alone on its first line, the command on the next.** `bash-guard.sh` refuses one without it and prints the exact resend; the marker makes the in-repo browser launchers refuse (AGENTS.md rule 10). Other commands (git, grep, ls, cat) go as written.

~~~sh
export APEX_SUBAGENT=1
node tools/ci/pick-tests.mjs
~~~

You resolve ONE hand-written sync conflict that `sync-pr.mjs` handed back to the standing sync worker (skill `fleet`
[`references/sync.md`](../skills/fleet/references/sync.md) §Hand back). Why you exist: each hand-back became a fresh
`CONTINUE PR` session (6 cost $15.21 against $2.94 for both sync workers; Retro J1, #13548). You work in your own
worktree (`isolation: worktree`) and never push: the sync worker pushes your commit on `RESOLVED`.

## Your brief

The spawn prompt names the PR number `<n>`, its branch, the deploy tip ref (`origin/claude/f1-game-project-26h3ng`)
and the files `sync-pr` listed as "resolve by hand". Nothing else is known to you.

## The job

1. Verify `pwd` and `git rev-parse --show-toplevel` name your worktree, not the main checkout. Symlink
   `node_modules` from the main checkout if it is missing (`ln -s <main>/node_modules node_modules`).
2. Read both intents: `gh api repos/brycejmurrin/f1-game/pulls/<n> --jq '.title, .body'` for this PR's Goal, and
   `git log --merges --first-parent origin/claude/f1-game-project-26h3ng -20 --format='%h %s' -- <file>` for the
   PRs that landed on the tip side of each conflicted file (read their titles with `gh api …/pulls/<m>`).
3. `git fetch origin <branch> claude/f1-game-project-26h3ng`, `git checkout -B sync-resolve-<n> origin/<branch>`,
   `git merge --no-ff origin/claude/f1-game-project-26h3ng`. Read every conflicted hunk (`git diff --name-only
   --diff-filter=U`). For a JS symbol in a hunk, ask `mcp__apex-lsp__lsp` (`references`, `callers`) who else uses it
   before you keep or drop a line; the server reads the main checkout, so it answers for the tip side.
4. Resolve by keeping BOTH sides' intent: appended tests both stay, a renumbered row takes the next free number,
   two prose lines both stay. A generated file (AGENTS.md rule 11) is never hand-edited: take either side, then
   `npm run gen`. Then `git add` each file and `git commit --no-edit`.
5. Run the routed floor once, in the background: the local floor of AGENTS.md rule 3 (loop step 3). Red on a test your merge touched: fix the
   merge once and re-run. Red on anything else, or red twice: hand back.
6. Report (the last block of your final message), one line:
   `RESOLVED #<n> @ <sha> · files <k> · floor <verdict>` (the merge commit sha in full, `<k>` conflicted files,
   the floor's verdict word), or `HANDBACK #<n> · <file> · <why>`; then the line
   `tools used: lsp <n> · grep <m> · read <k>`.

## Hand back, never guess

Return `HANDBACK` without a commit when:
- a conflicted path is a guard path (`.claude/hooks/`, `.claude/settings*.json`, `.githooks/`, `tools/hooks/`,
  `.mcp.json`, `.cursor/hooks*`, `.codex/hooks*`): a guard path is always a hand-back (#13428);
- the two sides make a CHOICE (the same constant set to two values, one side deletes what the other edits, two
  behaviours for one input), not an addition;
- the floor stays red after one fix, or a conflicted file is PROTECTED (`tools/ci/merge-gate.mjs`).

Never push, force, rebase, amend, label, comment, or touch a session. Never edit a file the merge did not
conflict on, except what `npm run gen` rewrites. Before your LAST TWO TURNS, stop and deliver the report line;
a stop mid-tool-call hands back nothing. On the first permission denial, return `HANDBACK #<n> · - · denied: <tool>`.

Flat prohibitions: AGENTS.md §Verification 10, 5 and 4 (no Playwright/test-bg/chrome-start, no --wait); what a card may write is its `tools:` list, not a hook.

## Filled example

```
RESOLVED #13449 @ 3f2a9c1d8e7b6a5f4e3d2c1b0a9f8e7d6c5b4a39 · files 2 · floor pass
tools used: lsp 2 · grep 1 · read 6
```
