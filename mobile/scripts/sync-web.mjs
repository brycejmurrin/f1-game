#!/usr/bin/env node
/**
 * Copy the stamped staged site into mobile/www, then `npx cap sync android`.
 *
 * Reuses tools/desktop/stage.mjs (the Electron/Pages stager) — do not add a
 * second allow-list. A fresh stage calls stageSiteMinified, the same function
 * the Pages deploy's `stage.mjs --out _site` runs (terser-minified js/; a
 * missing terser follows tools/desktop/minify.mjs unminifiedPolicy), then
 * stampStaged. Unstamped `?v=dev` shells are refused unless --dev.
 * A ship-sync merge alone may not start draft CI (paths-ignore); keep this
 * script among the non-docs paths that force a synchronize gate.
 */
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";
import { stageSiteMinified, stampStaged } from "../../tools/desktop/stage.mjs";
import { writeNotices } from "../../desktop/scripts/notices.mjs";

const { isReusableStage, recordCleanStage, repoHead } = createRequire(import.meta.url)("../../desktop/lib/site.cjs");

const HERE = path.dirname(fileURLToPath(import.meta.url));
const MOBILE = path.resolve(HERE, "..");
const ROOT = path.resolve(MOBILE, "..");
const WWW = path.join(MOBILE, "www");

const argv = process.argv.slice(2);
const flag = (name) => argv.includes(name);
const opt = (name) => {
  const i = argv.indexOf(name);
  return i >= 0 ? argv[i + 1] : null;
};

function hasDevTags(indexHtml) {
  return /\?v=dev\b/.test(indexHtml);
}

function copyTree(src, dest) {
  const source = fs.realpathSync(src);
  const target = fs.existsSync(dest) ? fs.realpathSync(dest)
    : path.join(fs.realpathSync(path.dirname(dest)), path.basename(dest));
  const contains = (base, child) => {
    const rel = path.relative(base, child);
    return !rel || (rel !== ".." && !rel.startsWith(".." + path.sep) && !path.isAbsolute(rel));
  };
  if (contains(source, target) || contains(target, source)) {
    throw new Error("sync-web: destination must not overlap the source tree");
  }
  // Finish the expensive/fallible copy before discarding the previous build.
  const temporary = fs.mkdtempSync(path.join(path.dirname(dest), ".sync-web-"));
  const staged = path.join(temporary, "site");
  try {
    fs.cpSync(src, staged, { recursive: true, dereference: true });
    fs.rmSync(dest, { recursive: true, force: true });
    fs.renameSync(staged, dest);
  } finally { fs.rmSync(temporary, { recursive: true, force: true }); }
}

function copyIsolated(src, dest) {
  // Resolve the existing parent to catch paths routed back into src by symlinks.
  // Custom destinations are always NEW: never recursively delete caller paths.
  const target = path.join(fs.realpathSync(path.dirname(dest)), path.basename(dest));
  const relative = path.relative(fs.realpathSync(src), target);
  if (!relative || (relative !== ".." && !relative.startsWith(".." + path.sep) && !path.isAbsolute(relative))) {
    throw new Error("sync-web: --out must not overlap the source tree");
  }
  fs.mkdirSync(target);   // exclusive reservation: EEXIST preserves any existing destination
  try {
    for (const entry of fs.readdirSync(src)) {
      fs.cpSync(path.join(src, entry), path.join(target, entry), { recursive: true, dereference: true, force: false, errorOnExist: true });
    }
  } catch (error) {
    fs.rmSync(target, { recursive: true, force: true });
    throw error;
  }
}

function cleanHead(root, { clean, head }) {
  if (clean === undefined) {
    const status = spawnSync("git", ["status", "--porcelain", "--untracked-files=normal"], { cwd: root, encoding: "utf8" });
    clean = status.status === 0 && !status.stdout.trim();
  }
  return clean ? (head === undefined ? repoHead(root) : head) : null;
}

/**
 * The staged tree to package. An explicit --src is the caller's word. Without
 * one, reuse requires the checkout and the producer to be clean at the same
 * HEAD. A same-SHA shell alone can be a preview of uncommitted files.
 * @param {{ root?: string, explicit?: string|null, head?: string|null, clean?: boolean }} [o]
 */
