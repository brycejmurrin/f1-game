/* vendor-three.test.mjs — `tools/gen/vendor-three.mjs --check` on stub vendor trees (#11447).
 *
 * The checker compared only the files MANIFEST.json names, so a file dropped by hand beside them shipped unseen, and
 * one shared `bad` counter meant a bad dir silenced the OK line of every good dir after it. Each case builds a stub
 * vendor/ in a temp dir and points the tool at it with APEX_VENDOR_DIR; the committed vendor/ is never touched.
 *
 * Run: node --test tests/unit/vendor-three.test.mjs   (< 1 s)
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { ROOT } from "../helpers/root.mjs";
import { cleanEnv } from "../helpers/clean-env.mjs";
import { mkTmpDir } from "../helpers/tmp-dir.mjs";

const TOOL = path.join(ROOT, "tools", "gen", "vendor-three.mjs");
const sha256 = (s) => createHash("sha256").update(s).digest("hex");

/** One vendor/three-<ver>/ with a MANIFEST.json that matches its files. */
function stubDir(vendor, version, files = { "three.core.min.js": "core();", "addons/inspector/Inspector.js": "insp();" }) {
  const dir = path.join(vendor, `three-${version}`);
  const manifest = { three: version, terser: "0.0.0", patches: [], files: {} };
  for (const [rel, body] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
    fs.writeFileSync(path.join(dir, rel), body);
    manifest.files[rel] = { sha256: sha256(body), bytes: Buffer.byteLength(body) };
  }
  fs.writeFileSync(path.join(dir, "MANIFEST.json"), JSON.stringify(manifest));
  fs.writeFileSync(path.join(dir, "PATCHES.md"), "# hand-written\n");
  return dir;
}

function check(vendor) {
  return spawnSync(process.execPath, [TOOL, "--check"], {
    encoding: "utf8", env: { ...cleanEnv(), APEX_VENDOR_DIR: vendor },
  });
}

/** The `<dir>[/<file>]` each output line names, in order: `[vendor-three] three-0.1.0/x.js: …` → "three-0.1.0/x.js". */
const named = (out) => out.split("\n").filter(Boolean).map((l) => l.replace(/^\[vendor-three\] /, "").split(":")[0]);
/** The OK lines: dir → file count. */
const okDirs = (out) => Object.fromEntries(out.split("\n").filter(Boolean)
  .map((l) => l.replace(/^\[vendor-three\] /, "").split(" "))
  .filter((w) => w[2] === "files" && w[3] === "match").map((w) => [w[0].replace(/:$/, ""), Number(w[1])]));

function withVendor(fn) {
  const vendor = mkTmpDir("apex-vendor-three-");
  try { fn(vendor); } finally { fs.rmSync(vendor, { recursive: true, force: true }); }
}

test("a stub tree that matches its manifest passes (MANIFEST.json and PATCHES.md are not drops)", () => withVendor((vendor) => {
  stubDir(vendor, "0.1.0");
  const r = check(vendor);
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(okDirs(r.stdout), { "three-0.1.0": 2 });
}));

test("a file on disk but absent from MANIFEST.json exits 1 naming it", () => withVendor((vendor) => {
  const dir = stubDir(vendor, "0.1.0");
  fs.writeFileSync(path.join(dir, "addons", "inspector", "Extra.js"), "dropped by hand");
  const r = check(vendor);
  assert.equal(r.status, 1, r.stdout);
  assert.deepEqual(named(r.stderr), ["three-0.1.0/addons/inspector/Extra.js"], "the error names the dropped file, and only it");
  assert.deepEqual(okDirs(r.stdout), {}, "a dir with a drop must not print its OK line");
}));

test("a bad dir does not silence a later good dir's OK line", () => withVendor((vendor) => {
  const bad = stubDir(vendor, "0.1.0");
  fs.writeFileSync(path.join(bad, "three.core.min.js"), "edited();");
  stubDir(vendor, "0.2.0");
  const r = check(vendor);
  assert.equal(r.status, 1);
  assert.deepEqual(named(r.stderr), ["three-0.1.0/three.core.min.js"]);
  assert.deepEqual(okDirs(r.stdout), { "three-0.2.0": 2 });
}));
