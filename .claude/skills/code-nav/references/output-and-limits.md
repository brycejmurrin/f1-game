# Reading apex-lsp output, and its limits

## Reading the output

- Rows read `file:line:col  [tag] (Module › fn)  source`. The tags:
  - `[def]`: the declaration, always listed first for a definition;
  - `[export]`: the IIFE's `return { … }` entry;
  - `[alias]`: `const { x } = Head` or `const x = Head.x`;
  - `[use]`: a read or call.
- "N definitions (+M export/alias rows)": N real declarations. Several
  same-named top-level functions (`wrapS`) are all listed, never one guessed.
  For references, a name with more unrelated declarations than `AMBIGUOUS`
  (`tools/mcp/lsp-mcp.mjs`; e.g. `create`) is refused, because following one would be a guess. Pass `Head.member`
  or `file`+`line` instead. A case slip gets "did you mean TLX (…)?".
- `lsp {op: "callers"}` follows `const lerp = M4.lerp` to the local calls, marked
  `(via lerp)`. Counted the plain way, `M4.lerp` shows only its alias lines; the
  callers view counts the real calls behind them.
- "N of them through a destructure or alias": text counts include those rows,
  which grep would miss.
- "text match: …" in the header: the checker cannot type the symbol, so the
  rows come from text, following destructures. That happens for `window.X`
  globals (`PhysicsConsts`, `CssZoom`), for files ending in
  `module.exports = X` (e.g. `ghost.js`), which the checker scopes to their own
  file, and for repeated top-level `var X` IIFEs; the header says which.
- An error such as "has no member" or "not found" is the answer; the next step is
  SKILL.md §Which call (on a miss).
- Long output pages: the footer names the next `offset`, and `format: "concise"`
  on `lsp {op: "references"}` drops the source text. Start with counts (`files: true`)
  when file scope is enough; otherwise use a bounded page. Follow the footer's
  `offset` when impact analysis needs every caller/use; a first page is not exhaustive.
- Read progressively: outline → relevant definition with `body: true` → affected
  callers. Request detailed references or a larger `maxLines` when source context
  is needed; do not infer a complete body from a capped excerpt. Keep tool errors
  and diagnostics visible rather than summarizing them into a success.

## Limits (measured 2026-10-18, `docs/notes/LSP-MCP-2026-10-18.md`)

- The first call pays the project load; later calls are fast (timings and memory
  in the note). `tsc` starts on the first call and exits after an idle timeout
  (`APEX_LSP_IDLE_MS`).
- JS parameters are optional to the checker: TS2554 catches too many
  arguments, never too few. TS2339 (property missing) is filtered out as noise.
- A façade passed under another name (`create(ctx)`) is not followed. In this
  tree `ctx` is a different object.
- Hover types JS parameters as `any` unless JSDoc says otherwise.
- Factory instances, conditional receivers, callbacks and inline HTML can
  escape a static query. Follow the returned binding before claiming no
  consumers; use the bounded cross-check procedure in
  [code investigations](../../../../docs/research/AGENT-CODE-INVESTIGATIONS.md).

## Diagnostics baseline (`lsp_diagnostics`)

- Other edited `js/` files are put back to their HEAD text for the baseline (the header names them), so a
  dependency's edit still shows as new in the file you check.
- If configuration, a declaration file, or an added/deleted/moved source differs from HEAD, subtraction is skipped
  and the output says so.
- `APX1`/`APX2`: a call or read of a `Module.member` (or factory-instance member) that no declaration defines
  (`tools/mcp/member-check.mjs`): a TypeError or an always-undefined read the checker cannot see.
- Configuration edits (including locally resolved extends chains) reload the persistent project before answering.
- `lsp {op: "definition", body: true}` shows 40 lines (`BODY_LINES`, `lsp-mcp.mjs:169`); pass `maxLines` for more.
