# Menu baseline goldens — when a type-metric change moves them

Read when a CSS edit changes font-size, tracking, weight or gap on a menu sheet.

`tests/specs/menu-baseline.spec.js` holds the blessed PNGs (`ls tests/specs/menu-baseline.spec.js-snapshots`),
compared at `maxDiffPixelRatio: 0.01`. A type-metric change relays text and blows that budget. Never run the spec
locally (AGENTS.md rule 5).

Who runs it: the READY PR's `selected` leg, whenever a changed path routes to it (check:
`node tools/ci/select-specs.mjs --files css/<file>.css --ready-pr --json`, `selected[]`), or the merge train when
the ready run defers its plan there (docs/VERIFICATION.md). That shard keeps the SwiftShader default the goldens
were captured on (ci.yml, "a shard carrying menu-baseline"). The nightly `baseline-trial` runs it too. So expect a
red on your own PR after a type-metric edit; a draft's fast tier does not prove it.

No CI job writes goldens. On a red, re-bless on the SAME PR before `land`, from that run:
`node tools/ci/rebless-baseline.mjs --run <run-id>` downloads every artifact of the run (no artifact name needed)
and lists each moved `-actual` with its `-diff`. REVIEW each pair (never accept one blind), then re-run with
`--apply` (or `--only a,b --apply`) to copy them over the goldens, and commit them. Skipping the re-bless has left
`menu-baseline` red on the deploy branch and blocked Pages.
