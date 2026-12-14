# Lane 5 and 6 — the cap and asking

Read when [SKILL.md](../SKILL.md) §Lane 5 (the cap) or §Lane 6 (asking) applies; the numbered steps stay there.

## 5. Cap

The brief's `STOP AT` (`start+<N>k`, a budget above your first turn's context) and the soft cost cap, both on your
brief's `STOP AT` line: finish the unit, push, refresh Plan and Hand-off, then by what `next:` is.

- A GREEN draft run with only review + ship left: finish (§Land: review if the diff needs it, `ship-pr`, `land`),
  never release.
- Code work left: release (`owner: released <host>:<id>`, comment `releases PR #<n>`), add `needs-owner`, end (skill
  `handoff`).
- Only a wait (CI, a train, Bryce, another PR): no release and no `needs-owner`; park (§Lane 3) or, at `land`,
  `owner: landing` (§Land 4).

Nothing archives you for cost; keeping the soft cap is yours.

## 6. Ask

Asking is `needs-decision` plus ONE comment with the options, your pick and the exact line to paste
(`decision: <option>`), posted when the question is first predictable, not after CI confirms it; then `send_message`
the orchestrator one line naming the PR (an inactive-session error: dispatcher
[`rotation.md`](../../dispatcher/references/rotation.md) §Orchestrator rotation step 1, Stale target) and keep working
on what does not depend on it. No question to the user at
the end of a turn, no `AskUserQuestion`.

- The orchestrator decides it first under Bryce's standing grant (D-067): its comment `Orchestrator pick (<option>)
  under Bryce's grant (2026-12-07 21:44Z): <why>` answers you; follow it.
- What stays Bryce's (`hold`, merges, `config-ok` on a PROTECTED path, secrets, a device act, a ratchet raise over
  budget) waits for his own label click or `decision:` comment, or the orchestrator's relay starting `Relayed decision
  (from Bryce, <time PT>): "<his answer verbatim>"` (the form `bash-guard.py` names), which picks among your options and
  grants no tap. Any other wording is no answer. Remove the label and carry on.
- A hook or classifier denial is final: never re-word and retry; record it as a choice in the PR; who does it instead:
  [denials.md](denials.md). A turn that ends after any denial arms ONE `send_later` (≤ 50 min) first, so the work it
  still owes wakes it.
