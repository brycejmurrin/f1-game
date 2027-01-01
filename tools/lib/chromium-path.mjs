#!/usr/bin/env node
// @doc Derives the Chromium executable from playwright-core's browsers.json revision + the browsers root; run it to print.
// @skill playwright-probe
/**
 * chromium-path.mjs — ONE place that knows where Playwright's Chromium is.
 *
 *   node tools/lib/chromium-path.mjs          # print the path it resolves and why
 *   import { resolveChromium } from "./chromium-path.mjs";
 *
 * playwright.config.js and tools/lib/harness.mjs each used to pin a literal —
 * `/opt/pw-browsers/chromium-1194/chrome-linux/chrome`, and a stray
 * `/home/ubuntu/.cache/ms-playwright/chromium-1234/chrome-linux64/chrome` —
 * so every Playwright bump silently changed which browser the suite ran on
 * (or none: a pinned literal that no longer exists is `undefined`, and
 * Playwright then wants the revision its OWN browsers.json names, which the
 * sandbox may not have installed). The revision is READ here instead:
 *
 *   1. an explicit PW_CHROMIUM / CHROME wins, unchanged;
 *   2. `chromium-<rev>` where <rev> is playwright-core/browsers.json's chromium
 *      revision — the browser this Playwright expects — under each root;
 *   3. failing that, the NEWEST `chromium-*` under each root, so a sandbox whose
 *      preinstalled build lags the package (this container: chromium-1194 with
 *      playwright 1.63 → 1243) keeps working instead of failing to launch.
 *   4. the matching `chromium_headless_shell-<rev>` (then the newest). Playwright
 *      1.49+ can ship only that shell — `executablePath()` still names a full
 *      `chromium-<rev>` that was never unpacked, and every MCP status then
 *      reports "Chrome: (not found)" while `chromium.launch()` works.
 *   5. a system Chromium/Chrome executable on PATH or a conventional path.
 *
 * Roots: PLAYWRIGHT_BROWSERS_PATH, then ~/.cache/ms-playwright (Linux) and
 * ~/Library/Caches/ms-playwright (macOS), then /opt/pw-browsers (the sandbox's
 * root when the env var is not exported into the shell). Layouts cover every
 * archive Playwright unpacks: chrome-linux, chrome-linux64, chrome-mac,
 * chrome-mac-arm64, chrome-mac-x64 (`Chromium.app` or `Google Chrome for Testing.app`).
 *
 * Returns `undefined` when nothing is installed anywhere, which is the right
 * answer for a dev box that lets Playwright manage its own browser.
 */
import { accessSync, closeSync, constants, existsSync, openSync, readdirSync, readFileSync, readSync, statSync } from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { isMain } from "./is-main.mjs";

const require = createRequire(import.meta.url);
export const SYSTEM_CHROMIUM_PATHS = [
  "/opt/pw-browsers/chromium", "/opt/google/chrome/chrome", "/usr/lib/chromium/chromium",
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
];
const SYSTEM_CHROMIUM_COMMANDS = ["chromium", "chromium-browser", "google-chrome", "google-chrome-stable", "chrome"];

export function executableFile(file) {
  try { accessSync(file, constants.X_OK); return statSync(file).isFile(); }
  catch { return false; }
}

function nativeExecutable(file) {
  if (!executableFile(file)) return false;
  let fd;
  try {
    fd = openSync(file, "r");
    const header = Buffer.alloc(2);
    return readSync(fd, header, 0, 2, 0) === 2 && header.toString() !== "#!";
  } catch { return false; }
  finally { if (fd !== undefined) closeSync(fd); }
}

/** Inspect PATH and conventional locations without running a browser. */
export function systemChromium({ env = process.env, paths = SYSTEM_CHROMIUM_PATHS, nativeOnly = false } = {}) {
  const usable = nativeOnly ? nativeExecutable : executableFile;
  for (const dir of (env.PATH || "").split(path.delimiter).filter(Boolean)) {
    for (const name of SYSTEM_CHROMIUM_COMMANDS) {
      const exe = path.resolve(dir, name);
      if (usable(exe)) return { path: exe, source: `PATH:${name}` };
    }
  }
  for (const exe of paths) if (usable(exe)) return { path: exe, source: "system" };
  return undefined;
}

function writableAncestor(dir) {
  let current = path.resolve(dir);
  while (!existsSync(current)) {
    const parent = path.dirname(current);
    if (parent === current) return false;
    current = parent;
  }
  try { accessSync(current, constants.W_OK); return statSync(current).isDirectory(); }
  catch { return false; }
}

