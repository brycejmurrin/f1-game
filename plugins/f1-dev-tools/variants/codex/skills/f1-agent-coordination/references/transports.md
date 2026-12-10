# Agent transport adapters

## Native team

Use host collaboration calls directly. This conversation's team is distinct from vendor session lists. For a setup probe, give one worker read-only instructions, ask it to message READY, send `SETUP-PING <nonce>` using a follow-up, and check for the exact `SETUP-PONG <nonce>`. Do not launch unrelated game work as a transport test.

## Cross-session coordination (GitHub)

Read the checkout’s `.claude/skills/dispatcher/SKILL.md` and `.claude/skills/steward/SKILL.md`. Use GitHub
issue comments for briefs and claims, the PR Plan and Hand-off for state, and steward’s label rules. Read with the
connected MCP or authenticated shell `gh`. Use the live steward vendor route for writes. Use guarded repository helpers for adoption and Plan or Hand-off edits where supported.

On Codex, discover `fetch_issue`, `get_pr_info`, `fetch_issue_comments`, `add_comment_to_issue`,
`add_issue_labels`, and `update_pull_request`, or use the equivalent schemas the host advertises. A recorded
comment, recipient acknowledgement and provider launch each require their own receipt. Re-read the live head, labels, owner and latest comments before adoption. Follow the current repository lease rules. A release, explicit user-directed transfer, and takeover of lapsed work are distinct cases. For lapsed work, follow `.claude/skills/steward/references/lease.md` §When to adopt and the cross-host procedure in `.claude/skills/dispatcher/references/other-hosts.md`: notify the prior owner on its host route, and after one unanswered cycle recheck the head, the latest ownership events and the adoption conditions. `node tools/ci/gh-body.mjs --adopt` refuses a live non-Codex lease. An expired timestamp alone does not authorize adoption. An explicit takeover instruction from Bryce for a named issue or PR supersedes the previous assignment immediately. Record the instruction, prior owner and current item state. The notice window is for autonomous recovery. If the supported transfer route refuses, report the refusal and preserve the item state. The grant concerns ownership; action-specific permissions and holds still apply.

## External provider launch

For Claude Code, use create/list/message session tools only if actually exposed and authenticated. Same-account service restrictions still apply. For Cursor, inspect the current checkout's `tools/ci/cursor-agents.mjs --help`: it supports reads, launch and follow-up, plus lifecycle controls restricted to agent IDs recorded by that tool's launch. A configured key does not prove authentication or authorize a launch. Check the current dispatcher and steward rules for launch authority and lane ownership. For independent Codex Cloud tasks, use a supported environment/task connection and verify its launch and status operations. Attachment management alone cannot launch or observe a Cloud task. Keep the task link, environment and source ref in the parent record.

If a provider is missing, prepare the supported adapter and tell the user the precise remaining connection requirement. Never print credentials or request secrets pasted into chat. Do not install a CLI just to suggest that subscription authentication has been supplied. OpenAI API agents and subscription Codex Cloud tasks have separate setup and billing; do not silently substitute one for the other.

Source: [Codex Cloud](https://learn.chatgpt.com/docs/cloud) and [cloud environments](https://learn.chatgpt.com/docs/environments/cloud-environments), checked 2026-10-19.
