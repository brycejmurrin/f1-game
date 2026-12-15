## Fast path for the RACE HUD: `tools/shot/hud-survey.mjs` / MCP `apex_capture {mode:"hud_survey"}`

The menus are `layout-audit` (SKILL.md); the in-race HUD (devices × cameras × MOVE &
SIZE presets × theme / CVD / contrast / text × HUD / UI / BUTTON size × MAP /
GAPS / MIRROR × HudElements toggles × night × track) is one CLI that boots a
race, measures every HUD box (overlap, missing-vs-expected, offscreen, unsafe,
tiny text, page errors) and writes `report.json`, `findings.md`, `index.html`
and contact sheets under `artifacts/hud-survey/<stamp>/`. Browser-free first:

```sh
node tools/shot/hud-survey.mjs --self-test               # pure logic, no browser
node tools/shot/hud-survey.mjs --list --matrix leads     # cells + cost, no browser
node tools/shot/hud-survey.mjs --list --device bryce-standalone --cam chase   # Bryce's cell + cost (~1.9 min), no browser
node tools/shot/hud-survey.mjs --device bryce-standalone --cam chase --no-shots   # FIRST browser run: his window on his live export; repeat per --cam
# one-cell knobs (--device/--cam) and --matrix are exclusive; quick/full hold no bryce-* cell (leads has bryce-852x283)
node tools/shot/hud-survey.mjs --matrix quick --only chase-default   # 1 boot
node tools/shot/hud-survey.mjs --matrix quick            # a few boots; --list prints cells + cost
node tools/shot/hud-survey.mjs --matrix quick --no-shots --gl llvmpipe   # MEASURE FIRST, then --only <cells with findings> for pixels
node tools/shot/hud-survey.mjs --matrix leads            # static-audit repros with numeric checks
node tools/shot/hud-survey.mjs --matrix quick --settings tests/data/settings-defaults-export.json   # labelled comparison only: his LEGACY 2026-10-05 export
# full (pairwise) and exhaustive: read the cost from --list; shard big ones: --shard i/n, then --merge <dirs>
```

Only `bryce-*` devices (`bryce-standalone`, `bryce-portrait`, `bryce-safari`, `bryce-safari-short`) seed his live
export (`OWNER_PROFILES.live`, `tools/lib/bryce-phone.mjs`); every other device boots shipped settings.

MCP: `apex_capture {mode:"hud_frame"}` (one cell's knobs → `structuredContent` {shot, findings,
measurements} + a `resource_link` to the PNG) and `apex_capture {mode:"hud_survey"}` (`matrix`,
`only`, `shard`, `noShots` → findings summary + links to findings.md /
index.html). The old names `apex_hud_shot` / `apex_hud_survey` left `tools/list` on 2026-12-12 but still run. Both take `scratch/apex-browser.lock` — `apex_status` first. A
`missing` finding is the point: an element the settings promise but the page
hides (the expected-visible rules live in `tools/lib/hud-survey-matrix.mjs`).
