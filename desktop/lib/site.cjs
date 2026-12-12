"use strict";
const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

/** The commit a staged tree was stamped from (`<meta name="apex-sha">`), or null. */
function stagedSha(dir) {
  try {
    const m = fs.readFileSync(path.join(dir, "index.html"), "utf8").match(/<meta\s+name="apex-sha"\s+content="([0-9a-f]{40})"/);
    return m ? m[1] : null;
  } catch (_) { return null; }   // no index.html: not a staged tree
}

/** `git rev-parse HEAD` of `repoRoot`, or null when git cannot say. */
function repoHead(repoRoot) {
  const r = spawnSync("git", ["rev-parse", "HEAD"], { cwd: repoRoot, encoding: "utf8" });
  return r.status === 0 ? r.stdout.trim() : null;
}

/**
 * A REUSED staged tree must be this commit's (2026-10-10, R3-ARCHITECTURE-11):
 * `artifacts/` is every tool's regenerable-output dir, so a tree found there
 * may be any earlier stage. True only when its apex-sha equals `head`.
 */
function isCurrentStage(dir, head) {
  return !!head && stagedSha(dir) === head;
}

// Record beside the cache so the receipt never ships. The index identity binds
// it to this staging run: replacing or restamping the tree changes the index.
function stageReceipt(dir, head) {
  const { dev, ino, ctimeNs } = fs.statSync(path.join(dir, "index.html"), { bigint: true });
  return `${head} ${dev} ${ino} ${ctimeNs}\n`;
}

function recordCleanStage(dir, head) {
  if (isCurrentStage(dir, head)) {
    fs.writeFileSync(`${dir}.clean-stage`, stageReceipt(dir, head));
  }
}

function isReusableStage(dir, head) {
  if (!isCurrentStage(dir, head)) return false;
  try {
    return fs.readFileSync(`${dir}.clean-stage`, "utf8") === stageReceipt(dir, head);
  } catch (_) {
    return false;
  }
}

/**
 * Staged site for extraResources → resources/site.
 * Default is desktop/dist-site (npm run stage). Override with APEX_SITE_DIR.
 * Default dist-site must be stamped from HEAD; restage stale trees.
 * If dist-site is missing, artifacts/site needs a clean staging receipt at HEAD.
 * Neither usable: throws (code UNSTAGED) rather than name a tree with no stage.
 */
const UNSTAGED = "APEX_SITE_UNSTAGED";

function resolveSiteDir(desktopRoot, opts = {}) {
  if (process.env.APEX_SITE_DIR) {
    return path.resolve(process.env.APEX_SITE_DIR);
  }
  const distSite = path.join(desktopRoot, "dist-site");
  const artifacts = path.join(desktopRoot, "..", "artifacts", "site");
  const head = opts.head !== undefined ? opts.head : repoHead(path.join(desktopRoot, ".."));
  if (fs.existsSync(path.join(distSite, "version.json"))) {
    if (!isCurrentStage(distSite, head)) throw new Error("desktop prebuild: stale dist-site — run: npm run stage");
    return distSite;
  }
  if (fs.existsSync(path.join(artifacts, "version.json"))) {
    if (isReusableStage(artifacts, head)) return artifacts;
  }
  const err = new Error(
    `desktop prebuild: no staged site — ${distSite} has no version.json and ${artifacts} is not a clean stage of HEAD — run: npm run stage`,
  );
  err.code = UNSTAGED;
  throw err;
}

/**
 * Path electron-builder extraResources.from should use (absolute or project-relative).
 * An unstaged checkout still yields "dist-site" so the config stays loadable for its
 * shape tests; prebuild's resolveSiteDir + assertStagedSite refuse to package it.
 */
function extraResourcesSiteFrom(desktopRoot) {
  if (process.env.APEX_SITE_DIR) return process.env.APEX_SITE_DIR;
  let abs;
  try {
    abs = resolveSiteDir(desktopRoot);
  } catch (err) {
    if (err.code === UNSTAGED) return "dist-site";
    throw err;
  }
  const distSite = path.join(desktopRoot, "dist-site");
  if (path.resolve(abs) === path.resolve(distSite)) return "dist-site";
  return abs;
}

function assertStagedSite(dir) {
  const versionPath = path.join(dir, "version.json");
  if (!fs.existsSync(versionPath)) {
    throw new Error(
      `desktop prebuild: staged site missing version.json at ${dir} — run: npm run stage`,
    );
  }
  const ver = JSON.parse(fs.readFileSync(versionPath, "utf8"));
  if (!Number.isInteger(ver.build) || ver.build < 1) {
    throw new Error(`desktop prebuild: invalid version.json build in ${versionPath}`);
  }
  if (!fs.existsSync(path.join(dir, "index.html"))) {
    throw new Error(`desktop prebuild: staged site missing index.html at ${dir}`);
  }
  return ver;
}

module.exports = {
  resolveSiteDir, extraResourcesSiteFrom, assertStagedSite, stagedSha, repoHead,
  isCurrentStage, isReusableStage, recordCleanStage, UNSTAGED,
};
