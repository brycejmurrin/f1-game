# PWA / service-worker workflow and mistakes

Load this when adding a DEFERRED file, debugging a stale install, or a
Playwright hang after a mid-run `version.json` bump.

## Contents

- Workflow
- Common mistakes
- Trace: "TLX not available offline after install"
- Diagnose: players still get the old shell until hard-refresh

## Workflow

1. **Identify what changed.**
   - New tagged `<script>` / `<link>` in `index.html` → picked up automatically
     on next install. Committed tags stay `?v=dev`; the deploy stamps content
     hashes. Do **not** hand-bump numeric `?v=N`.
   - New file with **no tag** (DEFERRED backend, font, on-demand vendor) →
     update `tools/manifest.cjs` `DEFERRED`, then `npm run gen` (gen-shell writes
     `js/roster.js` and the `sw.js` `@gen-shell:sw-optional` seed — both GENERATED, never
     hand-edited, AGENTS.md rule 11; `npm run gen:check` names drift).
     `tests/unit/load-order.test.mjs` asserts the generated blocks match.

2. **Edit `sw.js` carefully.**
   - Keep essential vs optional — never promote DEFERRED/vendor to essential
     unless every user loads it on first paint.
   - Preserve network-first for navigate + `version.json`.
   - Do not cache cross-origin or blob requests.

