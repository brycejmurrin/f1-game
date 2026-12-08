# Capacitor Android research citations (task 45)

Summary: Capacitor 9 pins and toolchain (#9418, 2026-12-08); the original Capacitor 8 config/SystemBars/Filesystem URLs, import-map floor, plugins-without-bundler decision for `NativeDownload` (2026-09-29).

## Capacitor 9 (2026-12-08, #9418)

Read from the published npm tarballs in-session (`npm pack`), not from prose docs:

| Fact | Source |
|---|---|
| `@capacitor/{core,android,cli}@9.1.1`, `@capacitor/filesystem@9.0.0`, `@capacitor/share@9.0.2`; both plugins peer `@capacitor/core >=9.0.0` | `npm view @capacitor/<p> dist-tags` / `peerDependencies` |
| Android modules: AGP 9.4.1, `JavaVersion.VERSION_21`, minSdk 26 default, compileSdk 37 default | `capacitor/build.gradle` in `@capacitor/android@9.1.1`; `android/build.gradle` in each plugin |
| `@capacitor/cli@9.1.1` `engines.node >=24.0.0`; `cap sync` exits `[fatal] The Capacitor CLI requires NodeJS >=24.0.0` on Node 22 | android-build run 48176561459 |
| Template: Gradle wrapper 9.8.2, minSdk 26, compile/target 37, cordovaAndroidVersion 15.1.0, explicit `rootProject.ext` reads in `app/build.gradle` | `assets/android-template.tar.gz` in `@capacitor/cli@9.1.1` |

Taken here: AGP 9.4.1, wrapper 9.8.2, minSdk 26 (orchestrator pick on #9418: drops Android 7.x), cordovaAndroidVersion
15.1.0, the template's explicit ext reads, and the `cap migrate` Android edits (`dist/tasks/migrate.js`): no
`capacitor-cordova-android-plugins` module (no Cordova plugins), `proguard-android-optimize.txt`. Not taken: release
`minifyEnabled true` (R8) and dropping the explicit targetSdk, both behaviour changes. compile/target SDK stay 36: a targetSdk move changes runtime behaviour and
is its own change. `.github/workflows/android-build.yml` assembles a debug APK on Java 21 for every PR touching
`mobile/`. There is no iOS project.

## Capacitor 8 (2026-09-29)

Fetched 2026-09-29 while adding `mobile/`. Training-data versions are not
evidence; these URLs were read in-session.

| Topic | URL |
|---|---|
| Capacitor 8 config schema (`minWebViewVersion`, `androidScheme`, `server.url`, SystemBars) | https://capacitorjs.com/docs/config |
| Capacitor 8 Android (minSdk 24, WebView Chrome 60+) | https://capacitorjs.com/docs/android |
| Capacitor 8.0 upgrade (compile/target 36, Gradle 8.14.3, AGP 8.13.0, `density` in configChanges, Node 22+) | https://capacitorjs.com/docs/updating/8-0 |
| SystemBars (bundled with `@capacitor/core`; `insetsHandling: css`) | https://capacitorjs.com/docs/apis/system-bars |
| Filesystem plugin (`writeFile`, `Directory`) | https://capacitorjs.com/docs/apis/filesystem |
| Import maps Chrome 89+ | https://caniuse.com/import-maps |
| MDN `script type=importmap` | https://developer.mozilla.org/en-US/docs/Web/HTML/Reference/Elements/script/type/importmap |
| npm pins used | `@capacitor/{core,cli,android}@8.5.2`, `@capacitor/filesystem@8.1.3`, `@capacitor/share@8.0.2` |

**Plugins without a bundler.** Capacitor’s public plugin docs show ESM
`import { Filesystem } from '@capacitor/filesystem'`. The game has no bundler.
The Android runtime still injects `window.Capacitor` and a `Plugins` proxy for
installed native plugins, which is what `js/core/native-download.js` calls
(`Filesystem.writeFile` / `Share.share` with `directory: "CACHE"`). That path
is **unit-tested with a fake proxy**, not on a device.

Task 10 as planned (`stage-site.sh`) is not in this tree; the merged
Electron spike supplies `tools/desktop/stage.mjs` and that is what
`mobile/scripts/sync-web.mjs` reuses. Task 15 as a `js/core/native.js` module
was missing (Electron used `window.__APEX_NATIVE__` only); this change adds
`Native` plus a Capacitor branch on the existing SW / Spotify gates.