/** Select a cache that can be created/written, without mkdir or sudo. */
export function browserCacheResolution({ env = process.env, writable = writableAncestor } = {}) {
  const home = env.HOME || os.homedir();
  const configured = env.PLAYWRIGHT_BROWSERS_PATH || "/opt/pw-browsers";
  const candidates = [configured, "/opt/pw-browsers",
    path.join(env.XDG_CACHE_HOME || path.join(home, ".cache"), "ms-playwright")];
  const selected = candidates.filter(Boolean).find((dir) => writable(dir));
  return { configured, configuredWritable: writable(configured), selected: selected || null, fallback: !!selected && selected !== configured };
}
export const browserCachePath = (opts) => browserCacheResolution(opts).selected || undefined;

/** Executable paths relative to a `chromium-<rev>/` directory, in probe order. */
export const CHROMIUM_LAYOUTS = [
  "chrome-linux/chrome",
  "chrome-linux64/chrome",
  "chrome-mac/Chromium.app/Contents/MacOS/Chromium",
  "chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing",
  "chrome-mac-arm64/Chromium.app/Contents/MacOS/Chromium",
  "chrome-mac-x64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing",
];

/** Layouts under `chromium_headless_shell-<rev>/`, the browser Playwright
 *  actually launches when the full Chromium archive was not installed. */
export const HEADLESS_SHELL_LAYOUTS = [
  "chrome-headless-shell-linux64/chrome-headless-shell",
  "chrome-headless-shell-linux/chrome-headless-shell",
  "chrome-headless-shell-mac-arm64/chrome-headless-shell",
  "chrome-headless-shell-mac/chrome-headless-shell",
];

/** playwright-core/browsers.json's revision for `name`, or null when the package is absent. */
export function browsersJsonRevision(name = "chromium") {
  try {
    // browsers.json is not in playwright-core's `exports`; resolve the package
    // file that IS exported and read its sibling.
    const pkg = require.resolve("playwright-core/package.json");
    const doc = JSON.parse(readFileSync(path.join(path.dirname(pkg), "browsers.json"), "utf8"));
    const row = (doc.browsers || []).find((b) => b.name === name);
    return row ? String(row.revision) : null;
  } catch (_) {
    return null;
  }
}

/** The browser roots to probe, most specific first; only those that exist. */
export function browserRoots(env = process.env) {
  const home = env.HOME || os.homedir();
  const roots = [
    env.PLAYWRIGHT_BROWSERS_PATH,
    path.join(home, ".cache/ms-playwright"),
    path.join(home, "Library/Caches/ms-playwright"),
    "/opt/pw-browsers",
  ];
  const seen = new Set();
  return roots.filter((r) => r && !seen.has(r) && seen.add(r) && existsSync(r));
}

const revOf = (dir) => Number(dir.slice("chromium-".length));
const isRevDir = (dir) => /^chromium-\d+$/.test(dir);

function exeIn(root, dir, layouts = CHROMIUM_LAYOUTS) {
  for (const rel of layouts) {
    const exe = path.join(root, dir, rel);
    if (executableFile(exe)) return exe;
  }
  return undefined;
}

const shellRevOf = (dir) => Number(dir.slice("chromium_headless_shell-".length));
const isShellDir = (dir) => /^chromium_headless_shell-\d+$/.test(dir);

function resolveShell(roots, rev) {
  if (rev) {
    for (const root of roots) {
      const exe = exeIn(root, `chromium_headless_shell-${rev}`, HEADLESS_SHELL_LAYOUTS);
      if (exe) return { path: exe, source: `headless-shell:${rev} under ${root}` };
    }
  }
  for (const root of roots) {
    let dirs;
    try { dirs = readdirSync(root).filter(isShellDir).sort((a, b) => shellRevOf(b) - shellRevOf(a)); }
    catch (_) { continue; }
    for (const d of dirs) {
      const exe = exeIn(root, d, HEADLESS_SHELL_LAYOUTS);
      if (exe) return { path: exe, source: `headless-shell newest:${shellRevOf(d)} under ${root}` };
    }
  }
  return undefined;
}

/**
 * Resolve the Chromium executable. Returns `{ path, source }` — `source` says
 * which rung answered (`env:PW_CHROMIUM`, `browsers.json:<rev>`,
 * `newest:<rev>`, `PATH:<name>` or `system`).
 */
export function normalizeBrowserFlavor(flavor = "auto") {
  if (flavor === "full") return "chromium";
  if (flavor === "headless-shell") return "shell";
  if (!["auto", "chromium", "shell"].includes(flavor)) {
    throw new Error(`browserFlavor must be auto, chromium/full or shell/headless-shell, not ${flavor}`);
  }
  return flavor;
}

