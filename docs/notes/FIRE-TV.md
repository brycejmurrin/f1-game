# Fire TV · December 10, 2026

Kind: how-to · Re-measure-by: 2027-03-10

Apex 26 runs on an Amazon Fire TV in two ways: in the Silk browser (the web readiness work, #10261),
or as an installed app from the Android TV APK that CI builds (#10262). This note covers the APK.

## APK

The APK is a [Capacitor](https://capacitorjs.com/) wrapper (`apps/firetv/`) that opens the live
site, `https://brycejmurrin.github.io/f1-game/`, full screen. Because it loads the live site, an
installed APK picks up every deploy the next time it starts: no reinstall. It needs the internet on
first launch; after that the game's service worker can start it offline. With no network and
nothing cached it shows an offline page with a **Try again** button.

It is listed on the Fire TV home screen (Your Apps & Channels) with a 320×180 banner, runs in
landscape, and needs no touchscreen. The remote's **Back** button is offered to the game first (a
`keydown` with `key: "GoBack"`, `keyCode: 4`); if the game does not handle it, Back steps back
through the page history, then leaves the app.

### 1. Download the APK

1. Open the repository's **Actions** tab and pick **Android TV APK**.
2. Open the newest green run (one runs whenever `apps/firetv/` changes; **Run workflow** makes a
   fresh one on demand).
3. Under **Artifacts**, download `apex26-firetv-debug-<sha>`. It is a zip holding
   `apex26-firetv-debug-<sha>.apk`. Unzip it. Artifacts expire after 30 days.

### 2. Prepare the Fire TV

1. **Settings → My Fire TV → About**: select the device name seven times until it says you are a
   developer. This shows **Developer Options**.
2. **Settings → My Fire TV → Developer Options**:
   - **ADB debugging**: On (needed for `adb install`).
   - **Install unknown apps** (older Fire OS: **Apps from Unknown Sources**): allow the app you will
     install from, for example **Downloader**.
3. **Settings → My Fire TV → About → Network** shows the TV's IP address for `adb`.

### 3a. Install with adb (from a computer on the same network)

```sh
adb connect <fire-tv-ip>:5555      # accept the prompt on the TV the first time
adb install apex26-firetv-debug-<sha>.apk
```

### 3b. Install with the Downloader app (no computer)

1. Install **Downloader** (by AFTVnews) from the Amazon Appstore and allow it under
   **Install unknown apps**.
2. Host the `.apk` somewhere the TV can reach by URL (a file share or any direct download link),
   enter the URL in Downloader and choose **Install**. GitHub artifact links need a signed-in
   browser, so download the zip on a computer first and unzip it.

### Updating and reinstalling

The game itself updates on its own. A new APK is only needed when `apps/firetv/` changes. Each CI
run signs with a fresh debug key, so installing a newer APK over an older one fails with
`INSTALL_FAILED_UPDATE_INCOMPATIBLE`. Uninstall first
(`adb uninstall io.github.brycejmurrin.apex26.tv`), which also clears the app's saved game data.
A release keystore (`apps/firetv/README.md` §Signing) removes that step; none exists yet.
