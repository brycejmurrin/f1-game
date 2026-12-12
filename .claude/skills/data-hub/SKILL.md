---
name: data-hub
description: "Use when a Data Hub tab is empty, stale or the wrong year, the F1 data feeds (Jolpica, OpenF1) change, or WATCH/HIGHLIGHTS loads the wrong race. Not for: season setup → career-mode; menu layout → ui-menu-a11y; in-race telemetry → agent-view."
---

# Data Hub / F1API

`js/data/hub.js` is the overlay (`#datahub`). Tab loaders live in the
split `js/data/*` modules. Styles in `css/data.css` (`dh-` prefix).
In-race slip/grip/timing is [agent-view state hooks](../agent-view/references/state.md), not this overlay.
WATCH/HIGHLIGHTS loading the wrong driver/race after a picker change is here; a camera that snaps after a SEEK is
[f1-animation-cameras replay](../f1-animation-cameras/references/replay.md).

## Tabs

| id | Loader |
|---|---|
| schedule | `loadSchedule` |
| standings | `loadStandings` |
| results | `loadResults` |
| live | `loadLive` |
| telemetry | `loadTelemetry` |
| race | `loadRealRace` |
| export | `loadExport` (dev-only: GPS TRACE EXPORT under Developer tools, not on the player tab rail) |

`MAX_AGE` (per tab, `js/data/hub.js`) controls reuse of tab DOM nodes (the check is `showTab`:
`st.node` younger than `maxAge` and not past its own `nextFlipAt`); it is independent of the
API cache TTLs (`TTL_*` in `js/data/api.js`). Refreshing a tab can reuse a cached API response.
Standings tagged `LAST SEASON · <y> FINAL` are intended only January → opener; mid-season it is a bug →
`references/season-year.md`.

The `race` tab is labelled WATCH & DRIVE: one Grand Prix replayed lap by lap, with JUMP IN and WATCH on every lap.
Its loader, script cache and the one call into the game → `references/watch-drive.md` (read it when WATCH/HIGHLIGHTS
loads the wrong race or a stale script).

The whole `js/data/` hub bundle (`F1API`, `DataHub`, every tab module) is `LAZY_DATA`
(`tools/manifest.cjs`): nothing of it exists at boot; `ensureDataHub` (`js/core/lazy-bundles.js`)
injects it on the first DATA open. Lazy closures on `TABS` — a direct reference at IIFE init is a TDZ throw
that kills DataHub.

## Rules

- API-derived DOM: `createElement` / `textContent` only. **Never
  `innerHTML` with API strings** (gated by `tools/check/html-sink-lint.mjs`, in `test:guards`).
- Empty-tab copy is the `NO_RESULT_MSG` / `NO_LIVE_MSG` / `NO_TELEM_MSG` constants — an
  empty tab with no error is delayed free data, not a fetch bug.
- Tests mock the hub (`tests/helpers/f1-api-mock.js`). A path the mock does not rewrite fails **open** (empty hub,
  green UI), so a new endpoint needs its mock route in the same change.

Read `references/export.md` for the Export tab, `references/season-year.md` for season/year and stale standings,
`references/watch-drive.md` for WATCH & DRIVE.

Node-only, seconds, run first:
`node --test tests/unit/data-api-status.test.mjs` (also `data-standings`, `data-results`,
`data-schedule-tz`, `data-lazy-loader`, `telemetry-trace`). The browser proof is
`tests/specs/data-lifecycle.spec.js` / `telemetry-compare.spec.js`, which ride the `hooks` group: never run them
locally — the PR shard runs them (a whole group, `remote-group.mjs hooks`, is Bryce's opt-in).
`node tools/ci/pick-tests.mjs <paths>` names the rest (its `lifecycle-unit` is not the hub spec: see
`tests/groups.json` `test:lifecycle-unit`).
