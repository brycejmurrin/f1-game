/* firetv-wrapper.test.mjs — tools/android/check-firetv.mjs against the committed Fire TV wrapper
 * and against copies with one TV requirement broken each.
 *
 * Run: node --test tests/unit/firetv-wrapper.test.mjs
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { ROOT } from "../helpers/root.mjs";
import { BANNER, CONFIG, MANIFEST, checkFiretv, fsReader, pngSize } from "../../tools/android/check-firetv.mjs";

const real = fsReader(ROOT);
const withEdit = (rel, edit) => (p) => (p === rel ? edit(real(p)) : real(p));
const editText = (rel, fn) => withEdit(rel, (b) => Buffer.from(fn(b.toString("utf8"))));

test("the committed wrapper meets the TV contract", () => {
  assert.deepEqual(checkFiretv(real), []);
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
];

for (const [name, rel, fn] of BREAKS) {
  test(`a wrapper without ${name} fails`, () => {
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
