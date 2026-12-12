# Menu baseline goldens — when a type-metric change moves them

Read when a CSS edit changes font-size, tracking, weight or gap on a menu sheet.

`tests/specs/menu-baseline.spec.js` holds the blessed PNGs (`ls tests/specs/menu-baseline.spec.js-snapshots`),
compared at `maxDiffPixelRatio: 0.01`. A type-metric change relays text and blows that budget. CI group `baseline`
proves it; which sheets select it is code: `node tools/ci/pick-tests.mjs`. Never run the spec locally (AGENTS.md
rule 5). No PR run executes it: the nightly `baseline-trial` job does, on the platform the goldens were captured on
(SwiftShader; the spec header says why), so name it not-run in the PR. A whole-group dispatch
(`remote-group.mjs baseline --gl swiftshader`) is Bryce's opt-in.

No CI job writes goldens. On a red, download the shard's `playwright-artifacts-baseline-*` artifact
(`gh run download`), REVIEW each `-actual`/`-diff` PNG (never accept one blind), copy only the moved `-actual` over
its golden, commit it with the CSS, and ask for the group again (`needs-decision`). Skipping the re-bless has left
`menu-baseline` red on the deploy branch and blocked Pages.
- Re-bless: `node tools/ci/rebless-baseline.mjs --run <run-id>` lists each moved -actual with its -diff to REVIEW; re-run with `--apply` (or `--only a,b --apply`) to copy them over the goldens.
