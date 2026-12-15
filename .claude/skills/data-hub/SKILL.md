---
name: data-hub
description: "Use when a Data Hub tab is empty, stale or wrong-year, Jolpica/OpenF1 feeds change, or WATCH & DRIVE/JUMP IN/HIGHLIGHTS load the wrong race or lap. Not for: career → career-mode; layout → ui-menu-a11y; replay cameras → f1-animation-cameras."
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
- Tests mock the hub (`tests/helpers/f1-api-mock.js`). A path the mock does not rewrite fails **open** (empty hub,
  green UI), so a new endpoint needs its mock route in the same change.

## Empty or stale tab: designed behaviour first

Four states look like a fetch bug and are not. Tell them apart before reading `api.js`; the feed's own answer comes
from `node tools/net/jolpica-probe.mjs --openf1` (latest session, its drivers / session_result / laps row counts,
verdict ok / empty / lockout / shape).

| What the tab shows | Cause | Where |
|---|---|---|
| `NO_RESULT_MSG` / `NO_LIVE_MSG` / `NO_TELEM_MSG` copy, no error | free data not published yet (probe: `empty`) | constants at the top of `js/data/hub.js` |
| LIVE SESSION IN PROGRESS card | OpenF1 refuses (401/403) from 30 min before a session to 30 min after it (probe: `lockout`, `live=yes`); the card node is reused at most 2 min | `liveLockout` / `LOCKOUT_MSG` in `js/data/tab-utils.js`; `LOCKOUT_REUSE_MS` in `hub.js` |
| still empty minutes after the probe says `ok` | an empty session-scoped answer is cached, at most 10 min | `EMPTY_TTL_MS` in `js/data/api-transport.js` |
| data, footnote ends `· offline copy` | a refetch failed and the API's stored copy painted; the footnote dates the copy | `staleTracker` → `dataAt` / `offlineCopy` in `hub.js` |

Read `references/export.md` for the Export tab, `references/season-year.md` for season/year and stale standings,
`references/watch-drive.md` for WATCH & DRIVE.

Node-only, seconds, run first (WATCH & DRIVE has its own line in `references/watch-drive.md`):

```sh
node --test tests/unit/{data-api-status,data-standings,data-results,data-schedule-tz,data-lazy-loader,data-hub-offline,data-hub-picker,data-hub-slow,telemetry-trace,jolpica-probe}.test.mjs
```

The browser proof is `tests/specs/data-lifecycle.spec.js` / `telemetry-compare.spec.js` in the `hooks` group; the
PR shard runs them, never locally (AGENTS.md rule 5; the whole group, `remote-group.mjs hooks`, is Bryce's opt-in).
`node tools/ci/pick-tests.mjs <paths>` names the rest (its
`lifecycle-unit` is not the hub spec: see `tests/groups.json` `test:lifecycle-unit`).
