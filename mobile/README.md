# Apex 26 — Capacitor Android (sideload)

Wraps the site the Pages deploy publishes, staged by the same function
(`stageSiteMinified` in `tools/desktop/stage.mjs`, the one `stage.mjs --out
_site` runs on Pages) and then stamped. Not a second copy of the game. What is
true today:

- `js/` matches the Pages bytes only when terser is installed at the repo root
  (`npm ci`); otherwise a local sync stages it unminified and logs a warning
  (`tools/desktop/minify.mjs` `unminifiedPolicy`).
- [Android CI](../.github/workflows/android-build.yml) runs `cap sync` and
  `assembleDebug` (Node 24, Java 21, Capacitor 9, AGP 9) with a placeholder
  `www/`. It runs on dispatch and on PRs that touch `mobile/**`, the root
  `package.json` or `package-lock.json`, or the workflow. The build verifies
  the native toolchain. Device testing and staging the game are separate.
- Store listing and signed AAB are later tasks. There is no iOS project.

## Identity (frozen)

Single source: `lib/identity.json`. `appId` is `io.github.brycejmurrin.apex26`
(placeholder until a Play listing exists — **do not change after first store
release**). `server.androidScheme` is `https` (origin `https://localhost`).
Changing either orphans localStorage / IndexedDB.

`capacitor.config.json` must stay byte-equal on those fields (unit-tested).
Never set `server.url` (live-reload) in the committed config.

## Dev loop

Capacitor 9's CLI needs Node 24 or newer. Gradle needs Java 21 and the
Android SDK. From the repo root:

```sh
npm ci                    # root dependencies, including terser for the stage
npm --prefix mobile ci    # Capacitor dependencies
node mobile/scripts/sync-web.mjs
```

Sync reuses a staged tree stamped from HEAD when the checkout is clean.
Otherwise it stages and stamps a fresh copy. It then copies into `mobile/www`
and runs `cap sync android`. Pass `--src <dir>` to select a staged tree explicitly.
`--dev` accepts unstamped `?v=dev` tags and skips stamping a fresh stage.
It can still reuse an existing stamped tree.

Then open `mobile/android` in Android Studio, or:

```sh
cd mobile/android && ./gradlew assembleDebug
```

Chrome inspect: `chrome://inspect` against a **debug** APK. Committed config
keeps `webContentsDebuggingEnabled: false`; flip it locally for a sideload
session — do not commit `true`.

`APEX_VERSION_CODE` / `APEX_VERSION_NAME` override Gradle `versionCode` /
`versionName` (defaults `1` / `0.0.0-dev`). Signing reads `APEX_KEYSTORE_PATH`,
`APEX_KEYSTORE_PASSWORD`, `APEX_KEY_ALIAS`, `APEX_KEY_PASSWORD` only when set.

## Regenerated vs committed

`npx cap add android` produced `android/`. Customisations that a re-add would
wipe (keep this list current):

- `AndroidManifest.xml`: INTERNET, VIBRATE, optional CAMERA (`required=false`),
  `usesCleartextTraffic=false`, `fullSensor` orientation (portrait menus exist;
  race still shows `#rotate-device` on the web), `density` in `configChanges`.
- `MainActivity.java`: keep-screen-on + transient immersive system bars.
- Adaptive icons from `icons/icon-512.png` + `icons/icon-maskable-512.png`
  (`node mobile/scripts/gen-icons.mjs`).
- `app/build.gradle`: version + optional env signing.
- `res/xml/file_paths.xml`: the FileProvider exposes ONLY
  `cache/apex26-downloads/v2/` (where `js/core/native-download.js` writes
  exports for the share sheet). A re-add restores Capacitor's template, which
  exposes the whole external storage root (`external-path path="."`).

`www/` and Gradle `build/` are gitignored.

## Plugins without a bundler

The game has no bundler. Native plugins are reached only through
`window.Capacitor.Plugins` (injected by the Capacitor Android runtime). See
`js/core/native-download.js`.
