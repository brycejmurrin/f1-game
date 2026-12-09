#!/usr/bin/env node
/**
 * Guard the staged site, write notices, stamp desktop version and provenance before pack.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";
import { writeNotices } from "./notices.mjs";
import { spawnSync } from "node:child_process";

const require = createRequire(import.meta.url);
const { resolveSiteDir, assertStagedSite, stagedSha, repoHead } = require("../lib/site.cjs");

const HERE = path.dirname(fileURLToPath(import.meta.url));
const DESKTOP = path.resolve(HERE, "..");
const ROOT = path.resolve(DESKTOP, "..");

function gitValue(args) {
  const result = spawnSync("git", args, { cwd: ROOT, encoding: "utf8" });
  return result.status === 0 ? result.stdout.trim() : null;
}

function sourceRef(sourceSha) {
  const ref = process.env.GITHUB_REF;
  // Preserve the triggering ref on a detached Actions checkout. Tags may have
  // their own object IDs, so also check the ref's peeled commit.
  if (ref?.startsWith("refs/") && (process.env.GITHUB_SHA === sourceSha ||
      gitValue(["rev-parse", "--verify", "--end-of-options", `${ref}^{commit}`]) === sourceSha)) {
    return ref;
  }
  // An overridden stage can come from a different checkout. Do not attribute
  // it to this checkout's branch unless that branch names the staged commit.
  return repoHead(ROOT) === sourceSha ? gitValue(["symbolic-ref", "--quiet", "HEAD"]) : null;
}

function main() {
  const site = resolveSiteDir(DESKTOP);
  const ver = assertStagedSite(site);
  const sourceSha = stagedSha(site);
  if (!sourceSha) {
    throw new Error(`desktop prebuild: staged site missing a full apex-sha at ${site} — run: npm run stage`);
  }
  const notices = writeNotices();
  const stamp = spawnSync(process.execPath, [path.join(HERE, "set-version.mjs")], {
    cwd: DESKTOP,
    encoding: "utf8",
  });
  if (stamp.status !== 0) {
    throw new Error(`set-version failed:\n${stamp.stderr || stamp.stdout}`);
  }
  const stampResult = stamp.stdout.trim();
  const { version: appVersion } = JSON.parse(stampResult);
  const provenance = path.join(ROOT, "artifacts", "APEX-BUILD-PROVENANCE.json");
  fs.mkdirSync(path.dirname(provenance), { recursive: true });
  fs.writeFileSync(provenance, JSON.stringify({
    schemaVersion: 1,
    sourceSha,
    sourceRef: sourceRef(sourceSha),
    appVersion,
    build: ver.build,
  }, null, 2) + "\n");
  console.log(JSON.stringify({
    ok: true,
    site,
    build: ver.build,
    notices,
    version: stampResult,
    provenance,
  }));
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) main();
