---
paths:
  - "js/**"
---

# js/ navigation — loads with any js/ file

The one home of "a symbol → apex-lsp" (AGENTS.md §Agent extensions and skill `code-nav` point here).

- A named symbol (`Name`, `Head.member`, `G.member`): ask MCP `apex-lsp`, not grep.
  `lsp {op: "definition"}` (`body: true` returns the source), `op: "references"` (rows name
  the enclosing function), `op: "callers"` before changing a shared function,
  `op: "outline"` for a module's exports. Shell: `node tools/mcp/lsp-mcp.mjs <cmd> <target>`.
- After editing a js/ file: `lsp_diagnostics {file}` lists only the errors the
  edit introduced (per-file `// @ts-check`, minus git HEAD). The tests still decide.
- "text match" in a header means the checker cannot type that symbol
  (`window.X`, a file ending in `module.exports`): the rows come from text.
- grep stays right for text, comments, log strings and CSS. Workflows and limits:
  skill `code-nav`.
- For broad impact, get global `files:true` references/callers before expanding
  concise rows or a `path` scope. A scoped answer cannot establish absence elsewhere.
- A definition-only result can miss factory instances, aliases, callbacks or inline
  HTML consumers: follow the returned binding or use a bounded text cross-check.
- For bug hunts, trace a supported input through validation/state and its actual
  consumer, and leave probe retry budget. Examples and evidence rules:
  [investigations](../../docs/research/AGENT-CODE-INVESTIGATIONS.md).
