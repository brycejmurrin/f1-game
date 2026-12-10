# Fire TV — play the live site with a remote

Kind: how-to · Re-measure-by: 2027-03-10

Issue #10261 added the web side: it detects a TV, maps the remote's keys, and sets a ten-foot UI with lighter
graphics. The APK wrapper (#10262) adds its own section below. Nothing here has run on a real Fire TV yet. The unit
pins in `tests/unit/fire-tv.test.mjs` cover the mapping, not the device: Bryce's first run in Web App Tester is the
first evidence.

Sources (read 2026-12-10):
- Amazon, [Supporting Controllers in Web Apps](https://developer.amazon.com/docs/fire-tv/supporting-controllers-in-web-apps.html):
  the key codes and which buttons a web app can never capture.
- Amazon, [Web App Tester](https://developer.amazon.com/docs/fire-tv/webapp-app-tester.html) and
  [Debugging web apps](https://developer.amazon.com/docs/fire-tv/webapp-debug-app.html).

## Play it in Web App Tester (Bryce)

1. On the Fire TV, install **Web App Tester** from the Amazon Appstore (search "Web App Tester").
2. Open it. On the **Hosted Apps** tab, type `https://brycejmurrin.github.io/f1-game/` in the URL box and choose
   **Test App**. Typing with the remote is slow. Instead, over ADB, push a file named `amazon.testerurls.json`
   containing `{"urls":["https://brycejmurrin.github.io/f1-game/"]}` to `/sdcard/`; the URL then appears as a
   choice in the app.
3. The game detects the TV from its user agent (`AFT…`), so nothing else is needed. If a device is not detected,
   open `…/f1-game/?tv=1` once; the setting is saved (`apex26.tv`). `?tv=0` turns TV mode off on that device.
4. A stale build: in Web App Tester, choose **Clear All Browser Data**, then **Test App** again.

## The remote

| Remote button | Key a web app receives | In a menu | In a race |
|---|---|---|---|
| D-pad | ArrowLeft/Right/Up/Down (37-40) | moves focus | Left/Right steer; Up turns gas on and leaves it on; Down brakes and turns gas off |
| Select | Enter (13) | activates | — |
| Back | GoBack / BrowserBack / keyCode 4 | closes the top layer | pauses (closes the pause menu when it is open) |
| Play/Pause | MediaPlayPause (179) | — | pause / resume |
| Rewind | MediaRewind (227) | — | look back (hold) |
| Fast Forward | MediaFastForward (228) | — | change camera |
| Home, Menu, Voice | never delivered (Amazon) | — | — |

On the title screen with nothing open, Back is left to the platform, so it leaves the app.

Why gas is a toggle: a D-pad press is one direction at a time, so "hold Up and press Left" does not work on most
remotes. On a TV, GAS defaults to TOGGLE (SETTINGS › CONTROLS can set it back to HOLD). A keyboard or gamepad attached
to the TV still works as usual. The media keys are the defaults on a TV only. Elsewhere the key map is
byte-for-byte unchanged, which `fire-tv.test.mjs` asserts.

## What a TV changes (and what it does not)

- `<html data-tv>` is set. `css/tokens.css` uses it for a wider safe-area gutter (TV overscan) and a thicker focus ring.
- UI SIZE defaults to the ten-foot size: 100 % at a 960x540 web view, 200 % at 1920x1080, in steps of 25. A saved UI SIZE still wins.
- Graphics default to LOW (`GfxQuality.defaultId`). A saved preset still wins.
- No touch HUD (`Input.touchControlsNeeded()` is false).
- Code: `InputBindings.tv` in `js/input/bindings.js` (the eager boot budget has no room for a new module), the key path
  and remote Back in `js/input/input.js`, the default in `js/ui/scale.js`, and the preset in `js/perf/quality-preset.js`.
- iPhone 15 (852x393 touch) and MacBook (1728x1117) defaults are unchanged; `scale-defaults.test.mjs` and
  `fire-tv.test.mjs` pin both.

## Measure fps on the TV

- **Phone bridge** (skill `phone-bridge`): open `…/f1-game/?apex=1&bridge=<n>` in Web App Tester. Use the bridge issue
  for that device, titled "Phone bridge — Fire TV <date>". Then `{"cmd":"facts"}` (render path), the race +
  `frames` batch in `references/commands.md`, or `bench`. Record the numbers here with the hello's `facts.sha`.
- **Remote DevTools**: turn on developer options and ADB debugging on the TV, then `adb connect <tv-ip>:5555`. In
  desktop Chrome, `chrome://inspect` lists the Web App Tester web view, which you can then inspect. The Performance
  panel and `__apex` work as they do on a desktop page.

## APK (#10262)

Apex 26 runs on an Amazon Fire TV in two ways: in the Silk browser or Web App Tester (the web side above, #10261),
or as an installed app from the Android TV APK that CI builds (#10262). This section covers the APK.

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
