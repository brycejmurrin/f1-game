# Codex child contract

The one home of this contract (#12904, from #12741 and #12798). AGENTS.md's Codex line cites it. Every Codex parent
pastes it into the brief it gives a native child, and other Codex guidance links here. The archive showed three
repeated failures: parents waited on children that had already finished or were blocked, children edited
overlapping files, and blocked children hung instead of reporting.

1. **An editing child gets an explicit file list.** The brief names every path the child may edit. Two children
   never share a path. A path outside the list is a `BLOCKED` return, not an edit. The brief also carries every
   `.claude/rules/` file whose `paths:` match the list, since a Codex child does not load them by itself.
2. **An editing child gets its own registered worktree** (`git worktree add`, listed by `git worktree list`), never
   the parent's checkout or a sibling's. It records the full 40-character SHA it started from as its first line
   back (`READY <worktree> <full-sha>`).
3. **A blocked child returns one line, `BLOCKED <reason>`, and stops.** A blocked child never waits, retries in a
   loop or guesses. The parent decides, then re-dispatches or takes the work.
4. **The parent waits only while a child is running.** It never sleeps or polls for a finished or blocked child:
   the [Codex `wait` rule](host-watch.md#codex-wait-rule) (rules 1 and 2).
5. **Read-only work goes to the generated `.codex/agents` roles** (`gen-codex-agents.mjs`; one `.toml` per role).
   Pick a role by its card name, and keep editing for a worktree child under rules 1 and 2.

The hand-back is the worker card's report shape (`.claude/agents/worker.md`): `DONE | PARTIAL | BLOCKED`, branch and
sha, changed files, verified lines, not run, next.
