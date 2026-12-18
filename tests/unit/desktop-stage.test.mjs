/* desktop-stage.test.mjs — stage.mjs produces a complete site folder and
 * desktop version derives from version.json.
 *
 * Run: node --test tests/unit/desktop-stage.test.mjs
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { STAGE_DIRS, STAGE_ROOT_FILES } from "../../tools/desktop/stage-files.mjs";
import {
  assertStageDest,
  desktopVersionFromBuild,
  stageSite,
  stampStaged,
} from "../../tools/desktop/stage.mjs";
import { mkTmpDir } from "../helpers/tmp-dir.mjs";
import { ROOT } from "../helpers/root.mjs";


test("desktopVersionFromBuild maps version.json build → <apexVersion>.<build>", () => {
  assert.equal(desktopVersionFromBuild(1695, "1.0"), "1.0.1695");
  assert.equal(desktopVersionFromBuild(1, "1.0"), "1.0.1");
  assert.throws(() => desktopVersionFromBuild(0));
  assert.throws(() => desktopVersionFromBuild("x"));
});

test("stageSite copies every allow-listed root file and directory", () => {
  const dest = mkTmpDir("apex-stage-");
  try {
    stageSite(dest, { root: ROOT });
    for (const f of STAGE_ROOT_FILES) {
      assert.ok(fs.existsSync(path.join(dest, f)), `missing staged file ${f}`);
    }
    for (const d of STAGE_DIRS) {
      assert.ok(fs.statSync(path.join(dest, d)).isDirectory(), `missing staged dir ${d}/`);
    }
    // Must not drag the whole repo (tests/, tools/, node_modules/).
    assert.ok(!fs.existsSync(path.join(dest, "tests")));
    assert.ok(!fs.existsSync(path.join(dest, "tools")));
    assert.ok(!fs.existsSync(path.join(dest, "node_modules")));
    assert.ok(!fs.existsSync(path.join(dest, "desktop")));
    // Symlinks (e.g. docs pointers under staged trees) must be dereferenced
    // so a packaged Electron app does not see dangling links.
    const stageSrc = fs.readFileSync(path.join(ROOT, "tools/desktop/stage.mjs"), "utf8");
    assert.match(stageSrc, /cpSync\([\s\S]*dereference:\s*true/);
  } finally {
    fs.rmSync(dest, { recursive: true, force: true });
  }
});

test("stampStaged rewrites ?v=dev tags to content hashes", () => {
  const dest = mkTmpDir("apex-stamp-");
  try {
    stageSite(dest, { root: ROOT });
    const before = fs.readFileSync(path.join(dest, "index.html"), "utf8");
    assert.match(before, /\?v=dev/);
    // An explicit build: the default (2000 + rev-list count) refuses a shallow clone (deploy-staging-build).
    const build = stampStaged(dest, { at: 4242 });
    assert.equal(build, 4242);
    const after = fs.readFileSync(path.join(dest, "index.html"), "utf8");
    assert.doesNotMatch(after, /\?v=dev/);
    assert.match(after, /\?v=[a-f0-9]{12}/);
    const preview = fs.readFileSync(path.join(dest, "cockpit-view.html"), "utf8");
    assert.doesNotMatch(preview, /\?v=dev/);
    assert.match(preview, /src="js\/camera\/cockpit-preview\.js\?v=[a-f0-9]{12}"/,
      "the public iframe must ship with the same content-hash policy as the game");
  } finally {
    fs.rmSync(dest, { recursive: true, force: true });
  }
});


test("default desktop stages must match HEAD while explicit overrides stay intentional", () => {
  const { resolveSiteDir, recordCleanStage } = createRequire(import.meta.url)("../../desktop/lib/site.cjs");
  const tmp = mkTmpDir("apex-site-freshness-");
  const desktop = path.join(tmp, "desktop");
  const dist = path.join(desktop, "dist-site");
  const head = "a".repeat(40);
  const prior = process.env.APEX_SITE_DIR;
  delete process.env.APEX_SITE_DIR;
  try {
    // No version.json anywhere (no dist-site, no artifacts/site): refused, never a bare dist-site path.
    assert.throws(() => resolveSiteDir(desktop, { head }),
      (e) => e.code === "APEX_SITE_UNSTAGED" && /no staged site.*npm run stage/.test(e.message));
    fs.mkdirSync(dist, { recursive: true });
    fs.writeFileSync(path.join(dist, "index.html"), `<meta name="apex-sha" content="${head}">`);
    assert.throws(() => resolveSiteDir(desktop, { head }), /no staged site/, "a dist-site without version.json is unstaged");
    const { extraResourcesSiteFrom } = createRequire(import.meta.url)("../../desktop/lib/site.cjs");
    assert.equal(extraResourcesSiteFrom(desktop), "dist-site", "the builder config stays loadable unstaged");
    fs.writeFileSync(path.join(dist, "version.json"), '{"build":321}');
    for (const stamp of ["", "b".repeat(40)]) {
      fs.writeFileSync(path.join(dist, "index.html"), `<meta name="apex-sha" content="${stamp}">`);
      assert.throws(() => resolveSiteDir(desktop, { head }), /stale dist-site.*npm run stage/);
    }
    fs.writeFileSync(path.join(dist, "index.html"), `<meta name="apex-sha" content="${head}">`);
    recordCleanStage(dist, head);
    assert.equal(resolveSiteDir(desktop, { head }), dist);
    fs.mkdirSync(path.join(dist, "js"), { recursive: true });
    fs.writeFileSync(path.join(dist, "js", "game.js"), "// tampered\n");
    assert.throws(() => resolveSiteDir(desktop, { head }), /stale dist-site.*npm run stage/,
      "dist-site after receipt must match the staged tree digest");
    process.env.APEX_SITE_DIR = dist;
    assert.equal(resolveSiteDir(desktop, { head: "b".repeat(40) }), dist);
  } finally {
    if (prior === undefined) delete process.env.APEX_SITE_DIR;
    else process.env.APEX_SITE_DIR = prior;
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});


test("stage destination guards resolve symlink parents before replacing source trees", () => {
  fs.mkdirSync(path.join(ROOT, "scratch"), { recursive: true });
  const fixture = fs.mkdtempSync(path.join(ROOT, "scratch/stage-guard-"));
  const root = path.join(fixture, "repo");
  const source = path.join(root, "js");
  const alias = path.join(fixture, "source-alias");
  fs.mkdirSync(source, { recursive: true });
  fs.symlinkSync(source, alias, "dir");
  const previous = path.join(source, "prior-stage");
  fs.mkdirSync(previous);
  fs.writeFileSync(path.join(previous, "index.html"), "keep source");
  fs.writeFileSync(path.join(previous, "version.json"), "{}");
  try {
    assert.throws(() => stageSite(path.join(alias, "prior-stage"), { root }), /refusing --out.*inside js/);
    assert.equal(fs.readFileSync(path.join(previous, "index.html"), "utf8"), "keep source");
    assert.throws(() => assertStageDest(path.join(alias, "not-created", "site"), root), /refusing --out.*inside js/);
    fs.symlinkSync(root, path.join(fixture, "repo-alias"), "dir");
    assert.throws(() => assertStageDest(path.join(fixture, "repo-alias"), root), /checkout/);
  } finally { fs.rmSync(fixture, { recursive: true, force: true }); }
});

test("missing stage inputs leave a previous stage intact", () => {
  fs.mkdirSync(path.join(ROOT, "scratch"), { recursive: true });
  const fixture = fs.mkdtempSync(path.join(ROOT, "scratch/stage-input-"));
  const root = path.join(fixture, "repo"), dest = path.join(fixture, "site");
  fs.mkdirSync(root); fs.mkdirSync(dest);
  for (const name of STAGE_ROOT_FILES) fs.writeFileSync(path.join(root, name), "{}");
  for (const name of STAGE_DIRS) {
    if (name !== "locales") fs.mkdirSync(path.join(root, name));
  }
  fs.writeFileSync(path.join(dest, "index.html"), "previous complete site");
  fs.writeFileSync(path.join(dest, "version.json"), "{}");
  try {
    assert.throws(() => stageSite(dest, { root }), /missing directory locales/);
    assert.equal(fs.readFileSync(path.join(dest, "index.html"), "utf8"), "previous complete site");
    assert.equal(fs.readdirSync(dest).length, 2);
  } finally { fs.rmSync(fixture, { recursive: true, force: true }); }
});

test("a rejected stamp leaves a previous desktop stage intact", (t) => {
  const dest = mkTmpDir("stage-stamp-refused-");
  t.after(() => fs.rmSync(dest, { recursive: true, force: true }));
  const sha = "a".repeat(40);
  const previous = {
    "index.html": `<meta name="apex-sha" content="${sha}">`,
    "version.json": '{"build":4242}',
  };
  for (const [name, bytes] of Object.entries(previous)) fs.writeFileSync(path.join(dest, name), bytes);

  const result = spawnSync(process.execPath, ["tools/desktop/stage.mjs", "--out", dest, "--no-minify",
    "--stamp", "--at", "0", "--sha", sha], { cwd: ROOT, encoding: "utf8" });
  assert.equal(result.status, 1, result.stderr);
  assert.match(result.stderr, /refuse to stamp with non-positive build 0/);
  for (const [name, bytes] of Object.entries(previous)) {
    assert.ok(fs.readFileSync(path.join(dest, name), "utf8") === bytes, `${name} was replaced`);
  }
});
