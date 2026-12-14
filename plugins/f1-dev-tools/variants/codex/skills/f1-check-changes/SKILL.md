---
name: f1-check-changes
description: "Use when asked to select regression tests, verify a diff, check cache versions or triage local test failures in Apex 26 (brycejmurrin/f1-game)."
---

# Check changes

Use the checkout’s `.claude/skills/check-changes/SKILL.md` for project details when available. Follow AGENTS.md for local work. On Cloud MCP call `apex_status` first, confirm revision and inspect `apex_verify` via `apex_help`. Use one owned browser at a time and release it after use. See [host and recovery guidance](../f1-dev-tools/SKILL.md).

Identify the checkout, base and changed paths. Use docs/VERIFICATION.md for the applicable gate, including the prose-only exception. For another checkout's diff, pass explicit relative files to pick_tests and report any revision mismatch. Run verification on the edited tree.

1. Inspect operation pick_tests, select_specs or cache_check. Start with {"operation":"pick_tests","files":["js/physics/ai-drive.js"]} using the actual file list. Locally use node tools/ci/pick-tests.mjs.
2. Distinguish recommended groups from executed checks. For a failing unit use unit_test with the specific file. Preview fast with dryRun before submission and follow the owned job to its verdict. Avoid duplicating CI browser groups.
3. Report the first failure, base/head, tested scope and outstanding gates. A retry that passes still needs investigation.
