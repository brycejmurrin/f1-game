#!/usr/bin/env node
// @doc Check the Fire TV wrapper (apps/firetv/): LEANBACK launcher, 320x180 banner, no touchscreen, landscape, live URL.
// @skill check-changes
/**
 * check-firetv.mjs — the Fire TV APK's TV contract, read from the committed sources.
 *
 *   node tools/android/check-firetv.mjs          # exit 1 and one line per problem
 *   node tools/android/check-firetv.mjs --json
 *
 * android-tv.yml runs it before Gradle, so a manifest edit that drops a TV requirement fails the PR
 * in seconds instead of shipping an APK Fire TV hides from its home screen. checkFiretv() takes a
 * reader (rel path -> Buffer | null), so tests/unit/firetv-wrapper.test.mjs feeds it mutated copies.
 */
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { exitIfHelp } from "../lib/cli-args.mjs";

export const APP = "apps/firetv";
export const MANIFEST = `${APP}/android/app/src/main/AndroidManifest.xml`;
export const BANNER = `${APP}/android/app/src/main/res/drawable-xhdpi/banner.png`;
export const CONFIG = `${APP}/capacitor.config.json`;
export const GRADLE = `${APP}/android/app/build.gradle`;
export const LIVE_URL = "https://brycejmurrin.github.io/f1-game/";
/** Both Gradle wrappers in the repo (Fire TV and mobile/); each must pin its distribution's SHA-256. */
export const WRAPPERS = [`${APP}/android/gradle/wrapper/gradle-wrapper.properties`, "mobile/android/gradle/wrapper/gradle-wrapper.properties"];
/** build.gradle guards (#10465): [label, pattern] — each must stay in the Fire TV app's build.gradle. */
export const GRADLE_GUARDS = [
  ["signing guard (keystore vars)", /APEX_TV_KEYSTORE_PATH is set but/],
  ["signing guard (keystore file)", /file\(apexKeystorePath\)\.isFile\(\)/],
  ["signing guard (release task)", /needs APEX_TV_KEYSTORE_PATH/],
  ["version guard APEX_VERSION_CODE", /throw new GradleException\("APEX_VERSION_CODE/],
  ["version guard APEX_VERSION_NAME", /throw new GradleException\("APEX_VERSION_NAME/],
];

export const TV_WORKFLOW = ".github/workflows/android-tv.yml";
export const BUILD_WORKFLOW = ".github/workflows/android-build.yml";
const WRAPPER_VALIDATION = /^\s*uses: gradle\/actions\/wrapper-validation@[0-9a-f]{40} # v\d/m;
const UPLOAD_GATE = /if: github\.event_name == 'push' \|\| github\.event_name == 'workflow_dispatch'/;

/** Problems in the two Android workflows: SHA-pinned wrapper validation, and android-tv's APK upload event gate. */
function checkWorkflows(text, problems) {
  // Read each workflow once: text() records a missing file on every call (#11540 m3).
  const yml = Object.fromEntries([TV_WORKFLOW, BUILD_WORKFLOW].map((rel) => [rel, text(rel)]));
  for (const [rel, body] of Object.entries(yml)) {
    if (body && !WRAPPER_VALIDATION.test(body)) problems.push(`${rel}: no SHA-pinned gradle/actions/wrapper-validation step`);
  }
  const tv = yml[TV_WORKFLOW];
  const upload = tv.split(/\n(?=\s*- )/).find((step) => step.includes("actions/upload-artifact@"));
  if (tv && upload && !UPLOAD_GATE.test(upload)) problems.push(`${TV_WORKFLOW}: the APK upload step needs the push/workflow_dispatch event gate`);
}

/** A config path that stays inside its directory: relative, no `..` segment, no drive or scheme. */
export function safeRelPath(p) {
  if (typeof p !== "string" || !p || p.startsWith("/") || p.startsWith("\\") || /^[A-Za-z]:|^[a-z]+:\/\//i.test(p)) return false;
  return !p.split(/[\\/]/).includes("..");
}

/** Width and height from a PNG's IHDR chunk, or null when the bytes are not a PNG. */
export function pngSize(buf) {
  if (!buf || buf.length < 24) return null;
  const sig = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  if (!sig.every((b, i) => buf[i] === b)) return null;
  if (buf.toString("latin1", 12, 16) !== "IHDR") return null;
  return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
}

function tag(xml, name) {
  const m = xml.match(new RegExp(`<${name}\\b[^>]*>`, "s"));
  return m ? m[0] : "";
}

function attr(el, name) {
  const m = el.match(new RegExp(`android:${name}\\s*=\\s*"([^"]*)"`));
  return m ? m[1] : null;
}

function feature(xml, name) {
  const els = xml.match(/<uses-feature\b[^>]*>/gs) || [];
  return els.find((el) => attr(el, "name") === name) || "";
}

/**
 * @param {(rel: string) => Buffer | null} read
 * @returns {string[]} problems, empty when the wrapper meets the TV contract
 */
export function checkFiretv(read) {
  const problems = [];
  const text = (rel) => {
    const b = read(rel);
    if (!b) problems.push(`${rel}: missing`);
    return b ? b.toString("utf8") : "";
  };

  const xml = text(MANIFEST);
  if (xml) {
    const app = tag(xml, "application");
    const act = tag(xml, "activity");
    if (!/<category\s+android:name="android\.intent\.category\.LEANBACK_LAUNCHER"\s*\/>/.test(xml)) {
      problems.push("manifest: no LEANBACK_LAUNCHER category (Fire TV will not list the app)");
    }
    if (attr(app, "banner") !== "@drawable/banner") problems.push('manifest: <application> needs android:banner="@drawable/banner"');
    if (attr(app, "hardwareAccelerated") !== "true") problems.push('manifest: <application> needs android:hardwareAccelerated="true" (WebGL)');
    if (attr(act, "screenOrientation") !== "landscape") problems.push('manifest: <activity> needs android:screenOrientation="landscape"');
    const touch = feature(xml, "android.hardware.touchscreen");
    if (attr(touch, "required") !== "false") problems.push("manifest: android.hardware.touchscreen must be required=false");
    const leanback = feature(xml, "android.software.leanback");
    if (attr(leanback, "required") !== "false") problems.push("manifest: android.software.leanback must be declared required=false");
    if (/android\.permission\.CAMERA/.test(xml)) problems.push("manifest: CAMERA is a phone permission; the TV wrapper must not request it");
    if (attr(app, "usesCleartextTraffic") !== "false") problems.push('manifest: usesCleartextTraffic must be "false"');
    if (attr(app, "allowBackup") !== "false") problems.push('manifest: <application> needs android:allowBackup="false"');
    if (/android:debuggable\s*=/.test(xml)) problems.push("manifest: android:debuggable must not be set (the build type decides it)");
  }

  for (const rel of WRAPPERS) {
    const props = text(rel);
    if (props && !/^distributionSha256Sum=[0-9a-f]{64}\s*$/m.test(props)) {
      problems.push(`${rel}: distributionSha256Sum (64 hex, from services.gradle.org .sha256) is missing`);
    }
  }
  checkWorkflows(text, problems);

  const banner = read(BANNER);
  if (!banner) problems.push(`${BANNER}: missing`);
  else {
    const size = pngSize(banner);
    if (!size) problems.push(`${BANNER}: not a PNG`);
    else if (size.width !== 320 || size.height !== 180) problems.push(`${BANNER}: ${size.width}x${size.height}, Fire TV needs 320x180`);
  }

  const raw = text(CONFIG);
  if (raw) {
    let cfg = null;
    try { cfg = JSON.parse(raw); } catch (e) { problems.push(`${CONFIG}: not JSON (${e.message})`); }
    if (cfg) {
      const server = cfg.server || {};
      if (server.url !== LIVE_URL) problems.push(`${CONFIG}: server.url must be ${LIVE_URL} (the installed app follows deploys)`);
      if (server.cleartext) problems.push(`${CONFIG}: server.cleartext must stay off`);
      const webDir = cfg.webDir || "www";
      const webDirOk = safeRelPath(webDir);
      if (!webDirOk) problems.push(`${CONFIG}: webDir ${webDir} must be a relative path with no '..' segment`);
      if (!server.errorPath) problems.push(`${CONFIG}: server.errorPath (the offline page) is missing`);
      else if (!safeRelPath(server.errorPath)) problems.push(`${CONFIG}: errorPath ${server.errorPath} must be a relative path with no '..' segment`);
      else if (webDirOk && !read(`${APP}/${webDir}/${server.errorPath}`)) problems.push(`${CONFIG}: errorPath ${server.errorPath} is not in ${webDir}/`);
      if (cfg.android && cfg.android.webContentsDebuggingEnabled) problems.push(`${CONFIG}: webContentsDebuggingEnabled must not be committed true`);
      const gradle = text(GRADLE);
      if (!cfg.appId) problems.push(`${CONFIG}: appId missing (build.gradle applicationId must match it)`);
      else if (gradle && !gradle.includes(`applicationId "${cfg.appId}"`)) problems.push(`${GRADLE}: applicationId differs from ${CONFIG} appId ${cfg.appId}`);
      if (gradle) for (const [label, re] of GRADLE_GUARDS) if (!re.test(gradle)) problems.push(`${GRADLE}: ${label} is missing`);
      if (cfg.appId === "io.github.brycejmurrin.apex26") problems.push(`${CONFIG}: appId must differ from the phone app (mobile/)`);
    }
  }
  return problems;
}

export function fsReader(root) {
  return (rel) => {
    const p = join(root, rel);
    return existsSync(p) ? readFileSync(p) : null;
  };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const argv = process.argv.slice(2);
  exitIfHelp(argv, "Usage: node tools/android/check-firetv.mjs [--json]\nChecks apps/firetv/ against the Fire TV contract; exit 1 on any problem.\n--help prints this and exits 0.");
  const root = fileURLToPath(new URL("../..", import.meta.url));
  const problems = checkFiretv(fsReader(root));
  if (argv.includes("--json")) console.log(JSON.stringify({ ok: problems.length === 0, problems }));
  else if (problems.length) for (const p of problems) console.log(`FAIL ${p}`);
  else console.log("ok apps/firetv: LEANBACK launcher, 320x180 banner, touchscreen optional, landscape, live URL");
  process.exit(problems.length ? 1 : 0);
}