export function resolveChromium({ env = process.env, roots = browserRoots(env), systemPaths = SYSTEM_CHROMIUM_PATHS, browserFlavor = "auto", nativeOnly = false } = {}) {
  const flavor = normalizeBrowserFlavor(browserFlavor);
  for (const key of ["PW_CHROMIUM", "CHROME"]) {
    if (env[key] && (!nativeOnly || executableFile(env[key]))) return { path: env[key], source: `env:${key}` };
  }
  const shellRev = browsersJsonRevision("chromium-headless-shell") || browsersJsonRevision("chromium");
  if (flavor === "shell") return resolveShell(roots, shellRev);
  const rev = browsersJsonRevision("chromium");
  if (rev) {
    for (const root of roots) {
      const exe = exeIn(root, `chromium-${rev}`);
      if (exe) return { path: exe, source: `browsers.json:${rev} under ${root}` };
    }
  }
  for (const root of roots) {
    let dirs;
    try { dirs = readdirSync(root).filter(isRevDir).sort((a, b) => revOf(b) - revOf(a)); }
    catch (_) { continue; }
    for (const d of dirs) {
      const exe = exeIn(root, d);
      if (exe) return { path: exe, source: `newest:${revOf(d)} under ${root}${rev ? ` (browsers.json wants ${rev}, not installed)` : ""}` };
    }
  }
  if (flavor === "auto") {
    const shell = resolveShell(roots, shellRev);
    if (shell) return shell;
  }
  return systemChromium({ env, paths: systemPaths, nativeOnly });
}

/** The path alone — what launchOptions.executablePath takes. */
export const chromiumPath = (opts) => resolveChromium(opts)?.path;

/** FULL Playwright Chromium for the GPU tools (gpu-census, gpu-game-check): never the headless shell, which has
 *  no GPU process, and never a system Chrome off PATH (a CI runner's google-chrome is not the build under test).
 *  An explicit APEX_CHROMIUM wins; null lets the caller take `channel: "chromium"`. */
export function fullChromiumPath({ env = process.env, ...opts } = {}) {
  if (env.APEX_CHROMIUM && executableFile(env.APEX_CHROMIUM)) return env.APEX_CHROMIUM;
  const r = resolveChromium({ env, ...opts, browserFlavor: "chromium" });
  return r && !/^(PATH:|system$)/.test(r.source) ? r.path : null;
}

/** The one raw Playwright launch for the tools that do not go through harness.mjs's launchChromium (#9291 m1;
 *  tests/unit/chromium-launch-path.test.mjs pins every other `chromium.launch(` out of tools/ and tests/).
 *  `options` pass through UNCHANGED: each caller still picks its own executablePath (chromiumPath /
 *  fullChromiumPath / pickChromium) or channel and args. `userDataDir` selects launchPersistentContext. */
export function launchBrowser(browserType, options = {}, { userDataDir = null } = {}) {
  return userDataDir ? browserType.launchPersistentContext(userDataDir, options) : browserType.launch(options);
}

if (isMain(import.meta.url)) {
  const args = process.argv.slice(2);
  const nativeOnly = args.includes("--native");
  if (nativeOnly) args.splice(args.indexOf("--native"), 1);
  const flavorArg = args.find((a) => a.startsWith("--flavor="));
  const flag = args.find((a) => a !== flavorArg);
  if (["--help", "-h"].includes(flag)) {
    console.log("Usage: node tools/lib/chromium-path.mjs [--path|--cache-path] [--flavor=auto|chromium|shell] [--native]\nRead-only executable/cache discovery. --native skips system shell wrappers during automatic discovery.");
    process.exit(0);
  }
  if (args.length > (flavorArg ? 2 : 1) || (flag && !["--path", "--cache-path"].includes(flag))) {
    console.error("Unknown arguments; use --help"); process.exit(2);
  }
  if (flag === "--cache-path") {
    const cache = browserCachePath(); if (cache) console.log(cache); process.exit(cache ? 0 : 1);
  }
  let r;
  try { r = resolveChromium({ browserFlavor: flavorArg ? flavorArg.slice("--flavor=".length) : "auto", nativeOnly }); }
  catch (err) { console.error(err.message); process.exit(2); }
  if (flag === "--path") { if (r) console.log(r.path); process.exit(r ? 0 : 1); }
  console.log(`browsers.json chromium revision: ${browsersJsonRevision("chromium") || "(playwright-core not installed)"}`);
  console.log(`roots: ${browserRoots().join(", ") || "(none exist)"}`);
  console.log(r ? `chromium: ${r.path}\nvia:      ${r.source}` : "chromium: (none installed — Playwright's bundled default)");
  process.exit(r ? 0 : 1);
}
