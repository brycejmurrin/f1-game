---
name: f1-goals
description: "Use when deciding whether to start a Codex Goal, or defining, continuing, verifying or closing a user-requested Goal for Apex 26 in brycejmurrin/f1-game."
---

# F1 Goals

A Goal gives the current Codex thread a verifiable stopping condition. It suits work that can progress across turns and has an inspectable result. F1 policy, stricter than the host: start or replace a Goal only when the user explicitly requests that action. A request to discuss, draft, or test Goal guidance can be satisfied without changing Goal state. Use the live host's Goal controls and report what they expose. A user request that explicitly assigns Goals to named parent sessions authorizes each parent to set its own in the receiving thread, within the stated scope. Use [session setup](../f1-orchestrator/references/session-setup.md) to carry the authorization and resolve missing decisions.

## Choose the right mechanism

| Request | Route |
| --- | --- |
| Implement an admitted issue wave through verified draft PRs, or recover a named PR to a specific milestone with checks and recoverable work remaining | Use a parent-thread Goal if explicitly requested. Track each issue or PR in the task list and delegate bounded assignments under that Goal. |
| Fix a red deploy or diagnose a reproducible regression across several iterations | Use a Goal if requested and the failing revision, measurable outcome and verification surface are known. Define whether the finish is a verified fix, a landed PR or a live deployment. |
| Review one diff, run LIGHT once, perform one FULL intake, or answer a status question | Handle the request as an ordinary task. An explicit multi-stage review deliverable can use a Goal if it has a clear stopping test. |
| Check a PR later, watch a dependency with no useful work left, or monitor the queue indefinitely | Use the authorized [timed automation](../f1-automations/SKILL.md) for delivery. If an existing Goal is waiting, follow its blocker or handoff rules. An active Goal does not supply a timer or a PR subscription. |
| Assign another host or take over a dead or rate-limited session's work | Follow [agent coordination](../f1-agent-coordination/SKILL.md) and the item’s ownership rules. Recover the durable task state. A Goal belongs to its originating thread, so the successor sets its own only on explicit request. |

## Write the objective

Name the exact scope and starting evidence, followed by the requested finish and how to verify it. Include relevant constraints, protected decisions, and what to do if evidence is unavailable. Keep the next worker assignments in the parent task list. A subagent works on its assignment and reports evidence to the parent. It does not create a second Goal for routine delegated work.

- **Implementation wave.** “For the admitted issues #123 and #124, publish one verified draft PR per issue. Finish when each remote head matches its passing scoped checks and each PR has a current Plan and Hand-off.”
- **PR stewardship.** “Steward PR #123 to a passing `ship-pr` receipt. Finish when `node tools/ci/ship-pr.mjs --pr 123` exits 0 on the current full head and the Hand-off `next:` names the ready flip and `land`.” Codex makes that flip and adds `land` only once this thread has ended (D-065), so a Goal in this thread cannot finish at ready or `land`. A merge finish needs `merged_at` read back from GitHub by a later check. Deployment requires separate live evidence.
- **Deploy recovery.** “Recover deploy from failing SHA `<sha>` for the identified regression. Finish when the fix passes the named regression checks and the live Pages revision contains the landed fix.” Use the repository's approved deploy and landing routes.

## Continue, verify and stop

1. Reuse an applicable existing Goal. Before an explicitly requested replacement, check which objective is currently active when the host exposes it. If host Goal controls are unavailable, keep the authorized objective and acceptance criteria in the parent task list.
2. On continuation, re-read the current PR heads, ownership, holds, CI and any external action that may have succeeded before retrying it. Do independent work while a dependency waits. Keep the Goal active on a first blocker and follow the live host's blocked-state rule. A recoverable failure calls for recovery.
3. Complete the Goal only after verifying its stated finish against current evidence. A child return, local pass, green draft, landing request, merge, and deployment are different milestones. Record the receipt in the parent task list or PR as appropriate, then use the host’s completion control. If no authorized work remains, record the concrete blocker in the parent task list and the PR Hand-off, and use the host's blocked control only if it exposes one.
4. User pause, resume or clear requests use the controls available on that host. A Goal continues only when the host permits and can stop at its budget or an interruption. It does not grant access, extend a lease, move work to a different thread, or create, resume, or cancel a schedule. Retire any separately authorized watcher at its own recorded stop condition.

[Using Goals in Codex](https://learn.chatgpt.com/cookbook/examples/codex/using_goals_in_codex) · [Long-running work](https://learn.chatgpt.com/docs/long-running-work) · [Follow a goal](https://learn.chatgpt.com/use-cases/follow-goals)
