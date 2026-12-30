---
name: bryce-settings-profile
description: "tests/data/settings-live-export-2026-12-17.json is Bryce's CURRENT Home Screen app settings (from LANDSCAPE: live:\"wide\", top level = landscape, park = portrait; UI SIZE shipped, BUTTON 130); the newest dated file wins and bryce-phone.mjs `live` picks it automatically"
metadata:
  node_type: memory
  type: user
  originSessionId: 3e8f20b4-ce6a-5f74-99bf-04ac30bb0e3b
  modified: 2026-12-30T17:40:00.000Z
---

`tests/data/settings-live-export-2026-12-17.json` is the settings section of his SAVE FILE backup (exportedAt
2026-12-17T08:42:31Z = 00:42 Pacific, made in landscape). It is his real play profile. `tools/lib/bryce-phone.mjs`
`live` is the newest dated file by name, so tests that read `live` move with each new export. He sent the export before
it with: "those are my current settings you can use this to find issues with code or better layouts or how to update my
settings to be better".

**Read the shapes first.** `appearanceShapes` is `{mode:"separate", live:"wide"}`: the top-level keys are his
LANDSCAPE (iPhone 15 852×393) profile and `appearanceShapes.park` holds his PORTRAIT values. In November he sent a portrait
export first (19:28 Pacific, `live:"tall"`, same values swapped); `tests/unit/live-export-resolver.test.mjs`
requires landscape at the top level, so the landscape one is the fixture. Check `live` before seeding.

Worth knowing in the 12-17 file: `uiScale` null (shipped), `hudBtnScale` 130, `hudBtnShape` square, `uiContrast` high,
`gfxBackend` and `tlxForceGL` null (AUTO), `gfxPreset` medium, steerMode buttons, `raceGrid` random, a DualSense in
`padProfiles`, `lightTune` set. Landscape looks (top level): pause layout sidebar, race `{w 120, btn 90}`,
garage `{btn 90, pw 125, ph 100}`, career `{dim soft}`, designer text large. Read any other value from the file.

Older snapshots: `settings-live-export-2026-11-26.json` (`gfxBackend` "three", preset high; tests pin it by name, so
keep it), `settings-live-export-2026-11-10.json` (UI SIZE 70, BUTTON 143.25; he said the shipped sizes were
"way too big"), `-2026-11-09.json` (UI SIZE 61), `settings-defaults-export.json` (2026-10-05).

**Why:** on 2026-11-09 six sessions tested phone-UI fixes against a stale export and could not reproduce his
screenshots. His settings move between snapshots, so the newest dated snapshot is the only truth.
`tools/lib/bryce-phone.mjs` OWNER_PROFILES still also names the 11-10 file as `nov10` for older comparisons.
