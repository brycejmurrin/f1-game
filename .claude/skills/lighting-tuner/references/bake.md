# Bake copied LIGHTING TUNER settings and push

**TWO INPUTS, TWO TOOLS. Read the first line of the paste.**

## Contents

- CRITICAL — `node .claude/skills/lighting-tuner/scripts/bake.mjs` is a FULL REPLACE
- Capture, review, ship
- Receipts

| paste starts with | what it is | tool |
|---|---|---|
| `window.LightEdits = {…}` | a DELTA — only the player's own overrides, what COPY VALUES emits | `node .claude/skills/lighting-tuner/scripts/merge-proposals.mjs` (merge) |
| `window.LightPresets = {…}` | a full SNAPSHOT of every profile | `node .claude/skills/lighting-tuner/scripts/bake.mjs` (full replace) |

COPY VALUES exports `window.LightEdits`, a DELTA that `node .claude/skills/lighting-tuner/scripts/bake.mjs` refuses by name. Either tool
writes shipped `js/lighting/presets.js` (no cache bump; localStorage outranks it until RESET).

Live knob work without a paste → the lighting-tuner index (`SKILL.md`).

Per-track agent proposals: see the merge path below. Never let a subagent write
`js/lighting/presets.js`.

## CRITICAL — `node .claude/skills/lighting-tuner/scripts/bake.mjs` is a FULL REPLACE

**Never hand `node .claude/skills/lighting-tuner/scripts/bake.mjs` a partial object.** It replaces the entire
`window.LightPresets = {…};` literal, so a one-profile paste silently wipes
every other key. Its only safe input is a complete snapshot. A snapshot with
fewer profiles than shipped is REFUSED (rc 1, also under `--check`) unless
`--force` says the prune is deliberate; a `window.LightEdits` paste is refused
outright, because that shape is an expected input and guessing wrong destroys the file.

Commands: Steps (snapshot, `node .claude/skills/lighting-tuner/scripts/bake.mjs`) and The merge path (`node .claude/skills/lighting-tuner/scripts/merge-proposals.mjs`) below.

## Capture, review, ship

Load this when you have a blob and are ready to write
`js/lighting/presets.js` (the table at the top picks the tool).

### The merge path (no bake.mjs) — proposals AND player pastes

`node .claude/skills/lighting-tuner/scripts/merge-proposals.mjs` takes two shapes and validates both the same way (ids /
ranges / slider-grid against live `TUNE_DEFS`), leaving every key it was not
given alone. It splices only the touched rows into the source text (the `//`
rationale comments and one-line rows stay), re-evaluates the result and refuses
to write unless it equals the merge. `--check` prints `diff: {added, removed}`,
the lines it would touch: a one-knob delta is one to three. It does **not** bump cache.

```sh
node .claude/skills/lighting-tuner/scripts/merge-proposals.mjs                      # the proposals dir
node .claude/skills/lighting-tuner/scripts/merge-proposals.mjs artifacts/tmp/edits.js   # one pasted export
```

- **Agent proposal** — `artifacts/lighting/proposals/<id>.json`, shape
  `{track, combos:{"dusk|dry":{…}}}` (schema in `../../../../docs/LIGHTING.md`).
  Parent merges; this is the only safe multi-agent path. Within a condition a
  proposal **REPLACES**: it is a considered whole profile, so dropping a knob is
  how it decides against one, and an empty map resets the condition.
- **Player paste** — `window.LightEdits = {…}` from COPY VALUES, keyed by the
  full `"track|tod|wx"` plus the `"*"` / `"*|tod"` layers a proposal cannot
  express. Within a condition a delta **MERGES**: two sliders moved is two knobs
  added, not the other eight deleted; a knob set back to what the layers below
  resolve to is unpinned. A delta never deletes a condition it does not unpin.

Save the paste to a file and pass the path — it is read with `vm`, so the `//`
comments the export writes between blocks are fine.

### One key, no paste

Wrap it as `window.LightEdits = {"<track>|<tod>|<wx>": {knob: value}};` and run
`node .claude/skills/lighting-tuner/scripts/merge-proposals.mjs`, or edit that row's text in `js/lighting/presets.js` by hand.
Never feed `node .claude/skills/lighting-tuner/scripts/bake.mjs` a one-key object.

### Input shape

Keys are `"trackId|timeOfDay|weather"`, `"*"`, `"*|timeOfDay"` or `"*|timeOfDay|weather"`; the
accepted values are `badProfileKey` in `tools/lighting/preset-validation.mjs`.
Values are partial `{knobId: number}` maps (only non-default knobs).

### Steps

1. **Capture the blob** (file arg or stdin; wrapper optional):
   ```sh
   mkdir -p artifacts/tmp
   cat > artifacts/tmp/presets.txt <<'BLOB'
   <paste the user's window.LightPresets = {…}; here>
   BLOB
   ```

2. **Bake** (writes presets only, never commits; no cache bump:
   [shell/cache](../../check-changes/references/bump.md); validates key syntax,
   registered knobs, finite values, range and slider grid):
   ```sh
   node .claude/skills/lighting-tuner/scripts/bake.mjs artifacts/tmp/presets.txt
   ```

3. **Review + syntax-check:**
   ```sh
   git --no-pager diff js/lighting/presets.js
   node --check js/lighting/presets.js
   ```
   Every key and knob must pass the script validator.

4. **Smoke:** the PR's ready tier runs it; a whole-group dispatch (`remote-group.mjs smoke`) is Bryce's opt-in.

5. **Commit** `js/lighting/presets.js` on the active feature branch (two calls, AGENTS.md rule 12),
   message `Bake lighting presets: <which tracks/conditions>`.

### Notes

- Helper takes a file arg OR stdin (`node .claude/skills/lighting-tuner/scripts/bake.mjs - < blob`).
- Parse failure writes nothing — usually a stray trailing comma.
- Regex failure (`Could not find the window.LightPresets assignment`): the
  file must contain a line-anchored `window.LightPresets = {` … `};` on its
  own line. Hand-fix, `node --check`, re-run `node .claude/skills/lighting-tuner/scripts/bake.mjs`.
- `node .claude/skills/lighting-tuner/scripts/bake.mjs` reads bare JSON or a JS literal only: a leading `//` comment line fails to parse, so strip comments from a `window.LightPresets` paste first (`merge-proposals` tolerates them).

## Receipts

Both scripts take `[file] --check` (alias `--dry-run`, writes nothing, rc 0; errors list `file: key.id …` with rc 1),
`--json` and `--presets=<copy>` (write a copy, as the unit tests do), and validate through
`tools/lighting/preset-validation.mjs`. Review every key a snapshot receipt lists as deleted. Tests:
`node --test tests/unit/validation-cli-lighting.test.mjs`.
