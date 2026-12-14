---
name: pwa-cache-service-worker
description: "Use when editing service worker (sw.js), version.json, PWA manifest: installed app stuck on old build, offline play, stale shell, precache lists, UPDATE READY chip. Not for: audio → audio-debug; textures → asset-pack; picking tests → check-changes."
---

# PWA cache and service worker

Hand-written `sw.js`, no build step. Discover essentials from `index.html`,
embed the build number in the cache name, network-first for the shell guard,
cache-first for immutable `?v=<sha256>` assets.

**`sw.js` anchors** (grep the symbol): `currentCacheName()` (`version.json` no-store →
`apex26-<build>`), `cacheBuild()` (numeric parse of the name), `sweepStaleCaches()` (after
`INSTALL_SETTLED`: deletes OLDER caches but keeps the newest prior settled one while a window is open,
and an orphaned NEWER one), the `install` / `activate` listeners, and the
`fetch` listener's `isVersion` branch (`version.json` network-first; precached at install and served
from that key offline, never written at runtime).

**Generated parts.** The `@gen-shell` blocks of `sw.js` and `index.html` are generated: AGENTS.md rule 11, and
`references/workflow.md` step 1 has the manifest edit.

**CSP.** `<meta http-equiv="Content-Security-Policy">` is a gen-shell block
(`CSP_DIRECTIVES` in `tools/gen/gen-shell.mjs`, first in `<head>`): a new third-party
script, frame or non-https endpoint must be added THERE, or the browser
refuses it. `load-order.test.mjs` pins its shape. Each inline shell `<script>` (the
version guard too) is allowed by its own `'sha256-…'`, so editing one changes its hash:
run `npm run gen`, then `npm run gen:check`, or the browser refuses the script.

## Scope

Also here: adding or removing DEFERRED files or optional seeds, the in-session `UpdateCheck` (UPDATE READY chip,
`js/ui/update-check.js`), and a test that reloads mid-run because its `version.json` (the live host, or a stub)
moves. Out of scope: cross-origin API caching (Jolpica/OpenF1 are excluded by origin), `blob:` music (the worker
declines non-HTTP schemes), and in-race bugs. A JS/CSS-only edit needs no cache bump (`.claude/rules/game-code.md`).

## First workflow

1. Identify the symptom: install failure, offline boot, stale shell, or resumed-app update.
2. Compare the affected device's booted build with live evidence from the **deploy-research** agent
   (`.claude/agents/deploy-research.md`, a subagent, not a skill); use
   [stale-shell diagnosis](references/workflow.md) before changing cache policy.
3. Edit the owning source; manifest/CSP/generated-shell changes follow the Generated parts section.
4. Run the targeted service-worker node checks below; the parent owns the offline browser probe
   under [AGENTS.md verification rules](../../../AGENTS.md#verification--scale-it-to-the-change).

| Asset class | Install | Fetch |
|---|---|---|
| Shell (navigations) | Essential (404 = fail) | Network-first, `cache:"no-cache"` revalidation (304 when unchanged) |
| Tagged `?v=<sha256>` js/css/assets | Essential (404 = fail) | Cache-first (immutable only inside the SW) |
| `version.json` | Essential | Network-first (no-store) |
| `assets/pack/` (unversioned) | Runtime only | Network-first (`NAV_RACE_MS` race to cache) |
| DEFERRED TLX / vendor / scenery / fonts | Optional (fail OK) | Cache-first on first use |
| WGX, editor, XR, camera editors (`isRuntimeOnlyOptional`) | Never (seeded, skipped at install) | Runtime-cached on first use |
| DEFERRED GLX (`js/render/glx/`), career UI (`isRequiredLazy`) | Required at install | Cache-first |

```sh
npm run test:service-worker
```

The local floor (AGENTS.md loop step 3) covers the rest. `tools/check/offline-precache-check.cjs` launches Chromium; its
browser groups `test:offline-precache` (`tests/specs/offline-precache.spec.js`) and `test:stall-reload-sw` are CI's job
(AGENTS.md rule 5).

Related: `npm run gen:check`, **check-changes**.

## Load on demand

- DEFERRED triple, offline check, mid-run bump, mistakes, stale-shell diagnosis →
  [references/workflow.md](references/workflow.md).
- Handshake, cache name, fetch races, precache pools, shell guard, `UpdateCheck` →
  [references/sw-internals.md](references/sw-internals.md).
