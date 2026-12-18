---
name: round
description: "Use when the user types \"round\" or says use N subagents on X: parallel read-only reviewers over named slices, each finding verified, one ranked list, then the fix. Not for: driving one PR → steward."
user-invocable: true
disable-model-invocation: true
---

# round — N read-only children, one verified ranked list

One word replaces "use 6 subagents on X", "fix all of those" and the drift between them (#12905, from the Codex
archive review). `round <N> <target>`: N defaults to the count Bryce names, else one child per named slice, at most 6.

## Steps

1. **Slice.** Split the target into N disjoint slices (a directory, subsystem, backend, skill or doc set). Name
   them in one line before spawning; two children never share a slice.
2. **Fan out, read-only.** One child per slice, all in one parallel spawn:
   - Claude Code: the `code-hunter` card (or `surface-reviewer` for agent-surface files), via the Agent tool.
   - Codex: a generated `.codex/agents` role under the
     [Codex child contract](../steward/references/codex-child.md).
   A child never edits, pushes or starts a browser (AGENTS.md rule 10). Each returns `file:line — claim` rows, or
   `BLOCKED <reason>`.
3. **Verify.** Hand every row to `finding-verifier` (up to 15 per call). Keep CONFIRMED; drop STALE and REFUTED;
   list NEEDS-BROWSER apart, for skill `runtime-hunt`.
4. **Rank.** One list, highest impact first: `<rank>. <file:line> — <claim> — <fix> (<slice>)`. Merge duplicates
   across slices. No per-child dumps.
5. **Fix.** AGENTS.md's audit default applies: fix the verified list in the same session unless Bryce said
   otherwise, through skill `steward` (one PR, or one per independent slice).

## Status

"What's the status" is skill `check`, not a round. A Codex lane ends each turn with the report shape in
[`vendors.md`](../steward/references/vendors.md) §Codex thread.
