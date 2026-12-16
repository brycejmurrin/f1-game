# Apex 26 — Fire TV wrapper (Capacitor, Android TV)

A Capacitor 9.1.1 Android project that opens the live site in a full-screen WebView on Fire TV.
Sideload steps for the player: [docs/notes/FIRE-TV.md](../../docs/notes/FIRE-TV.md) §APK.
CI: [android-tv.yml](../../.github/workflows/android-tv.yml) builds the debug APK and uploads it
as an artifact. The TV contract is checked by `node tools/android/check-firetv.mjs`
(unit test `tests/unit/firetv-wrapper.test.mjs`).

## Remote URL, not bundled assets

`capacitor.config.json` sets `server.url` to `https://brycejmurrin.github.io/f1-game/`, so the
installed app always runs the deployed game and never needs a reinstall to update. The game's own
service worker gives offline starts after the first load. `www/` holds only an `index.html`
placeholder (cap sync needs a web dir) and `offline.html` (`server.errorPath`, shown when the site
cannot load). Capacitor documents `server.url` as meant for live reload; it is used here on purpose
for a sideloaded, single-owner app. The phone shell in `mobile/` is the bundled alternative.

Because the Capacitor bridge is injected into the live page, `Native.isNative()` returns `true` and `Native.platform()` reports `"android"`
inside this app. The game's native paths fall back cleanly: no Filesystem or Share plugin is
installed, so exports use the web route, and share links already point at the hosted URL.

## Fire TV specifics

- `AndroidManifest.xml`: `LEANBACK_LAUNCHER`, `android:banner` (`res/drawable-xhdpi/banner.png`,
  320×180), `android.hardware.touchscreen` and `android.software.leanback` not required,
  landscape, `hardwareAccelerated="true"` (WebGL), cleartext off, no CAMERA.
- `MainActivity.java`: keeps the screen on, hides system bars, and routes the remote's Back key to
  the page as a cancelable `keydown` (`key: "GoBack"`, `keyCode: 4`, Amazon's Fire TV web values).
  When the page does not cancel it: WebView history back, else the app goes to the background.
- `appId` `io.github.brycejmurrin.apex26.tv` differs from the phone app so both can coexist.
- Banner made from `icons/icon-512.png` with ImageMagick:
  `convert -size 320x180 xc:'#0c0c14' \( icons/icon-512.png -resize 140x140 \) -geometry +20+20 -composite -fill '#e10600' -draw "rectangle 0,170 320,180" -fill white -font DejaVu-Sans-Bold -pointsize 34 -annotate +172+82 APEX -annotate +172+124 26 -strip -depth 8 banner.png`

## Build locally

Node 24+ (Capacitor 9 CLI), Java 21 and the Android SDK:

```sh
cd apps/firetv
npm ci
npx cap sync android
cd android && ./gradlew assembleDebug   # app/build/outputs/apk/debug/app-debug.apk
```

`android/` started from the Capacitor 9.1.1 android template (AGP 9.4.1, Gradle 9.8.2,
compileSdk/targetSdk 37, minSdk 26). `capacitor.settings.gradle` and `app/capacitor.build.gradle`
are cap sync output and CI fails if they drift.

## Signing

CI builds a debug-signed APK only; each run has its own debug key, so an update means uninstall
then install. Release-keystore slot, unused until Bryce adds one: `app/build.gradle` signs the
release build when `APEX_TV_KEYSTORE_PATH`, `APEX_TV_KEYSTORE_PASSWORD`, `APEX_TV_KEY_ALIAS` and
`APEX_TV_KEY_PASSWORD` are set. A workflow would decode a base64 keystore secret to a file, export
those four variables and run `assembleRelease`. Never commit a keystore (`*.jks`, `*.keystore` are
gitignored).
