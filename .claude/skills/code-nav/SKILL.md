---
name: code-nav
description: "Use when finding where a JS symbol is defined, who calls it, a rename's reach, exports, load order, or new type errors (apex-lsp, not grep). Not for: dead code → slim-bloat; breakpoints → js-debugger; live canvas → mcp-probe; scripted hooks → agent-view."
---

# Code navigation with apex-lsp (instead of grep)

`apex-lsp` is the project MCP server (`.mcp.json`) over TypeScript 7's own
`tsc --lsp` (`tools/mcp/lsp-mcp.mjs`). It resolves the names the way the
checker does: script-global IIFEs across files, re-exports, destructures.
Measurements, sources and limits: [`docs/notes/LSP-MCP-2026-10-18.md`](../../../docs/notes/LSP-MCP-2026-10-18.md).

## Before the first lookup

Run from the checkout root with Node 22+ and the checkout's npm dependencies
installed (`npm ci` on a fresh checkout). A host without SessionStart setup
must do this explicitly; an import error such as missing `espree` is a setup
failure, not a missing symbol. Bootstrap/trust conditions:
[AGENT-SURFACE.md](../../../docs/AGENT-SURFACE.md#bootstrap-auto-setup).

Use the attached apex-lsp tools when listed by the session: two routers, `lsp {op}` (op `definition`,
`references`, `callers`, `outline`, `symbols`, `hover`, `edges`, `batch`) and `lsp_diagnostics {mode}` (mode `file`,
the default, or `change`). Configured `.mcp.json`
or an installed plugin does not establish attachment. Without those tools,
use `node tools/mcp/lsp-mcp.mjs` with the table's commands (call the `.mjs` directly: the `tools/mcp/lsp-mcp.sh`
wrapper is a `bash` script, which `readonly_bash.py` refuses for a read-only subagent); do not rebuild the
server or change global host configuration to perform a lookup.

In Claude Code the two tools are deferred (their schemas are not loaded until asked for): load both with one
ToolSearch before the first query: `select:mcp__apex-lsp__lsp,mcp__apex-lsp__lsp_diagnostics`.
For a first survey, one `lsp` op `batch` (several lookups, one workspace refresh) beats separate calls; its items
take `limit` ≤ 20 and refuse `files: true`, so run count and long caller queries standalone.

The MCP server reads the tree it was started in, with its own code as it stood at start. An answer whose footer
says `changed since this server started`, and any lookup from a worktree (the server runs at the main checkout
and does not see your edits), goes through the shell form `node tools/mcp/lsp-mcp.mjs …` run from your
checkout: a fresh process on the current tree. Do not try to restart the server.

Cursor: the apex-lsp tools are attached from `.cursor/mcp.json`; call them directly, do not search
`GetDynamicTools`.

## Which call

Before the first edit in `js/`: one `lsp` op `outline` or `lsp` op `definition` on the file or symbol you change.
A grep for a bare JS symbol is the miss.

For output levels and saved-result retrieval, follow the
[common output contract](../../../docs/agent-output/README.md). Native `limit`,
`offset`, `maxLines` and `format` determine the fetched page. Shell examples
take the common terminal entrypoint (`node tools/agent-run.mjs -- node tools/mcp/lsp-mcp.mjs …`) only for output
long enough to page: on a short answer it repeats the text and adds artifact paths, so call the `.mjs` plainly.

