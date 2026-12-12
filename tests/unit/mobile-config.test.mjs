/* mobile-config.test.mjs — Capacitor identity, config, Android manifest, Gradle.
 *
 * Run: node --test tests/unit/mobile-config.test.mjs
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { ROOT } from "../helpers/root.mjs";
const identity = JSON.parse(readFileSync(join(ROOT, "mobile/lib/identity.json"), "utf8"));
const cap = JSON.parse(readFileSync(join(ROOT, "mobile/capacitor.config.json"), "utf8"));
const pkg = JSON.parse(readFileSync(join(ROOT, "mobile/package.json"), "utf8"));
const rootPkg = JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8"));
const manifest = readFileSync(join(ROOT, "mobile/android/app/src/main/AndroidManifest.xml"), "utf8");
const gradle = readFileSync(join(ROOT, "mobile/android/app/build.gradle"), "utf8");
const vars = readFileSync(join(ROOT, "mobile/android/variables.gradle"), "utf8");
const rootGradle = readFileSync(join(ROOT, "mobile/android/build.gradle"), "utf8");
const wrapper = readFileSync(join(ROOT, "mobile/android/gradle/wrapper/gradle-wrapper.properties"), "utf8");
const gitignore = readFileSync(join(ROOT, "mobile/.gitignore"), "utf8")
  + readFileSync(join(ROOT, "mobile/android/.gitignore"), "utf8");
const html = readFileSync(join(ROOT, "index.html"), "utf8");

test("frozen identity is the single appId / scheme source", () => {
  assert.equal(identity.appId, "io.github.brycejmurrin.apex26");
  assert.equal(identity.appName, "Apex 26");
  assert.equal(identity.androidScheme, "https");
  assert.equal(cap.appId, identity.appId);
  assert.equal(cap.appName, identity.appName);
  assert.equal(cap.server.androidScheme, identity.androidScheme);
  const instrumented = readFileSync(join(ROOT,
    "mobile/android/app/src/androidTest/java/com/getcapacitor/myapp/ExampleInstrumentedTest.java"), "utf8");
  const expectedPackage = instrumented.match(/assertEquals\("([^"]+)", appContext\.getPackageName\(\)\)/);
  assert.equal(expectedPackage && expectedPackage[1], identity.appId,
    "the device test must expect the installed application's frozen ID");
});

// #11163 m2: Capacitor's generated string resources copy appId; pin both to the frozen identity.
test("Android strings.xml package_name and custom_url_scheme equal identity.appId", () => {
  const strings = readFileSync(join(ROOT, "mobile/android/app/src/main/res/values/strings.xml"), "utf8");
  const res = (name) => (strings.match(new RegExp(`<string name="${name}">([^<]*)</string>`)) || [])[1];
  assert.equal(res("package_name"), identity.appId, "strings.xml package_name");
  assert.equal(res("custom_url_scheme"), identity.appId, "strings.xml custom_url_scheme");
});

test("capacitor.config.json is a sideload-safe Capacitor 8 shape", () => {
  assert.equal(cap.webDir, "www");
  assert.equal(cap.android.minWebViewVersion, 100);
  assert.ok(cap.android.minWebViewVersion >= 100);
  assert.equal(cap.android.allowMixedContent, false);
  assert.equal(cap.android.webContentsDebuggingEnabled, false);
  assert.equal(cap.plugins.SystemBars.insetsHandling, "css");
  assert.ok(!Object.prototype.hasOwnProperty.call(cap.server, "url"));
  assert.equal(JSON.stringify(cap).includes('"url"'), false);
});

// Capacitor 9 moved deliberately (#9418): it needs AGP 9.x, Java 21 and minSdk 26 (minSdk picked by
// the orchestrator under Bryce's grant on #9418), so a Capacitor major moves with the Android toolchain,
// by hand, never as a Dependabot bump (#9411 was closed for that reason).
test("mobile/ is not a root npm workspace and pins Capacitor 9.x", () => {
  assert.equal(rootPkg.workspaces, undefined);
  const deps = { ...pkg.dependencies, ...pkg.devDependencies };
  const majors = Object.keys(deps).filter((k) => k.startsWith("@capacitor/")).sort()
    .map((k) => [k, deps[k].split(".")[0]]);
  assert.deepEqual(majors, ["android", "cli", "core", "filesystem", "share"].map((p) => [`@capacitor/${p}`, "9"]));
  assert.equal(pkg.dependencies["@capacitor/core"], pkg.dependencies["@capacitor/android"]);
  assert.ok(existsSync(join(ROOT, "mobile/package-lock.json")));
});

test("AndroidManifest: INTERNET, optional CAMERA, no cleartext, fullSensor", () => {
  assert.match(manifest, /android\.permission\.INTERNET/);
  assert.match(manifest, /android\.permission\.CAMERA/);
  assert.match(manifest, /android\.hardware\.camera"[^>]*android:required="false"/);
  assert.doesNotMatch(manifest, /ACCESS_FINE_LOCATION|READ_EXTERNAL_STORAGE|RECORD_AUDIO/);
  assert.match(manifest, /android:usesCleartextTraffic="false"/);
  assert.match(manifest, /android:screenOrientation="fullSensor"/);
  assert.match(manifest, /configChanges="[^"]*density/);
});

test("AndroidManifest: auto-backup is off (WebView storage holds the Spotify refresh token and career saves)", () => {
  assert.match(manifest, /<application\b[^>]*android:allowBackup="false"/);
  assert.doesNotMatch(manifest, /android:allowBackup="true"/);
});

test("Gradle wires APEX_VERSION_* env and optional APEX_KEYSTORE_* signing", () => {
  assert.match(gradle, /APEX_VERSION_CODE/);
  assert.match(gradle, /APEX_VERSION_NAME/);
  assert.match(gradle, /0\.0\.0-dev/);
  assert.match(gradle, /APEX_KEYSTORE_PATH/);
  assert.match(gradle, /minifyEnabled false/);
  assert.match(vars, /compileSdkVersion = 36/);
  assert.match(vars, /targetSdkVersion = 36/);
  assert.match(vars, /minSdkVersion = 26/);
});

test("Android toolchain matches Capacitor 9: AGP 9.x on a Gradle 9.x wrapper (#9418)", () => {
  // Was an AGP 8.13 pin; Capacitor 9's plugins compile against AGP 9.4.1, which needs Gradle 9.
  const agp = rootGradle.match(/com\.android\.tools\.build:gradle:(\d+)\./);
  const dist = wrapper.match(/gradle-(\d+)\.[\d.]+-all\.zip/);
  assert.deepEqual([agp && agp[1], dist && dist[1]], ["9", "9"]);
});

test("gitignore covers www, Gradle build, local.properties, public assets", () => {
  assert.match(gitignore, /www\//);
  assert.match(gitignore, /\.gradle\//);
  assert.match(gitignore, /local\.properties/);
  assert.match(gitignore, /app\/src\/main\/assets\/public/);
  assert.match(gitignore, /capacitor-cordova-android-plugins/);
});

test("index.html skips SW registration on Capacitor as well as Electron", () => {
  assert.match(html, /Capacitor\.isNativePlatform/);
  assert.match(html, /serviceWorker" in navigator && !nativeDesktop && \(!nativeCap \|\| capRemotePages\)/);
});

test("MainActivity keeps the screen on and hides system bars transiently", () => {
  const main = readFileSync(
    join(ROOT, "mobile/android/app/src/main/java/io/github/brycejmurrin/apex26/MainActivity.java"),
    "utf8",
  );
  assert.match(main, /FLAG_KEEP_SCREEN_ON/);
  assert.match(main, /BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE/);
  assert.match(main, /WindowInsetsControllerCompat/);
});
