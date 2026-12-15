---
name: f1-code-nav
description: "Use when finding Apex 26 JS definitions or callers."
---

# Navigate JavaScript

Read `.claude/skills/code-nav/SKILL.md` in the checkout. For hosted work check `apex_status`, the revision and the attached LSP schemas. Prefer the matching checkout for unpublished edits.

1. Resolve a symbol with `lsp_definition` using a qualified name such as `AiDrive.cornerK`. Locally use `node tools/mcp/lsp-mcp.mjs def AiDrive.cornerK`. If ambiguous, scope by path or supply a file and one-based position.
2. Use `lsp_callers` for calls and `lsp_references` for all uses. Start with a bounded page and report truncation. For local callers use `node tools/mcp/lsp-mcp.mjs callers AiDrive.cornerK --limit=10`.
3. After an edit, pass a file to `lsp_diagnostics`. Group definition and call sites by revision. When hosted and local revisions differ, resolve the locations again on the edited checkout. Distinguish an incomplete index or unavailable tool from zero matches. For live values use [Agent view](../f1-agent-view/SKILL.md).
