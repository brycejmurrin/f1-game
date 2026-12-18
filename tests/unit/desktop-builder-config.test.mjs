/* desktop-builder-config.test.mjs — electron-builder 26 config shape.
 *
 * Run: node --test tests/unit/desktop-builder-config.test.mjs
 */
import "../helpers/git-fixture-env.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { parse } from "yaml";
import { evalTemplate } from "../helpers/ci-workflow.mjs";
import { cleanEnv } from "../helpers/clean-env.mjs";
import { initRepo } from "../helpers/git-fixture-env.mjs";
import { ROOT } from "../helpers/root.mjs";
import { mkTmpDir } from "../helpers/tmp-dir.mjs";

const require = createRequire(import.meta.url);
const identity = require("../../desktop/lib/identity.cjs");
const cfg = require("../../desktop/electron-builder.config.cjs");
/** An exact, stable electron-builder 26 version: no range operator, no prerelease tag. */
const EXACT_BUILDER_26 = /^26\.\d+\.\d+$/;

test("appId and productName match frozen identity (do not change — saves)", () => {
  assert.equal(cfg.appId, identity.appId);
  assert.equal(cfg.productName, identity.productName);
  assert.equal(identity.appId, "io.github.brycejmurrin.apex26");
  assert.equal(identity.productName, "Apex 26");
});

