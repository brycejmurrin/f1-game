## Fastest look at the RACE HUD layout: `tools/shot/hud-mock.mjs` / MCP `apex_capture {mode:"hud_mock"}`

(`apex_hud_mock` left `tools/list` on 2026-12-12 but still runs by name: `docs/AGENT-SURFACE.md`.)

The HUD on BLACK with every widget mocked (radio card, flag, limits chip, damage), a labelled box per
element (readouts cyan, taps yellow, overlapping pairs RED), report.json + index.md + sheet.jpg. One race
boot per pointer type, then DOM-only cells. Use it FIRST to see a layout or to look before/after a CSS change
(it has no diff mode: the diffable HUD path is `layout-audit.mjs --screens='hud*'`, screens hud, hudpause, hudtouch,
hudbuttons, hudmanual, then `--diff`);
use the hud-survey reference (SKILL.md §References) when the 3D frame behind matters (occlusion).

```sh
node tools/shot/hud-mock.mjs --devices bryce-852x393                     # FIRST: Bryce's iPhone 15 window, 5 cams x shipped/all-on
node tools/shot/hud-mock.mjs                                              # default: the generic 844x390 phone, NOT his
node tools/shot/hud-mock.mjs --devices phone-se-667x375,phone-max-932x430 --cams cockpit,chase --hud-scale 70,200
node tools/shot/hud-mock.mjs --matrix scratch/cells.json                  # hud-survey cell schema
```
Bryce's window, not his settings: hud-mock boots every device on its `--sets` (shipped / all-on); only
hud-survey seeds his live export on a `bryce-*` device. Approximate by design: the mirror frame follows its own show rule (no rendered frame, no side placement).
`--format jpeg` is ~5x smaller; a cell whose definition AND `js/` `css/` `index.html` are unchanged is served from
`artifacts/ui-mock-cache` (`--no-cache` re-shoots), so a re-run after a docs/tools edit is near-free.
