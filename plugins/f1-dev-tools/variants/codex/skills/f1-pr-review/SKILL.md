---
name: f1-pr-review
description: "Use when asked to review an Apex 26 pull request or proposed diff for defects, acceptance gaps, regressions and missing coverage. This is the advisory reviewer workflow. Use f1-pr-steward for ownership, CI follow-through or landing."
---

# F1 PR review

The checkout's `.claude/agents/pr-reviewer.md` is the reviewer brief; on Codex it is a portable brief, and its
Claude model and tool frontmatter do not apply. Return findings to the parent or steward. They own any timed checks
under [F1 automations](../f1-automations/SKILL.md).

A review is read-only by default and reported in chat. A delegated reviewer returns findings to its parent and leaves
source, GitHub state and the browser with that parent. Post a review on the PR only when Bryce asks.

1. Verify the repository, base and full head SHA. Read the linked issue's acceptance criteria, the full changed-file
   list and diff, and unresolved review threads. Read the source around each change at that revision; use exact-ref
   GitHub reads if the checkout differs, and label LSP evidence with the checkout it describes.
2. Trace changed behavior through callers, saved data, lifecycle and failure paths, using the checkout's JS
   navigation rules (`apex-lsp` before grep). Find the routed checks with `node tools/ci/pick-tests.mjs --json` and the
   browser specs with `node tools/ci/select-specs.mjs`. Say what those assertions prove and what CI actually ran. No
   local browser tests: those belong to CI.
3. Return findings in severity order, each with a path and line, a concrete failure scenario, user impact and a check
   that would catch it. Use the brief's bounded finding format when delegated. If clean, say so and name the
   behavior, tests and evidence gaps you reviewed. Separate exact-head findings from stale-checkout observations.
4. For a combined request, hand the findings and the full SHA to [F1 PR steward](../f1-pr-steward/SKILL.md). Keep
   advisory findings apart from readiness and ownership decisions. Recheck the head immediately before posting a
   commit-specific review.
