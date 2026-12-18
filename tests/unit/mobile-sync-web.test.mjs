/* mobile-sync-web.test.mjs — sync-web refuses unstamped shells unless --dev,
 * and (with desktop/lib/site.cjs) reuses a stage only with clean HEAD provenance.
 *
 * Run: node --test tests/unit/mobile-sync-web.test.mjs
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { prepareSrc, resolveSrc, copyIsolated, copyTree } from "../../mobile/scripts/sync-web.mjs";
import { ROOT } from "../helpers/root.mjs";
const SCRIPT = path.join(ROOT, "mobile/scripts/sync-web.mjs");

function run(args, extra = {}) {
  return execFileSync(process.execPath, [SCRIPT, ...args], {
    cwd: ROOT,
    encoding: "utf8",
    ...extra,
  });
}

const { resolveSiteDir, stagedSha, recordCleanStage, isReusableStage } =
  createRequire(import.meta.url)("../../desktop/lib/site.cjs");

function fixture(t) {
  const tmp = path.join(ROOT, "artifacts", "tmp");
  fs.mkdirSync(tmp, { recursive: true });
  const root = fs.mkdtempSync(path.join(tmp, "mobile-sync-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const dir = path.join(root, "src"), www = path.join(root, "www");
  fs.mkdirSync(dir);
  return { dir, www, args: ["--src", dir, "--out", www, "--skip-sync"] };
}

test("sync-web refuses a ?v=dev index.html without --dev", (t) => {
  const { dir, www, args } = fixture(t);
  fs.writeFileSync(path.join(dir, "index.html"), '<script src="js/game.js?v=dev"></script>\n');
  assert.throws(
    () => run(args),
    /unstamped|\?v=dev/,
  );
  assert.equal(fs.existsSync(www), false, "refusal never creates the destination");
});

test("sync-web --dev copies an unstamped tree into an isolated destination without cap sync", (t) => {
  const { dir, www, args } = fixture(t);
  fs.writeFileSync(path.join(dir, "index.html"), '<html>?v=dev marker</html>\n');
  fs.writeFileSync(path.join(dir, "ok.txt"), "yes\n");
  const out = JSON.parse(run([...args, "--dev"]));
  assert.equal(out.ok, true);
  assert.equal(out.stamped, false);
  assert.equal(out.synced, false);
  assert.equal(out.www, www);
  assert.match(fs.readFileSync(path.join(www, "index.html"), "utf8"), /\?v=dev/);
  assert.ok(fs.existsSync(path.join(www, "ok.txt")));
});

test("sync-web copies a stamped (no ?v=dev) tree", (t) => {
  const { dir, www, args } = fixture(t);
  fs.writeFileSync(path.join(dir, "index.html"), '<script src="js/core/log.js?v=abc123def456"></script>\n');
  fs.mkdirSync(path.join(dir, "js", "core"), { recursive: true });
  fs.writeFileSync(path.join(dir, "js", "core", "log.js"), "nested script");
  const out = JSON.parse(run(args));
  assert.equal(out.ok, true);
  assert.equal(out.stamped, true);
  assert.equal(out.www, www);
  const html = fs.readFileSync(path.join(www, "index.html"), "utf8");
  assert.doesNotMatch(html, /\?v=dev/);
  assert.equal(fs.readFileSync(path.join(www, "js", "core", "log.js"), "utf8"), "nested script");
});

test("sync-web refuses a custom destination before staging unless sync is skipped", (t) => {
  const { dir, www } = fixture(t);
  fs.writeFileSync(path.join(dir, "index.html"), "stamped fixture\n");
  assert.throws(() => run(["--src", dir, "--out", www]), /--out requires a directory and --skip-sync/);
  assert.equal(fs.existsSync(www), false);
});

test("custom destinations cannot erase existing data or overlap the source", (t) => {
  const { dir, www } = fixture(t);
  const html = "stamped fixture\n";
  fs.writeFileSync(path.join(dir, "index.html"), html);
  fs.mkdirSync(www);
  fs.writeFileSync(path.join(www, "sentinel.txt"), "keep\n");
  const nested = path.join(dir, "copy");
  const alias = path.join(path.dirname(dir), "source-alias");
  fs.symlinkSync(dir, alias, "junction");
  for (const dest of [www, dir, path.dirname(dir), nested, path.join(alias, "copy")]) {
    assert.throws(() => run(["--src", dir, "--out", dest, "--skip-sync"]), /EEXIST|must not overlap/);
    assert.equal(fs.readFileSync(path.join(dir, "index.html"), "utf8"), html);
    assert.equal(fs.readFileSync(path.join(www, "sentinel.txt"), "utf8"), "keep\n");
    assert.equal(fs.existsSync(nested), false, "reject before creating an overlapping destination");
  }
});

test("failed isolated copy removes its partial output and can be retried", (t) => {
  const { dir, www } = fixture(t);
  fs.writeFileSync(path.join(dir, "index.html"), "current build");
  const cp = fs.cpSync;
  fs.cpSync = (_src, dest) => {
    fs.writeFileSync(dest, "partial copy");
    throw new Error("copy failed: EIO");
  };
  try { assert.throws(() => copyIsolated(dir, www), /EIO/); }
  finally { fs.cpSync = cp; }
  assert.equal(fs.existsSync(www), false);
  copyIsolated(dir, www);
  assert.equal(fs.readFileSync(path.join(www, "index.html"), "utf8"), "current build");
});

test("sync-web.mjs imports the shared desktop stager, not a second allow-list", () => {
  const src = fs.readFileSync(SCRIPT, "utf8");
  assert.match(src, /tools\/desktop\/stage\.mjs/);
  assert.match(src, /stampStaged/);
  // The same staging function the Pages deploy runs (stage.mjs CLI → stageSiteMinified),
  // not the unminified stageSite: the APK must carry the bytes Pages ships.
  assert.match(src, /import \{[^}]*\bstageSiteMinified\b[^}]*\} from "\.\.\/\.\.\/tools\/desktop\/stage\.mjs"/);
  assert.doesNotMatch(src, /import \{[^}]*\bstageSite\b[,\s}]/, "the unminified stageSite must not be the default stager");
});

/* R3-ARCHITECTURE-11 (2026-10-10). Without --src, sync-web used ANY index.html
 * in artifacts/site or _site, and the desktop resolver ANY artifacts/site — so
 * an APK or installer built from commit X could package an earlier stage.
 * A reused tree must carry the current apex-sha and a clean producer receipt. */
