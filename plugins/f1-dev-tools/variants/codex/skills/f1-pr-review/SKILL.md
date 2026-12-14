---
name: f1-pr-review
description: "Use when reviewing Apex 26 pull requests for defects."
---

# F1 PR review

Use `.claude/agents/pr-reviewer.md` without Claude model/tool frontmatter on Codex. Default to read-only chat. Delegates return bounded findings to the parent, leaving source, GitHub and browser to them. Parent or steward owns [timed checks](../f1-automations/SKILL.md). Post only at Bryce’s request after immediately rechecking head.

1. Verify repo, base and full head SHA. Read linked acceptance criteria, all changed paths, full diff, unresolved threads and surrounding source at that revision. If checkout differs use exact-ref GitHub reads. Label LSP evidence by checkout.
2. Trace callers, saved data, lifecycle and failures under checkout JS rules (`apex-lsp` before grep). Identify checks via `node tools/ci/pick-tests.mjs --json` and specs via `node tools/ci/select-specs.mjs`. Explain assertion coverage and actual CI execution. Browser tests run only in CI.
3. Order findings by severity with path, line, failure scenario, user impact and detecting check. Follow the delegated brief’s format. Separate stale observations from current findings. If clean, state reviewed behavior, tests and evidence gaps.
4. For combined requests give findings and full SHA to [steward](../f1-pr-steward/SKILL.md). Keep advice separate from readiness and ownership.
