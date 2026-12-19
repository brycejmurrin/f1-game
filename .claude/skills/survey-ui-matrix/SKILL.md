---
name: survey-ui-matrix
description: "Use when reviewing every screen or race HUD across devices/cameras, phone landscape, viewports, UI scale, touch vs mouse, or proving a CSS change broke nothing. Not for: one cramped screen → ui-menu-a11y; restructuring → css-play; game shots → playwright-probe."
---

# Surveying the whole UI across the whole matrix

A layout bug is never "on a screen": it is a **cell** of screen × viewport × scale × pointer.
One CLI owns the menu matrix: `tools/ui/layout-audit.mjs`. The race HUD has its own: `tools/shot/hud-survey.mjs` and
`tools/shot/hud-mock.mjs` (MCP `apex_capture {mode:"hud_survey"|"hud_frame"|"hud_mock"}`; the delisted
`apex_hud_survey` / `apex_hud_shot` / `apex_hud_mock` still run by name; References).
The phone-landscape contract (the ONE layout per screen, the windows to test, the ranked gaps) is
`docs/notes/UI-CONTRACT-2026-11-06.md`; how the scaling system got here is `docs/notes/UI-HISTORY-2026-11-06.md`.
Deployed Default vs Bryce screenshot baselines of past live builds are archived in
`brycejmurrin/f1-game-ui-archive` (https://brycejmurrin.github.io/f1-game-ui-archive/); check them before capturing from scratch.

## Gotchas

- **Parent-only runs.** No hook names these CLIs; a subagent may run `--help`/`--list`/`--report`/`--diff` (layout-audit;
  `--plan` exists only on `hud-survey`) and analyse finished artifacts. Any run that launches Chromium (layout-audit,
  fit-audit, hud-mock, hud-survey, menu-mock, explorer) throws from `launchChromium` under `APEX_SUBAGENT`
  (`tools/lib/harness.mjs`; AGENTS.md rule 10).
- **Saved and shipped settings.** The default iPhone 15 landscape viewport uses shipped settings. `ios-iphone-landscape-844`
  is the generic 844x390 iPhone cell (not his phone; every window: `tests/data/phone-windows.json`); his own are `bryce-standalone` (852x393,
  Home Screen app), `bryce-portrait` (393x852), `bryce-safari` and `bryce-safari-short` (`layout-audit --list` prints the exact names), which boot on his live export (`OWNER_PROFILES.live`
  in `tools/lib/bryce-phone.mjs`). The `ios-iphone-*` cells have his window sizes but boot fresh shipped settings, so they are not his cell. Name the `bryce-*` cells explicitly and run them first. `tests/data/settings-defaults-export.json`
  is his legacy 2026-10-05 export (`node tools/shot/hud-survey.mjs --settings`, `explorer.mjs --settings`); every other cell and
  menu-mock boot fresh shipped settings.
- **Sizes are catalog names, scale is a percent.** `--scale=125`, not `1.25` (range: `tools/ui/ui-scale-axis.mjs`);
  viewports are `VIEWPORTS` names in `tools/ui/menu-screens.mjs` only. A free-form size needs a new `VIEWPORTS`
  row. `--safe=L,T,R,B` overrides the notch insets.
- **A run MERGES into `artifacts/layout-audit/audit.json`** by screen|viewport(|theme, `--theme=dark,light`): copy it to `audit.before.json`
  BEFORE the edit, or the regression baseline is gone.
- **Zero findings is not green.** `ui-audit.spec.js` asserts nothing; thumbnails and an empty inspector are
  insufficient. A skipped or timed-out cell is unmeasured, never a pass.
- **One tap-floor rule:** `tools/ui/tap-floor.mjs` (`judgeTap`, `measureTapTarget`; test
  `tests/unit/ui-reset-tap-floor.test.mjs`) is what every tool judges by; a hand probe installs it, never
  re-derives it. Also hide `#game` before any capture and wait out the dialog transition ([probes.md](references/probes.md) §1).

## Workflow

1. **Plan the matrix** (no browser, parent-only): `node tools/ui/layout-audit.mjs --list`, and cross-check
   the screen roots in `index.html` against `SCREENS` ([setup.md](references/setup.md) §Enumerate).
2. **Baseline** (if proving a CSS change; needs an earlier run's `audit.json`, else take the baseline from step 3 on the PRE-edit tree: `git stash` or a worktree at the base sha): `cp artifacts/layout-audit/audit.json artifacts/layout-audit/audit.before.json`.
3. **Bryce's cell first**, pictures AND DOM, as ONE background task (AGENTS.md rule 4), after
   `mkdir -p artifacts/logs`:
   `node tools/ui/layout-audit.mjs --viewports=bryce-standalone --screens='*' --shots --dom > artifacts/logs/layout-audit-bryce.log 2>&1`.
   Start only at `/proc/loadavg` < 3 with no live Playwright run (AGENTS.md rules 5, 7). At >= 3, reap only your
   own Chrome, check once more, and if it is still high do not start (`--jobs=1` lowers your load, not the box's):
   report the cells unmeasured. HUD, same rule, one cell per camera (`--matrix quick`/`full` hold none of his cells):
   `node tools/shot/hud-survey.mjs --device bryce-standalone --cam chase --no-shots` (his live export; [hud-survey.md](references/hud-survey.md)).
4. **Widen to the scoped axes** (a background task with a log, like step 3). Cost it first: a geometry cell is
   ~4.3 s, a `--gallery` cell ~1.5 s (SwiftShader), and `--list` ignores the filters, so multiply by hand. Every
   screen (63) x `ios-*,desktop-*` (13) x 3 scales is 2457 cells, ~1 h at `--jobs=3`. Scope to the screens the change
   touches, e.g. 3 x 13 x 3 = 117 cells, ~3 min:
   `node tools/ui/layout-audit.mjs --screens=title,settings,garage --viewports='ios-*,desktop-*' --scale=80,100,150 --shots`.
   A misspelled flag exits 1 before any launch.
   Fast look first with `menu-mock.mjs`; title-path only is `--survey` (`npm run ui:survey`), all menus fast
   is `--gallery` ([cli.md](references/cli.md)).
5. **Interactive checkpoints** layout-audit cannot give (scroll both ways, final action, focus, rotation /
   roundtrip): `apex_ui_inspect`, `tools/ui/explorer.mjs`, or MCP after the batch job exits
   ([verification.md](references/verification.md) §Default-first).
6. **Stop** when every scoped cell has a row or a "clean" mark. The verdict is the defect table sorted by
   failure mode ([probes.md](references/probes.md) §4), not a pass count. Fixes go through `css-play` or `ui-menu-a11y`.
7. **Prove no regression**: re-run the same scope, then
   `node tools/ui/layout-audit.mjs --diff=artifacts/layout-audit/audit.before.json` (exit 1 on a new finding;
   [verification.md](references/verification.md) §Regression).
8. **Hand off**: package selected captures with
   `node tools/shot/publish-evidence.mjs --dir artifacts/layout-audit --label <slug>` (publishing:
   [verification.md](references/verification.md)); the PR body
   lists unmeasured cells as not run and records the `= diff` line. At most two read-only reviewers, over finished artifacts.

## References

- [references/cli.md](references/cli.md): read when choosing a tool or flag: layout-audit flags, the axes,
  free-form sizes, pseudo-locale, `menu-mock.mjs`, which tool does what.
- [references/setup.md](references/setup.md): read before the first MCP measurement (server port, the
  four-step ritual, instrument check) or when enumerating screens from source.
- [references/probes.md](references/probes.md): read when a hand-rolled measurement looks wrong, when
  reaching or resetting a screen, or when a CSS change "did nothing".
- [references/verification.md](references/verification.md): read when judging usability from captures,
  proving no regression, recording device-profile identity, or writing the evidence hand-off.
- [references/hud-mock.md](references/hud-mock.md): read when you need a fast look at the race HUD layout
  (MCP `apex_capture {mode:"hud_mock"}`).
- [references/hud-survey.md](references/hud-survey.md): read when the HUD must be measured across devices ×
  cameras × settings with the 3D frame behind it (MCP `apex_capture {mode:"hud_survey"|"hud_frame"}`).
- Other skills: cache-bust rules [../check-changes/references/bump.md](../check-changes/references/bump.md);
  Chrome MCP setup and park-before-Playwright [../mcp-probe/references/traps-chrome.md](../mcp-probe/references/traps-chrome.md);
  dead-space-beside-cramped design findings [../css-play/references/restructure.md](../css-play/references/restructure.md).
- Editing this skill's tools: `node --test tests/unit/layout-audit-root-and-safe.test.mjs tests/unit/ui-reset-tap-floor.test.mjs
  tests/unit/menu-capture.test.mjs tests/unit/hud-survey.test.mjs tests/unit/hud-mock-portrait.test.mjs`, then the local floor (AGENTS.md rule 3).
