---
paths:
  - "js/**"
  - "css/**"
  - "index.html"
  - "sw.js"
---

# Game code — loads with js/, css/ and the shell (moved from AGENTS.md §Critical conventions, 2026-10-26)

- Cache busting is the deploy's job: every asset tag in the committed shell reads `?v=dev` and `pages.yml`
  rewrites them to content hashes while staging. There is no bump after a js/css edit.
- No ES modules — every file is a `"use strict"` IIFE assigning one global (sole exception: the vendored
  three.js island). New file: IIFE + `tools/manifest.cjs` entry (+ HARD_EDGES pair if eval-time destructured)
  + `node tools/gen/gen-shell.mjs`.
- NEW MODULE / GLOBAL checklist (`node tools/ci/pick-tests.mjs` prints it when the diff adds one): the eager shell is at its
  budget (`boot-load-budget.test.mjs`), so put the file in a LAZY list of `tools/manifest.cjs`, not the eager one; add VM
  stubs where `race-session-lazy`, `results-cam` and `ui-sheets-audit` load modules by hand; update `types/game-ctx.d.ts`,
  for a new `__apex` hook `docs/agent-index.json` (`npm run gen`), and mind the `agentHelp` size ratchet; a new `tools/perf/*.mjs` needs no
  `docs/agent-output/policies.json` row unless it is protocol-only or has real preserve text. Skipping one costs a CI cycle each (#4108, #4188).
- Circuit edits go in `js/circuits/<id>.js`; engine changes in `js/track/`.
- `tests/data/ratchets.json` ratchets game.js and the other big modules — pay for every added line. The commit hook
  absorbs up to 20 lines of growth by itself. For a documented raise the brief owns:
  `node tools/check/ratchets.mjs --update --fragment --reason=…` (skill `ratchet-triage`; over budget or outside OWNED:
  `needs-decision` before the push). For a count that fell: `--update --lower-only` on your topic branch (fragment);
  `sync-pr` when the tip moved. Never `--absolute` on a topic branch (it writes `ratchets.json`, deploy/detached only).
  Never run `--auto-raise[=N]` or plain `--update` without `--lower-only` or `--fragment`; growth past its `absorb`
  without a fragment means extract or shrink (skill `slim-bloat`). A tree-wide ceiling past its `absorb` needs the
  `ratchet-raise` label (Bryce or the orchestrator).
- localStorage keys are prefixed `apex26.`. Logging goes through `Log` (`js/core/log.js`), never bare `console.*`.
- Coordinates, `+k = LEFT`, and `def._sceneryShift`: the nested `js/track/CLAUDE.md` and `js/circuits/CLAUDE.md`
  own them and load with those directories.
- Physics (AGENTS.md §Physics): `PACE` is a scale — compare speeds through `vTop()`/`vStd()`/`aStd()`
  (`tools/check/vstd-lint.mjs`). A new `Tracks.curvature()` call goes in a legitimate column (AI-only,
  assist-gated, broadcast-only, surface — docs/PHYSICS.md). Read `c.aeroX` (or `aeroDfMult(c)`), never `c.xOn`.
  Immutable numbers live in `js/physics/consts.js`; tunables stay `let`s in game.js;
  `tests/specs/physics-characterization.spec.js` is the master gate near game.js.