test("asar packs app code; staged site is extraResources to site", () => {
  assert.equal(cfg.asar, true);
  const site = (cfg.extraResources || []).find((r) => r.to === "site");
  assert.ok(site, "extraResources must include { to: 'site' }");
  assert.ok(site.from, "site extraResources needs a from");
  assert.equal(cfg.directories.output, "dist");
  assert.equal(cfg.directories.buildResources, "build");
  const gitignore = fs.readFileSync(path.join(ROOT, ".gitignore"), "utf8");
  assert.match(gitignore, /desktop\/dist\//);
});

test("desktop distribution at two same-count siblings remains uniquely attributable", () => {
  const fixture = mkTmpDir("desktop-provenance-");
  const desktop = path.join(fixture, "desktop");
  const site = path.join(desktop, "dist-site");
  for (const dir of [site, path.join(desktop, "scripts"), path.join(desktop, "lib")]) {
    fs.mkdirSync(dir, { recursive: true });
  }
  for (const rel of ["scripts/prebuild.mjs", "scripts/set-version.mjs", "lib/site.cjs", "lib/version.cjs"]) {
    fs.copyFileSync(path.join(ROOT, "desktop", rel), path.join(desktop, rel));
  }
  // License inputs are immaterial here. Run the real prebuild and version scripts on a tiny staged site.
  fs.writeFileSync(path.join(desktop, "scripts/notices.mjs"), "export function writeNotices() {}\n");
  fs.writeFileSync(path.join(desktop, "package.json"), '{"name":"fixture","version":"1.0.1695","apexVersion":"1.0"}');
  const env = cleanEnv();
  delete env.APEX_SITE_DIR;
  const git = initRepo(fixture, { branch: "deploy-fixture" });
  git("config", "core.hooksPath", path.join(fixture, "no-hooks"));
  const resource = cfg.extraResources.find(({ to }) => to === "APEX-BUILD-PROVENANCE.json");
  assert.ok(resource, "the builder must copy provenance into the extracted package");

  function commitRuntime(bytes) {
    fs.writeFileSync(path.join(fixture, "runtime.js"), bytes);
    git("add", "runtime.js");
    git("commit", "-qm", bytes.trim());
    return git("rev-parse", "HEAD");
  }

  const { recordCleanStage } = createRequire(import.meta.url)("../../desktop/lib/site.cjs");
  function extractProvenance(name, sha, ref, event = {}) {
    const build = 2000 + Number(git("rev-list", "--count", "HEAD"));
    fs.writeFileSync(path.join(site, "index.html"), `<meta name="apex-sha" content="${sha}">`);
    fs.writeFileSync(path.join(site, "version.json"), JSON.stringify({ build }));
    fs.copyFileSync(path.join(fixture, "runtime.js"), path.join(site, "runtime.js"));
    recordCleanStage(site, sha);
    execFileSync(process.execPath, [path.join(desktop, "scripts/prebuild.mjs")], {
      cwd: desktop, env: { ...env, ...event }, stdio: "pipe",
    });
    const resources = path.join(fixture, `extracted-${name}`, "resources");
    fs.mkdirSync(resources, { recursive: true });
    fs.cpSync(site, path.join(resources, "site"), { recursive: true });
    fs.copyFileSync(path.resolve(desktop, resource.from), path.join(resources, resource.to));
    const manifest = JSON.parse(fs.readFileSync(path.join(resources, resource.to), "utf8"));
    const app = JSON.parse(fs.readFileSync(path.join(desktop, "package.json"), "utf8"));
    assert.deepEqual(manifest, { schemaVersion: 1, sourceSha: sha, sourceRef: ref, appVersion: `1.0.${build}`, build });
    assert.equal(app.version, manifest.appVersion);
    return { manifest, bytes: fs.readFileSync(path.join(resources, "site", "runtime.js"), "utf8") };
  }

  const deploy = commitRuntime("// deploy runtime\n");
  extractProvenance("deploy", deploy, "refs/heads/deploy-fixture");
  git("checkout", "-qb", "sibling-a", deploy);
  const firstSha = commitRuntime("// first runtime\n");
  const first = extractProvenance("a", firstSha, "refs/heads/sibling-a");
  git("checkout", "-q", "--detach", deploy);
  const secondSha = commitRuntime("// second runtime\n");
  const tag = "refs/tags/desktop-vfixture";
  const second = extractProvenance("b", secondSha, tag, { GITHUB_REF: tag, GITHUB_SHA: secondSha });
  assert.equal(first.manifest.appVersion, second.manifest.appVersion);
  assert.notEqual(first.manifest.sourceSha, second.manifest.sourceSha);
  assert.notEqual(first.bytes, second.bytes);
});

test("NSIS does not delete app data on uninstall", () => {
  assert.equal(cfg.nsis.deleteAppDataOnUninstall, false);
  assert.equal(cfg.nsis.oneClick, false);
  assert.equal(cfg.nsis.allowToChangeInstallationDirectory, true);
});

test("Windows target is NSIS x64; mac dmg+zip arm64+x64; linux AppImage+deb", () => {
  assert.deepEqual(cfg.win.target, [{ target: "nsis", arch: ["x64"] }]);
  const macKinds = cfg.mac.target.map((t) => t.target).sort();
  assert.deepEqual(macKinds, ["dmg", "zip"]);
  for (const t of cfg.mac.target) {
    assert.deepEqual(t.arch, ["arm64", "x64"]);
  }
  assert.deepEqual(cfg.linux.target, ["AppImage", "deb"]);
});

test("release artifact uploads retain every configured installer format", () => {
  const workflow = fs.readFileSync(path.join(ROOT, ".github/workflows/desktop.yml"), "utf8");
  const upload = workflow.split("- name: Upload installer artifacts")[1].split(/\n      - name:/)[0];
  const extensions = { nsis: "exe", dmg: "dmg", zip: "zip", AppImage: "AppImage", deb: "deb" };
  for (const platform of [cfg.win, cfg.mac, cfg.linux]) {
    for (const target of platform.target) {
      const kind = typeof target === "string" ? target : target.target;
      assert.ok(extensions[kind], `unknown installer format ${kind}`);
      assert.ok(upload.includes(`desktop/dist/*.${extensions[kind]}`),
        `${kind} installers must survive the release runner`);
    }
  }
});

test("desktop release and report names differ across attempts and match their upload receipts", (t) => {
  const { jobs } = parse(fs.readFileSync(path.join(ROOT, ".github/workflows/desktop.yml"), "utf8"));
  const dir = mkTmpDir("desktop-artifact-");
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  for (const [jobId, prefix] of [["pack-smoke", "desktop-pw"], ["release-build", "apex26-desktop"]]) {
    const job = jobs[jobId];
    const upload = job.steps.find((step) => step.uses?.startsWith("actions/upload-artifact@"));
    const receipt = job.steps.find((step) => step.name === "Record artifact upload");
    assert.ok(upload?.id && receipt);

    for (const attempt of [1, 2]) {
      const github = { run_number: 816, run_attempt: attempt };
      const matrix = { os: "macos-latest" };
      const jobEnv = { ARTIFACT_NAME: evalTemplate(job.env.ARTIFACT_NAME, { github, matrix }) };
      const archive = evalTemplate(upload.with.name, { env: jobEnv });
      assert.equal(archive, `${prefix}-macos-latest-b816-a${attempt}`);

      const id = String(12340 + attempt);
      const digest = String(attempt).repeat(64);
      const steps = { [upload.id]: { outcome: "success", outputs: { "artifact-id": id, "artifact-digest": digest } } };
      const ctx = { github, matrix, env: jobEnv, steps };
      assert.equal(evalTemplate(receipt.if, ctx), true);
      const receiptEnv = Object.fromEntries(Object.entries(receipt.env).map(([key, value]) => [key, evalTemplate(value, ctx)]));
      const summary = path.join(dir, `${jobId}-${attempt}.md`);
      const result = spawnSync("bash", ["-e", "-c", receipt.run], {
        env: cleanEnv({ ...jobEnv, ...receiptEnv, GITHUB_RUN_ATTEMPT: String(attempt), GITHUB_STEP_SUMMARY: summary }),
        encoding: "utf8",
      });
      assert.equal(result.status, 0, result.error?.message || result.stderr);
      assert.equal(fs.readFileSync(summary, "utf8"), [
        "### Artifact upload", "", `- Archive: \`${archive}\``, `- Run attempt: ${attempt}`,
        `- Artifact ID: ${id}`, `- SHA-256 digest: \`${digest}\``, "",
      ].join("\n"));
      assert.equal(evalTemplate(receipt.if, { steps: { [upload.id]: { outcome: "failure", outputs: steps[upload.id].outputs } } }), false);
      assert.equal(evalTemplate(receipt.if, { steps: { [upload.id]: { outcome: "success", outputs: { "artifact-id": "", "artifact-digest": "" } } } }), false);
    }
  }
});

test("mac entitlements exist and NSCameraUsageDescription is set", () => {
  const ent = path.join(ROOT, "desktop", cfg.mac.entitlements);
  assert.equal(cfg.mac.entitlements, cfg.mac.entitlementsInherit);
  assert.ok(fs.existsSync(ent), `missing ${cfg.mac.entitlements}`);
  const plist = fs.readFileSync(ent, "utf8");
  assert.match(plist, /com\.apple\.security\.cs\.allow-jit/);
  assert.match(plist, /com\.apple\.security\.cs\.allow-unsigned-executable-memory/);
  assert.match(plist, /com\.apple\.security\.device\.camera/);
  assert.match(cfg.mac.extendInfo.NSCameraUsageDescription, /QR/i);
  assert.equal(cfg.mac.hardenedRuntime, true);
});

test("no publish provider yet (unsigned spike / later auto-update task)", () => {
  assert.equal(cfg.publish, null);
  const blob = JSON.stringify(cfg);
  assert.doesNotMatch(blob, /"provider"\s*:\s*"github"/);
});

test("builder files include the protocol handler and lib/; pack:test still flips inspect fuse", () => {
  assert.ok(cfg.files.includes("app-protocol.js"));
  assert.ok(cfg.files.includes("lib/**"));
  assert.equal(cfg.electronFuses.enableNodeCliInspectArguments, false);
  assert.equal(cfg.electronFuses.grantFileProtocolExtraPrivileges, false);
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, "desktop/package.json"), "utf8"));
  assert.match(pkg.scripts["pack:test"], /enableNodeCliInspectArguments=true/);
  assert.match(pkg.scripts.pack, /electron-builder\.config\.cjs/);
  // The pin is the FORM, not the number: one exact stable release of major 26 (this
  // config is the v26 schema). A patch or minor bump passes untouched; a range, a
  // prerelease or another major fails.
  assert.match(pkg.devDependencies["electron-builder"], EXACT_BUILDER_26);
  assert.doesNotMatch(pkg.devDependencies["electron-builder"], /alpha|27\./);
  assert.match(pkg.homepage || "", /github\.com\/brycejmurrin\/f1-game/);
  // linux.homepage is not in electron-builder 26 LinuxConfiguration schema
  assert.equal(Object.prototype.hasOwnProperty.call(cfg.linux, "homepage"), false);
});