| You want | MCP call | Shell (same tools, one process per call) |
|---|---|---|
| where it is defined (and its code) | `lsp {op: "definition", symbol, body: true}` | `node tools/mcp/lsp-mcp.mjs def Liveries.forTeam --body` |
| uses, with enclosing functions (first page) | `lsp {op: "references", symbol, format: "concise", limit: 40}` | `… refs Tracks.curvature --concise --limit=40` |
| who would an edit touch (first caller page) | `lsp {op: "callers", symbol, limit: 40}` | `… callers AiDrive.cornerK --limit=40` |
| which files use it, counts only | `lsp {op: "references", symbol, files: true}` (or `lsp {op: "callers", …, files: true}`; definition, references and callers take `path` to scope) | `… refs G.player --files` |
| a module's exports without reading it | `lsp {op: "outline", symbol, limit: 40}` or `{file, limit: 40}` | `… outline GameHud --limit=40` / `… outline js/physics/consts.js --limit=40` |
| a name you only half know | `lsp {op: "symbols", query}` | `… sym clamp` |
| its type / JSDoc | `lsp {op: "hover", symbol}` | `… hover G.wrapS` |
| did my edit break anything in this file | `lsp_diagnostics {file}` | `… diag js/ui/hud.js` |
| what to re-check after a multi-file edit | `lsp_diagnostics {mode: "change"}` (plan only; `dryRun: false` runs the files it lists) | none |
| why a script reads a global too early (load order) | `lsp {op: "edges", file}` | `… edges js/ui/hud.js` (manifest-covered classic scripts only — not `index.html`) |
| several lookups at once (up to the tool's item cap) | `lsp {op: "batch", queries}` (each query has `id`, `op`, and optional `args`) | none |

Targets: `Name` (a global such as `GameHud`), `Head.member` (`Liveries.forTeam`),
`G.member` (the façade: ONLY the rows of `interface GameCtx` in `types/game-ctx.d.ts`),
a contract type (`TrackModel`, found in `types/*.d.ts`),
an IIFE-local function (most of `js/game.js`: `updateCar`, `dashKph`; not on GameCtx, so
`G.updateCar` misses): the bare name (`lsp {op: "definition", symbol: "updateCar"}`) or `file` + `line`,
or `file` + `line` [+ `column`] (ONE-based; shell `js/ui/hud.js:<line>:<col>`).

On a miss (`has no member`, `not found`): `lsp {op: "symbols", query: <member>}`, then retry with the
bare name or the `file` + `line` it lists. Do not guess a neighbour (it returns a confident answer about the wrong
symbol) or fall back to grep (it misses destructures and aliases).
No name yet ("where does the HUD get the gap"): grep the UI text, DOM id or CSS class first (text is grep's job), then
switch to apex-lsp on the function that writes it. A bare name with a top-level homonym hides the nested one: pass
`file` + `line`. A method of a factory-returned object (`HudReadouts.gaps.gapOr`, `gaps = gapClock()`) has no
`Head.member` path: `lsp {op: "symbols", query: "gapOr"}`, then `lsp` op `callers` on the `file` + `line` it lists.

grep stays right for: text, comments, log strings, CSS/HTML, regex shapes, files
outside `js/`. The `lsp-hint.py` hook names the apex-lsp call after a grep for a
bare JS symbol. Take it for the next lookup.

## Workflows

1. **Understand a module.** `lsp {op: "outline", symbol: "Ghost", limit: 40}` lists the exports (top level only: the
   functions inside `create(G)` are not listed),
   then `lsp {op: "definition", symbol: "Ghost.snapshot", body: true, maxLines: 60}` gives the body
   (capped by default; pass `maxLines` for a longer one, bounds in the tool schema).
   That's two calls and no full-file Read.
2. **Before changing a shared function.** `lsp {op: "callers", symbol, limit: 40}` lists the functions that
   use it. Read those, not every grep hit. For anything whose uses may span many files (`G.player`,
   `Tracks.sample`), `files: true` first. A signature change: appending an optional param touches no
   caller, inserting one touches every caller AND the test fakes that re-implement it by position (grep
   `tests/` for `<name>:` / `<name>(` definitions, and for calls through local aliases such as `T.sample(`, which a
   `Tracks.sample(` grep misses); `lsp_diagnostics` flags too many arguments, never too few, so check no caller
   already passes the extra argument.
3. **After an edit, before the test run.** `lsp_diagnostics {file}` gives only the
   errors the edit **introduced**: per-file `// @ts-check`, high-signal codes
   (unknown name, "did you mean" typo, too many arguments, assign to const,
   calling a non-function, redeclare, syntax), minus the same file at git HEAD.
   `all: true` lists the pre-existing ones as well. Rows `APX1`/`APX2` mean a `Module.member` that nothing defines
   (a TypeError the checker cannot see). Baseline rules: [references/output-and-limits.md](references/output-and-limits.md).
   A fast first check, not a substitute for the tests.
4. **Before a rename.** The checker's project is `js/` + `types/` (`jsconfig.json`), so `lsp` op `references`
   cannot see `tests/` or `tools/`, where unit tests call the symbol and assert game source lines as text
   (`AiDrive.cornerK`: lsp lists js/ only; `tests/unit/ai-drive.test.mjs` and `ai-stuck-vm.test.mjs` also use it).
   Take `lsp {op: "references", symbol, files: true}`, then `git grep -nw '<member>' -- ':!js'` (tests, tools, docs, the
   Codex skill copies; ignore the `lsp-hint.py` nudge there: lsp cannot see them), edit both sets,
   then `lsp_diagnostics {file}` on each edited `js/` file and `node --test` the tests the grep named.
   Three kinds of use break SILENTLY, so name them: a `(0 calls)` row in the callers header (`N uses (M calls)`)
   reads the member without calling it, often a guard (`!!TyreModel.treadFor`) that falls back instead of throwing;
   a test stub keyed by the name (`{ treadFor: … }`) keeps the old key and goes stale; an export-list pin test
   fails. Comments and docs are text-only: list them apart from the code that breaks.

## Reading the output and limits

Row tags (`[def]`/`[export]`/`[alias]`/`[use]`), refused ambiguous names, text-match fallbacks, paging, and the measured limits (load time, TS2554/TS2339, façade aliases) → [references/output-and-limits.md](references/output-and-limits.md).

## Verify the tool itself

After editing `tools/mcp/lsp-*.mjs`:

```sh
node --test tests/unit/lsp-mcp.test.mjs          # ~60 s: MCP client on the real tree, incl. lsp-eval's pinned QUESTIONS
node --test tests/unit/lsp-mcp-fixture.test.mjs  # ~17 s: hermetic fixture workspaces
```

`node tools/mcp/lsp-eval.mjs` alone re-scores apex-lsp against grep; the first test already asserts its answers.