3. **Sync the DEFERRED triple** (`tools/manifest.cjs` → `js/roster.js` → `sw.js` optional seed; step 1's `gen-shell.mjs` writes the last two), then:
   ```sh
   node --test tests/unit/load-order.test.mjs   # "sw.js seeds every DEFERRED file"
   node tools/gen/gen-shell.mjs --check
   ```
   These are the pins this step needs; the local floor is AGENTS.md loop step 3.

4. **Shell sync (not a numeric bump).**
   ```sh
   npm run gen:check      # after a tools/manifest.cjs change: npm run gen
   ```
   Tags in the committed shell read `?v=dev` (cache busting is the deploy's job:
   `.claude/rules/game-code.md`). In repo mode `tools/ci/bump-cache.mjs` only checks; `--apply`
   needs `--root` on a staged copy (its header). `version.json` is a generated file
   (the edit hook blocks a hand edit).
   **Mid-run reloads:** the shell guard compares the page's `<meta name="apex-build">`
   with a no-store `version.json` and reloads once (per session per build) when the
   served build is newer. A local run serves the committed `version.json`, so a deploy
   cannot reload it; only a test pointed at the live host or a stubbed `version.json`
   can hit this.

5. **Test offline behaviour.**
   ```sh
   npm run test:service-worker
   ```
   Manual: install PWA, go offline, reload — shell and tagged assets should
   serve from `apex26-{build}`.

6. **Pre-push.** `node tools/ci/pick-tests.mjs` routes `sw.js`, `manifest.json` and
   `index.html` to `service-worker`, and `sw.js` also to the browser groups
   `test:stall-reload-sw` and `test:offline-precache` (CI's proof, AGENTS.md rule 5).
   `js/ui/update-check.js` routes to `service-worker` too. One edit is not routed there
   although `service-worker` tests it: a roster source edit (`tools/manifest.cjs`, which
   changes precache discovery through the built `js/roster.js`). For it, run
   `npm run test:service-worker` yourself.

## Common mistakes

- Hand-maintaining a precache manifest parallel to `index.html`.
- Hand-bumping numeric `?v=N` or only `version.json`.
- **Stale pause menu after deploy** — pause/settings DOM is inline in
  `index.html` (not `?v=` JS). If buttons/layout are old while in-race HUD
  updated, the installed shell did not reload.
- Adding a DEFERRED file to `index.html` — breaks the opt-in load model.
- Forgetting the `sw.js` optional entry — first TLX boot misses cache. (WGX missing offline before
  first use is by design: `isRuntimeOnlyOptional`.)
- Promoting vendor/fonts to essential — the install fails on one unreachable
  optional path (GLX and the career UI are required via `isRequiredLazy`; TLX/vendor are critical optional dependencies).
- Judging "still stale" from the committed `version.json` / `apex-build` meta — the deploy
  restamps both (`2000 + commit count`); read the LIVE shell's `apex-sha` meta (`bash tools/ci/pages-live-sha.sh <url>`,
  the **deploy-research** agent, `.claude/agents/deploy-research.md`), and remember the guard reloads once per session per build
  (`apex26.shellReloadedTo`), so clear it in a retest.
- Expecting the SW to cache Jolpica/OpenF1 — same-origin guard blocks it.
- Caching `blob:` music URLs — throws or breaks playback.
- Expecting `test:service-worker` to catch DEFERRED drift — it does not; the
  seed is pinned by `load-order.test.mjs` ("sw.js seeds every DEFERRED file",
  in `tooling-fast`) and `gen-shell --check`.
- Editing `js/` during an in-flight browser test.

## Trace: "TLX not available offline after install"

`sw.js` `install`: GLX (`js/render/glx/`) and the career UI (`isRequiredLazy`) → `required` (aborts install on miss);
runtime-only doors (`isRuntimeOnlyOptional`: WGX, editor, XR, camera editors) are skipped, by design;
everything else in `optional` (TLX, vendor, scenery, fonts) → `stamped` (`?v=<build>`
key for `js/render/{glx,webgpu,three}/` etc.), pooled, misses swallowed and
logged once as `precache: N of M optional assets not cached`. The seed is the
`@gen-shell:sw-optional` block, from `swOptionalBlock()` in `gen-shell.mjs`
(`SW_ROOT_PAGES`, companion pages, `DEFERRED` + `LAZY_*`). Unit pins: seed presence = `load-order.test.mjs`;
optional-miss tolerance = `service-worker.test.mjs`. Install VM tests also pin GLX promotion and stamped lazy-group keys;
`tools/check/offline-precache-check.cjs` is native offline boot evidence (Chromium; browser group `test:offline-precache` runs it on CI, never pre-push). Node checks: `node --test tests/unit/load-order.test.mjs`,
`node tools/gen/gen-shell.mjs --check`. Verdict to record: seed present + check
clean = precache list is fine; a remaining miss is a stamping/timeout
(`OPTIONAL_ASSET_MS`) issue, verified only by the browser check.

## Diagnose: players still get the old shell until hard-refresh

Run in order; stop at the first mismatch. Live URL: `https://brycejmurrin.github.io/f1-game/` (`.claude/agents/deploy-research.md`).
1. `bash tools/ci/pages-live-sha.sh <url>` = the deployed commit. Not the tip? Pages has not
   published it yet (deploy-research agent); nothing to fix in the shell.
2. The PHONE's booted build vs the live `version.json` build (`curl -s "${url%/}/version.json"`, url in a shell var).
   Read the phone's build from the error-overlay footer ("build N"), `__apex.diag()` (`build`,
   from `window.__APEX_BUILD`) or `document.querySelector('meta[name=apex-build]').content`.
   Equal = the phone is current. Lower = it has not updated: go on. Do NOT compare the live
   `index.html` meta with the live `version.json`: `pages.yml` stamps both in one step, so they
   are always equal; a mismatch there is a broken publish (deploy-research agent).
3. Resumed, not relaunched? An iOS home-screen app usually resumes, so only `UpdateCheck`
   (`js/ui/update-check.js`) can notice: the UPDATE READY chip should show within `THROTTLE_MS`
   of foregrounding, outside a race (hidden while racing); tapping it reloads (`apply()`).
4. Guard fired (cold boot)? `sessionStorage['apex26.shellReloadedTo']` holds the build it
   already tried; a stale value equal to the live build means one reload was spent (clear it
   to retest). The reload URL gains `?b=<build>`.
5. Registered worker: `navigator.serviceWorker.getRegistration()` → `active.scriptURL` should
   end `sw.js?v=<build>`; the cache `apex26-<build>` should exist.
6. Fixed only by hard-refresh = the navigation came from the HTTP cache or CDN, not the worker
   (hard-refresh skips both): compare `curl -sI <url>/index.html` cache headers, and check the
   guard's `version.json` fetch is `no-store`.

Reaching an installed iPhone PWA's console (steps 3–5): this container has no iOS. Use Safari Web
Inspector from a Mac, a BrowserStack real-iOS session, or ask the user for the error-overlay
footer build and an `__apex.diag()` export.