test("committed placeholder icons exist (512 png set; 1024 labelled placeholder)", () => {
  assert.ok(fs.existsSync(path.join(ROOT, "desktop/build/icon.png")));
  assert.ok(fs.existsSync(path.join(ROOT, "desktop/build/icons/512x512.png")));
  assert.ok(fs.existsSync(path.join(ROOT, "desktop/build/icon-1024-PLACEHOLDER.png")));
});

test("electron-builder pin form: any exact stable 26.x.y, never a range, prerelease or other major", () => {
  for (const ok of ["26.15.3", "26.18.0", "26.0.0"]) assert.match(ok, EXACT_BUILDER_26);
  for (const bad of ["^26.15.3", "~26.18.0", ">=26.15.3", "26", "26.18", "26.x", "26.18.0-alpha.1", "27.0.0", "27.0.0-alpha.2", "126.1.0", "latest", ""]) {
    assert.doesNotMatch(bad, EXACT_BUILDER_26);
  }
});

test("release dist step runs under bash and dispatch's signed_verify gates the verify steps (#10916 G204, G212)", () => {
  const wf = parse(fs.readFileSync(path.join(ROOT, ".github/workflows/desktop.yml"), "utf8"));
  const steps = wf.jobs["release-build"].steps;
  const dist = steps.find((s) => s.env?.DIST_SCRIPT);
  assert.ok(dist, "release-build has the DIST_SCRIPT step");
  assert.equal(dist.shell, "bash", 'pwsh on windows-latest would run `npm run ""`');
  assert.ok(wf.on.workflow_dispatch.inputs.signed_verify, "the dispatch input exists");
  for (const [name, os] of [["macOS codesign / Gatekeeper / stapler (optional)", "macOS"], ["Windows signtool verify (optional)", "Windows"]]) {
    const step = steps.find((s) => s.name === name);
    assert.ok(step, name);
    const at = (event_name, signed_verify) => evalTemplate("${{ " + step.if + " }}", { runner: { os }, github: { event_name }, inputs: { signed_verify } });
    assert.equal(at("workflow_dispatch", true), true, `${name}: dispatch with signed_verify on verifies`);
    assert.equal(at("workflow_dispatch", false), false, `${name}: dispatch with signed_verify off skips`);
    assert.equal(at("push", undefined), true, `${name}: a tag push still verifies`);
    assert.equal(evalTemplate("${{ " + step.if + " }}", { runner: { os: "Linux" }, github: { event_name: "push" }, inputs: {} }), false);
  }
});
