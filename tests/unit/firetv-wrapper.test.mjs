/* firetv-wrapper.test.mjs — tools/android/check-firetv.mjs against the committed Fire TV wrapper
 * and against copies with one TV requirement broken each.
 *
 * Run: node --test tests/unit/firetv-wrapper.test.mjs
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { ROOT } from "../helpers/root.mjs";
import { BANNER, BUILD_WORKFLOW, CONFIG, GRADLE, MANIFEST, TV_WORKFLOW, WRAPPERS, checkFiretv, fsReader, pngSize, safeRelPath } from "../../tools/android/check-firetv.mjs";

const real = fsReader(ROOT);
const withEdit = (rel, edit) => (p) => (p === rel ? edit(real(p)) : real(p));
const editText = (rel, fn) => withEdit(rel, (b) => Buffer.from(fn(b.toString("utf8"))));

test("the committed wrapper meets the TV contract", () => {
  assert.deepEqual(checkFiretv(real), []);
});

// #11163 m1: the offline page's retry button must reload the same URL the wrapper boots (server.url).
const OFFLINE = "apps/firetv/www/offline.html";
const retryUrl = (html) => (html.match(/location\.replace\("([^"]+)"\)/) || [])[1];
const serverUrl = (json) => JSON.parse(json).server?.url;

test("the offline retry URL equals capacitor.config.json server.url", () => {
  const offline = real(OFFLINE).toString("utf8");
  const config = real(CONFIG).toString("utf8");
  assert.ok(retryUrl(offline), `${OFFLINE}: no location.replace("…") retry URL`);
  assert.equal(retryUrl(offline), serverUrl(config), `${OFFLINE} retry URL must equal ${CONFIG} server.url`);
  const drifted = offline.replace(retryUrl(offline), "https://example.invalid/f1-game/");
  assert.notEqual(retryUrl(drifted), serverUrl(config), "a drifted retry URL must not match");
});

test("pngSize reads IHDR and refuses non-PNG bytes", () => {
  assert.deepEqual(pngSize(real(BANNER)), { width: 320, height: 180 });
  assert.equal(pngSize(Buffer.from("not a png at all, really not")), null);
  assert.equal(pngSize(null), null);
});

const BREAKS = [
  ["LEANBACK_LAUNCHER", MANIFEST, (s) => s.replace(/\s*<category android:name="android\.intent\.category\.LEANBACK_LAUNCHER" \/>/, "")],
  ["banner", MANIFEST, (s) => s.replace(/\n\s*android:banner="@drawable\/banner"/, "")],
  ["hardwareAccelerated", MANIFEST, (s) => s.replace(/android:hardwareAccelerated="true"/, 'android:hardwareAccelerated="false"')],
  ["landscape", MANIFEST, (s) => s.replace('android:screenOrientation="landscape"', 'android:screenOrientation="fullSensor"')],
  ["touchscreen", MANIFEST, (s) => s.replace(/(android\.hardware\.touchscreen" android:required=")false/, "$1true")],
  ["leanback", MANIFEST, (s) => s.replace(/\s*<uses-feature android:name="android\.software\.leanback"[^>]*>/, "")],
  ["CAMERA", MANIFEST, (s) => s.replace("<application", '<uses-permission android:name="android.permission.CAMERA" />\n<application')],
  ["server.url", CONFIG, (s) => s.replace(/"url": "[^"]*",?\s*/, "")],
  ["errorPath", CONFIG, (s) => s.replace('"offline.html"', '"gone.html"')],
  ["webContentsDebuggingEnabled", CONFIG, (s) => s.replace('"webContentsDebuggingEnabled": false', '"webContentsDebuggingEnabled": true')],
  ["appId", CONFIG, (s) => s.replace('"io.github.brycejmurrin.apex26.tv"', '"io.github.brycejmurrin.apex26"')],
  // #10465 hardening: path escapes, backup, debuggable, wrapper sums, build.gradle guards.
  ["errorPath", CONFIG, (s) => s.replace('"offline.html"', '"../offline.html"')],
  ["webDir", CONFIG, (s) => s.replace('"webDir": "www"', '"webDir": "/etc"')],
  ["allowBackup", MANIFEST, (s) => s.replace(/\n\s*android:allowBackup="false"/, "")],
  ["allowBackup", MANIFEST, (s) => s.replace('android:allowBackup="false"', 'android:allowBackup="true"')],
  ["debuggable", MANIFEST, (s) => s.replace("<application", '<application\n        android:debuggable="true"')],
  ...WRAPPERS.map((rel) => ["distributionSha256Sum", rel, (s) => s.replace(/^distributionSha256Sum=.*\n/m, "")]),
  ["signing guard (keystore vars)", GRADLE, (s) => s.replace(/throw new GradleException\("APEX_TV_KEYSTORE_PATH is set but[^\n]*/, "")],
  ["signing guard (keystore file)", GRADLE, (s) => s.replace("file(apexKeystorePath).isFile()", "true")],
  ["signing guard (release task)", GRADLE, (s) => s.replace(/throw new GradleException\("\$\{releaseTask\.path\} needs APEX_TV_KEYSTORE_PATH[^\n]*/, "")],
  ["version guard APEX_VERSION_CODE", GRADLE, (s) => s.replace(/throw new GradleException\("APEX_VERSION_CODE[^\n]*/, "")],
  ["version guard APEX_VERSION_NAME", GRADLE, (s) => s.replace(/throw new GradleException\("APEX_VERSION_NAME[^\n]*/, "")],
  ...[TV_WORKFLOW, BUILD_WORKFLOW].map((rel) => ["wrapper-validation", rel, (s) => s.replace(/gradle\/actions\/wrapper-validation@[0-9a-f]{40}/, "gradle/actions/wrapper-validation@v6")]),
  ["event gate", TV_WORKFLOW, (s) => s.replace(/\n\s*if: github\.event_name == 'push' \|\| github\.event_name == 'workflow_dispatch'/, "")],
];

for (const [name, rel, fn] of BREAKS) {
  test(`a wrapper with ${name} broken in ${rel} fails`, () => {
    const before = real(rel).toString("utf8");
    assert.notEqual(fn(before), before, `fixture edit for ${name} must change ${rel}`);
    const problems = checkFiretv(editText(rel, fn));
    assert.ok(problems.some((p) => p.includes(name)), `${name}: ${JSON.stringify(problems)}`);
  });
}

test("a banner of the wrong size fails", () => {
  const read = withEdit(BANNER, (b) => { const c = Buffer.from(b); c.writeUInt32BE(400, 16); return c; });
  assert.ok(checkFiretv(read).some((p) => p.includes("400x180")));
});

test("a missing banner or manifest is reported, not thrown", () => {
  const read = (p) => (p === BANNER || p === MANIFEST ? null : real(p));
  const problems = checkFiretv(read);
  assert.ok(problems.some((p) => p.startsWith(`${BANNER}: missing`)));
  assert.ok(problems.some((p) => p.startsWith(`${MANIFEST}: missing`)));
});

test("git ignores a keystore dropped into the wrapper", () => {
  for (const rel of ["apps/firetv/android/app/release.jks", "apps/firetv/android/upload.keystore"]) {
    const r = spawnSync("git", ["check-ignore", "-q", "--no-index", rel], { cwd: ROOT });
    assert.equal(r.status, 0, `${rel} must be gitignored`);
  }
});

test("safeRelPath refuses escapes and absolute paths", () => {
  for (const ok of ["offline.html", "www", "sub/page.html", "a..b.html"]) assert.equal(safeRelPath(ok), true, ok);
  for (const bad of ["../offline.html", "www/../../x", "..", "/etc/passwd", "\\share\\x", "C:\\x", "file://x", "", null]) assert.equal(safeRelPath(bad), false, String(bad));
});

// #11540 m3: a missing workflow is one row, and a config with no appId names appId (not "undefined").
test("a null reader reports android-tv.yml missing exactly once", () => {
  const problems = checkFiretv(() => null);
  assert.equal(problems.filter((p) => p === `${TV_WORKFLOW}: missing`).length, 1, JSON.stringify(problems));
  assert.equal(problems.filter((p) => p === `${BUILD_WORKFLOW}: missing`).length, 1, JSON.stringify(problems));
});

test("a config with no appId names appId", () => {
  const problems = checkFiretv(editText(CONFIG, (s) => JSON.stringify((({ appId, ...rest }) => rest)(JSON.parse(s)))));
  assert.ok(problems.some((p) => p.includes("appId missing")), JSON.stringify(problems));
  assert.ok(!problems.some((p) => p.includes("undefined")), JSON.stringify(problems));
});
