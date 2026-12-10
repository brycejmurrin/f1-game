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
  }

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
      if (!server.errorPath) problems.push(`${CONFIG}: server.errorPath (the offline page) is missing`);
      else if (!read(`${APP}/${cfg.webDir || "www"}/${server.errorPath}`)) problems.push(`${CONFIG}: errorPath ${server.errorPath} is not in ${cfg.webDir || "www"}/`);
      if (cfg.android && cfg.android.webContentsDebuggingEnabled) problems.push(`${CONFIG}: webContentsDebuggingEnabled must not be committed true`);
      const gradle = text(GRADLE);
      if (gradle && !gradle.includes(`applicationId "${cfg.appId}"`)) problems.push(`${GRADLE}: applicationId differs from ${CONFIG} appId ${cfg.appId}`);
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