const HEAD = "1111111111111111111111111111111111111111";
const OLD = "2222222222222222222222222222222222222222";
function stagedTree(dir, sha) {
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, "index.html"),
    `<meta name="apex-build" content="2400">\n${sha ? `<meta name="apex-sha" content="${sha}">\n` : ""}<script src="js/game.js?v=abc123def456"></script>\n`);
  fs.writeFileSync(path.join(dir, "version.json"), `{ "build": 2400 }\n`);
}
function fakeRoot(t) {
  const tmp = path.join(ROOT, "artifacts", "tmp");
  fs.mkdirSync(tmp, { recursive: true });
  const root = fs.mkdtempSync(path.join(tmp, "mobile-root-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  return root;
}

test("sync-web restages instead of reusing a stale artifacts/site or _site", async (t) => {
  const root = fakeRoot(t);
  const artifacts = path.join(root, "artifacts", "site");
  stagedTree(artifacts, OLD);
  stagedTree(path.join(root, "_site"), null);   // an unstamped Pages stage: no provenance at all
  assert.equal(resolveSrc({ root, explicit: null, head: HEAD, clean: true }), null, "neither tree is HEAD's");
  const calls = [];
  const src = await prepareSrc({
    root, explicit: null, head: HEAD, clean: true, dev: false,
    stage: (dest, o) => { calls.push(["stage", dest, o.root]); fs.rmSync(dest, { recursive: true, force: true }); stagedTree(dest, null); },
    stamp: (dest, o) => { calls.push(["stamp", dest, o.root]); stagedTree(dest, HEAD); },
  });
  assert.equal(src, artifacts);
  assert.deepEqual(calls, [["stage", artifacts, root], ["stamp", artifacts, root]]);
  assert.match(fs.readFileSync(path.join(src, "index.html"), "utf8"), new RegExp(HEAD));
});

test("sync-web reuses a clean-produced stage at HEAD without restaging", async (t) => {
  const root = fakeRoot(t);
  const opts = { root, explicit: null, head: HEAD, clean: true, dev: false };
  const src = await prepareSrc({
    ...opts, stage: (dest) => stagedTree(dest, null), stamp: (dest) => stagedTree(dest, HEAD),
  });
  const boom = () => { throw new Error("must not restage a current tree"); };
  assert.equal(await prepareSrc({ ...opts, stage: boom, stamp: boom }), src);
  assert.equal(resolveSrc({ ...opts, head: null }), null, "no HEAD (git failed): nothing is provably current");
  assert.equal(resolveSrc({ ...opts, head: OLD }), null, "the clean receipt cannot authorize a different SHA");
  fs.writeFileSync(path.join(src, "index.html"),
    `<meta name="apex-build" content="2400">\n<meta name="apex-sha" content="${HEAD}">\n<script src="js/game.js?v=replaced"></script>\n`);
  assert.equal(resolveSrc(opts), null, "replacing the stamped shell invalidates the earlier receipt");
});

test("tampering a non-index staged file invalidates the clean receipt", async (t) => {
  const root = fakeRoot(t);
  const site = path.join(root, "artifacts", "site");
  stagedTree(site, HEAD);
  fs.writeFileSync(path.join(site, "extra.js"), "v1\n");
  recordCleanStage(site, HEAD);
  assert.equal(isReusableStage(site, HEAD), true);
  fs.writeFileSync(path.join(site, "extra.js"), "v2\n");
  assert.equal(isReusableStage(site, HEAD), false);
  assert.equal(resolveSrc({ root, explicit: null, head: HEAD, clean: true }), null);
});

test("desktop resolveSiteDir only reuses the clean-produced HEAD fallback", async (t) => {
  const root = fakeRoot(t);
  const desktop = path.join(root, "desktop");
  fs.mkdirSync(desktop);
  const artifacts = path.join(root, "artifacts", "site");
  const opts = { root, explicit: null, head: OLD, clean: true, dev: false };
  await prepareSrc({ ...opts, stage: (dest) => stagedTree(dest, null), stamp: (dest) => stagedTree(dest, OLD) });
  const saved = process.env.APEX_SITE_DIR;
  delete process.env.APEX_SITE_DIR;
  t.after(() => { if (saved !== undefined) process.env.APEX_SITE_DIR = saved; });
  assert.equal(stagedSha(artifacts), OLD);
  assert.throws(() => resolveSiteDir(desktop, { head: HEAD }), /no staged site.*npm run stage/,
    "a stale fallback with no dist-site is refused (run npm run stage)");
  assert.equal(resolveSiteDir(desktop, { head: OLD }), artifacts, "the fallback stays when it IS this commit's stage");
});

test("dirty preview is never reused by a subsequent clean same-HEAD package", async (t) => {
  const root = fakeRoot(t);
  const desktop = path.join(root, "desktop");
  fs.mkdirSync(desktop);
  const opts = { root, explicit: null, head: HEAD, dev: false, stamp: (dest) => stagedTree(dest, HEAD) };
  const stage = (bytes) => (dest) => {
    stagedTree(dest, null);
    fs.writeFileSync(path.join(dest, "runtime-fixture.js"), bytes);
  };

  const src = await prepareSrc({ ...opts, clean: true, stage: stage("clean initial") });
  assert.equal(resolveSiteDir(desktop, { head: HEAD }), src);
  assert.equal(await prepareSrc({ ...opts, clean: false, stage: stage("dirty preview") }), src);
  assert.equal(stagedSha(src), HEAD);
  assert.equal(fs.readFileSync(path.join(src, "runtime-fixture.js"), "utf8"), "dirty preview");
  assert.equal(resolveSrc({ ...opts, clean: true }), null);
  assert.throws(() => resolveSiteDir(desktop, { head: HEAD }), /no staged site/);
  assert.equal(resolveSrc({ ...opts, clean: true, explicit: src }), src, "explicit previews are still allowed");

  assert.equal(await prepareSrc({ ...opts, clean: true, stage: stage("clean rebuilt") }), src);
  assert.equal(fs.readFileSync(path.join(src, "runtime-fixture.js"), "utf8"), "clean rebuilt");
  assert.equal(resolveSiteDir(desktop, { head: HEAD }), src);
});


test("default destination overlap is rejected before deleting source or existing data", (t) => {
  const root = fakeRoot(t), www = path.join(root, "www");
  const child = path.join(www, "nested");
  fs.mkdirSync(child, { recursive: true });
  fs.writeFileSync(path.join(child, "index.html"), "keep");
  const alias = path.join(root, "alias");
  fs.symlinkSync(www, alias, "junction");
  for (const [src, dest] of [[www, www], [child, www], [alias, www], [www, path.join(www, "new")]]) {
    assert.throws(() => copyTree(src, dest), /must not overlap/);
    assert.equal(fs.readFileSync(path.join(child, "index.html"), "utf8"), "keep");
  }
});

test("dirty same-HEAD trees are freshly staged, including --dev", async (t) => {
  for (const dev of [false, true]) {
    const root = fakeRoot(t), site = path.join(root, "artifacts", "site");
    stagedTree(site, HEAD);
    let staged = 0;
    const src = await prepareSrc({root, explicit: null, head: HEAD, clean: false, dev,
      stage(dest) { staged++; stagedTree(dest, HEAD); }, stamp() {} });
    assert.equal(src, site);
    assert.equal(staged, 1, "same SHA cannot establish unchanged working-tree bytes");
  }
});

test("failed default copy preserves the previous usable web tree", (t) => {
  const {dir, www} = fixture(t);
  fs.writeFileSync(path.join(dir, "index.html"), "new");
  fs.mkdirSync(www);
  fs.writeFileSync(path.join(www, "index.html"), "previous usable build");
  const cp = fs.cpSync;
  fs.cpSync = () => { throw new Error("copy failed: EIO"); };
  try { assert.throws(() => copyTree(dir, www), /EIO/); }
  finally { fs.cpSync = cp; }
  assert.equal(fs.readFileSync(path.join(www, "index.html"), "utf8"), "previous usable build");
});