function resolveSrc(o = {}) {
  const root = o.root || ROOT;
  const explicit = o.explicit !== undefined ? o.explicit : opt("--src");
  if (explicit) {
    const abs = path.isAbsolute(explicit) ? explicit : path.join(root, explicit);
    if (!fs.existsSync(path.join(abs, "index.html"))) {
      throw new Error(`sync-web: --src has no index.html (${abs})`);
    }
    return abs;
  }
  const head = cleanHead(root, o);
  if (!head) return null;
  for (const dir of [path.join(root, "artifacts", "site"), path.join(root, "_site")]) {
    if (isReusableStage(dir, head)) return dir;
  }
  return null;
}

/**
 * @param {{ root?: string, explicit?: string|null, head?: string|null, clean?: boolean, dev?: boolean,
 *   stage?: typeof stageSiteMinified, stamp?: typeof stampStaged }} [o]  test seams; the CLI passes none
 * @returns {Promise<string>}
 */
async function prepareSrc(o = {}) {
  const root = o.root || ROOT;
  const dev = o.dev !== undefined ? o.dev : flag("--dev");
  let src = resolveSrc(o);
  if (!src) {
    const artifacts = path.join(root, "artifacts", "site");
    const head = dev ? null : cleanHead(root, o);
    fs.mkdirSync(path.dirname(artifacts), { recursive: true });
    await (o.stage || stageSiteMinified)(artifacts, { root });
    if (!dev) (o.stamp || stampStaged)(artifacts, { root });
    if (head && head === cleanHead(root, o)) recordCleanStage(artifacts, head);
    src = artifacts;
  }
  const html = fs.readFileSync(path.join(src, "index.html"), "utf8");
  if (hasDevTags(html) && !dev) {
    throw new Error(
      "sync-web: refused unstamped ?v=dev shell (run with --dev for a local serve copy, or stamp via tools/desktop/stage.mjs --stamp)",
    );
  }
  return src;
}

/** The third-party notices ship inside the app, as desktop/electron-builder.config.cjs does for Electron. */
function writeAppNotices(www, root = ROOT) {
  return writeNotices(root, path.join(www, "THIRD-PARTY-NOTICES.txt"));
}

function capSync() {
  const r = spawnSync("npx", ["cap", "sync", "android"], {
    cwd: MOBILE,
    encoding: "utf8",
    env: process.env,
  });
  if (r.status !== 0) {
    throw new Error(`cap sync android failed:\n${r.stderr || r.stdout || `exit ${r.status}`}`);
  }
  return r.stdout;
}

function usage() {
  console.log(`usage: node mobile/scripts/sync-web.mjs [--dev] [--src DIR] [--skip-sync] [--out DIR]
  copies a stamped staged site into mobile/www (Capacitor webDir)
  --dev        allow remaining ?v=dev cache tags
  --src DIR    use this staged folder (default: reuse a clean stage at the current clean HEAD, or stage fresh)
  --out DIR    copy to a new isolated destination with an existing parent (requires --skip-sync)
  --skip-sync  copy only; do not run npx cap sync android`);
}

async function main() {
  if (flag("--help") || flag("-h")) {
    usage();
    process.exit(0);
  }
  const out = opt("--out");
  if (flag("--out") && (!out || out.startsWith("--") || !flag("--skip-sync"))) {
    throw new Error("sync-web: --out requires a directory and --skip-sync (Capacitor uses mobile/www)");
  }
  const www = out ? path.resolve(ROOT, out) : WWW;
  const src = await prepareSrc();
  if (out) copyIsolated(src, www);
  else copyTree(src, www);
  writeAppNotices(www);
  let syncOut = null;
  if (!flag("--skip-sync")) syncOut = capSync();
  const html = fs.readFileSync(path.join(www, "index.html"), "utf8");
  console.log(JSON.stringify({
    ok: true,
    src,
    www,
    stamped: !hasDevTags(html),
    synced: !flag("--skip-sync"),
    cap: syncOut ? "ok" : null,
  }));
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  main().catch((e) => {
    console.error(e && e.message ? e.message : e);
    process.exit(1);
  });
}

export { copyIsolated, copyTree, prepareSrc, resolveSrc, writeAppNotices };
