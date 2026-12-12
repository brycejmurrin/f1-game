#!/usr/bin/env node
// @doc Vendors three.js (patch, terser-minify, write vendor/three-<ver>/ + MANIFEST.json); `--check` verifies hashes.
// Full description: Vendors three.js: patches the readable npm build (vendor/three-patches), minifies with the pinned terser, writes vendor/three-<ver>/ + MANIFEST.json; `--check` verifies hashes.
// @skill check-changes
/**
 * vendor-three.mjs — the ONE way a three.js version enters vendor/.
 *
 *   node tools/gen/vendor-three.mjs 0.186.1                       # npm pack into scratch/, patch, minify, write vendor/three-0.187.0/
 *   node tools/gen/vendor-three.mjs 0.186.1 --tarball scratch/three-0.187.0.tgz
 *   node tools/gen/vendor-three.mjs --check                        # no network: every vendor/three-* /MANIFEST.json still matches its files
 *
 * Why this exists: three.js stopped shipping minified builds in r186 (PR #33893,
 * "jsDelivr minifies on its own"), and the unminified bundles cost ~450 KB more per
 * cold load after gzip. Upstream's own .min.js files were terser at default options
 * through r185, so terser here reproduces the shape the game always shipped. The
 * local patches used to be sed recipes against mangled names in the minified
 * bundle; they are now exact-count edits against the READABLE build
 * (vendor/three-patches/patches.mjs), applied BEFORE minification, so a needle that
 * moves upstream fails loudly here instead of vendoring a pristine file.
 *
 * Outputs: three.webgpu.min.js, three.core.min.js, three.tsl.min.js (the internal
 * `./three.core.js` import rewritten to `./three.core.min.js`, exactly as upstream's
 * min build did), LICENSE.txt, the addons/inspector/ files (the opt-in dev Inspector, the
 * only addon the game imports: js/perf/three-inspector.js), and MANIFEST.json — the three
 * version, the terser version, the tarball's sha256, the patch ids applied, and a
 * sha256 per written file. `--check` recomputes the file hashes; it needs no network
 * and is what the guard suite runs.
 */
import { exitIfHelp } from "../lib/cli-args.mjs";
exitIfHelp(process.argv[1]?.endsWith("/vendor-three.mjs") ? process.argv.slice(2) : [], "Usage: node tools/gen/vendor-three.mjs [options]\nVendors three.js (patch, terser-minify, write vendor/three-<ver>/ + MANIFEST.json); `--check` verifies hashes.\n--help prints this and exits 0.");
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
// APEX_VENDOR_DIR redirects --check (and a regenerate), so a test can run the
// checker against a stub vendor tree instead of the committed one.
const VENDOR = process.env.APEX_VENDOR_DIR ? path.resolve(process.env.APEX_VENDOR_DIR) : path.join(ROOT, "vendor");
// Files a vendor/three-<ver>/ dir may hold beside MANIFEST.files: the manifest
// itself and the hand-written PATCHES.md. Anything else is an un-manifested drop.
const NOT_MANIFESTED = new Set(["MANIFEST.json", "PATCHES.md"]);
const SCRATCH = path.join(ROOT, "scratch");
const OUTPUTS = ["three.webgpu", "three.core", "three.tsl"];
const ADDONS = [
  // BloomNode (TLX has its own bloom) and webxr/{XR,VR}Button + WebGLXRFallback (js/xr/ builds its own
  // ENTER VR path) had no importer and left on 2026-11-10 (dead-weight audit W17); git keeps them.
  // Opt-in dev Inspector (?inspector=1, js/perf/three-inspector.js). Core only: Settings.js lazily
  // imports extensions/ on a click, which we do not vendor. Never precached (sw.js), never preloaded.
  ["examples/jsm/inspector/Inspector.js", "addons/inspector/Inspector.js"],
  ["examples/jsm/inspector/RendererInspector.js", "addons/inspector/RendererInspector.js"],
  ["examples/jsm/inspector/Storage.js", "addons/inspector/Storage.js"],
  ["examples/jsm/inspector/Extension.js", "addons/inspector/Extension.js"],
  ["examples/jsm/inspector/tabs/Console.js", "addons/inspector/tabs/Console.js"],
  ["examples/jsm/inspector/tabs/Memory.js", "addons/inspector/tabs/Memory.js"],
  ["examples/jsm/inspector/tabs/Parameters.js", "addons/inspector/tabs/Parameters.js"],
  ["examples/jsm/inspector/tabs/Performance.js", "addons/inspector/tabs/Performance.js"],
  ["examples/jsm/inspector/tabs/Settings.js", "addons/inspector/tabs/Settings.js"],
  ["examples/jsm/inspector/tabs/Timeline.js", "addons/inspector/tabs/Timeline.js"],
  ["examples/jsm/inspector/tabs/Viewer.js", "addons/inspector/tabs/Viewer.js"],
  ["examples/jsm/inspector/ui/Graph.js", "addons/inspector/ui/Graph.js"],
  ["examples/jsm/inspector/ui/Item.js", "addons/inspector/ui/Item.js"],
  ["examples/jsm/inspector/ui/List.js", "addons/inspector/ui/List.js"],
  ["examples/jsm/inspector/ui/Profiler.js", "addons/inspector/ui/Profiler.js"],
  ["examples/jsm/inspector/ui/Style.js", "addons/inspector/ui/Style.js"],
  ["examples/jsm/inspector/ui/Tab.js", "addons/inspector/ui/Tab.js"],
  ["examples/jsm/inspector/ui/Values.js", "addons/inspector/ui/Values.js"],
  ["examples/jsm/inspector/ui/utils.js", "addons/inspector/ui/utils.js"],
];

const sha256 = (buf) => createHash("sha256").update(buf).digest("hex");
const rel = (p) => path.relative(ROOT, p);

function die(msg) { console.error(`[vendor-three] ${msg}`); process.exit(1); }

function listFiles(dir, base = dir) {
  const out = [];
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) out.push(...listFiles(p, base));
    else out.push(path.relative(base, p).split(path.sep).join("/"));
  }
  return out;
}

function check() {
  const dirs = fs.readdirSync(VENDOR).filter((d) => /^three-\d+\.\d+\.\d+$/.test(d));
  if (!dirs.length) die("no vendor/three-<version>/ directory to check");
  let bad = 0;
  for (const d of dirs) {
    // Count per dir: a bad dir must not silence a later good dir's OK line.
    let dirBad = 0;
    const err = (msg) => { console.error(`[vendor-three] ${msg}`); dirBad++; };
    const mpath = path.join(VENDOR, d, "MANIFEST.json");
    if (!fs.existsSync(mpath)) { err(`${d}: no MANIFEST.json — regenerate with this tool`); bad += dirBad; continue; }
    const m = JSON.parse(fs.readFileSync(mpath, "utf8"));
    for (const [file, rec] of Object.entries(m.files)) {
      const p = path.join(VENDOR, d, file);
      if (!fs.existsSync(p)) { err(`${d}/${file}: missing`); continue; }
      const h = sha256(fs.readFileSync(p));
      if (h !== rec.sha256) err(`${d}/${file}: sha256 ${h.slice(0, 12)} != manifest ${rec.sha256.slice(0, 12)} — hand-edited, or a re-drop that skipped the generator`);
    }
    for (const file of listFiles(path.join(VENDOR, d))) {
      if (NOT_MANIFESTED.has(file) || Object.hasOwn(m.files, file)) continue;
      err(`${d}/${file}: on disk but not in MANIFEST.json — a hand drop; delete it or regenerate with this tool`);
    }
    if (!dirBad) console.log(`[vendor-three] ${d}: ${Object.keys(m.files).length} files match MANIFEST.json (three ${m.three}, terser ${m.terser}, patches ${m.patches.join(",")})`);
    bad += dirBad;
  }
  process.exit(bad ? 1 : 0);
}

async function generate(version, tarballArg) {
  const { PATCHES } = await import(path.join(VENDOR, "three-patches", "patches.mjs"));
  const { minify } = await import("terser");
  const terserVersion = JSON.parse(fs.readFileSync(path.join(ROOT, "node_modules/terser/package.json"), "utf8")).version;
  fs.mkdirSync(SCRATCH, { recursive: true });

  // 1. The tarball: pristine npm, never a CDN copy.
  let tarball = tarballArg ? path.resolve(tarballArg) : path.join(SCRATCH, `three-${version}.tgz`);
  if (!fs.existsSync(tarball)) {
    console.log(`[vendor-three] npm pack three@${version} -> ${rel(SCRATCH)}/`);
    const r = spawnSync("npm", ["pack", `three@${version}`, "--pack-destination", SCRATCH], { cwd: ROOT, encoding: "utf8" });
    if (r.status !== 0) die(`npm pack failed:\n${r.stderr}`);
    tarball = path.join(SCRATCH, r.stdout.trim().split("\n").pop());
  }
  const tarballSha = sha256(fs.readFileSync(tarball));
  const unpack = path.join(SCRATCH, `three-${version}`);
  fs.rmSync(unpack, { recursive: true, force: true });
  fs.mkdirSync(unpack, { recursive: true });
  const t = spawnSync("tar", ["-xzf", tarball, "-C", unpack], { encoding: "utf8" });
  if (t.status !== 0) die(`tar failed:\n${t.stderr}`);
  const pkg = path.join(unpack, "package");
  const pkgVersion = JSON.parse(fs.readFileSync(path.join(pkg, "package.json"), "utf8")).version;
  if (pkgVersion !== version) die(`tarball is three@${pkgVersion}, asked for ${version}`);

  // 2. Patch the readable builds, exact counts.
  const sources = {};
  for (const name of OUTPUTS) sources[`build/${name}.js`] = fs.readFileSync(path.join(pkg, `build/${name}.js`), "utf8");
  const pristine = Object.fromEntries(Object.entries(sources).map(([k, v]) => [k, sha256(v)]));
  for (const patch of PATCHES) {
    // An edit may name its own file (r187 moved the node classes into three.tsl.js).
    for (const e of patch.edits) {
      const file = e.file || patch.file;
      if (!(file in sources)) die(`patch ${patch.id} names ${file}, not one of ${Object.keys(sources).join(", ")}`);
      const n = sources[file].split(e.find).length - 1;
      if (n !== e.count) die(`patch ${patch.id} (${patch.title}): needle found ${n} site(s), expected ${e.count} in ${file} — upstream changed the shape; read the patch before re-deriving it:\n${JSON.stringify(e.find).slice(0, 160)}`);
      sources[file] = sources[file].split(e.find).join(e.replace);
    }
    console.log(`[vendor-three] patch ${patch.id}: ${patch.edits.length} edit(s) applied`);
  }
  // The internal chunk imports, as upstream's own min build wrote them. r187 chains
  // webgpu -> tsl -> core (r186: webgpu -> core, and tsl re-exported 'three/webgpu').
  if (sources["build/three.webgpu.js"].split("from './three.core.js'").length < 2) die("three.webgpu.js no longer imports ./three.core.js — the chunk layout changed");
  for (const k of Object.keys(sources)) {
    for (const name of OUTPUTS) {
      const from = `from './${name}.js'`;
      const n = sources[k].split(from).length - 1;
      if (!n) continue;
      sources[k] = sources[k].split(from).join(`from './${name}.min.js'`);
      console.log(`[vendor-three] ${k}: rewrote ${n} import(s) of ./${name}.js to ./${name}.min.js`);
    }
  }

  // 3. Minify: @rollup/plugin-terser's defaults for an ES output (module: true),
  //    keeping the @license banner three's header plugin prepends.
  // Render into a sibling temp dir and swap it in only once every file and the
  // manifest are written: a terser or read failure (die) leaves the old tree whole.
  const finalDir = path.join(VENDOR, `three-${version}`);
  const outDir = `${finalDir}.tmp-${process.pid}`;
  // PATCHES.md is hand-written prose beside the generated files: carry it across.
  const patchesMd = path.join(outDir, "PATCHES.md");
  const oldPatches = path.join(finalDir, "PATCHES.md");
  const keepPatches = fs.existsSync(oldPatches) ? fs.readFileSync(oldPatches) : null;
  fs.rmSync(outDir, { recursive: true, force: true });
  process.on("exit", () => fs.rmSync(outDir, { recursive: true, force: true }));
  fs.mkdirSync(path.join(outDir, "addons/inspector/tabs"), { recursive: true });
  fs.mkdirSync(path.join(outDir, "addons/inspector/ui"), { recursive: true });
  const files = {};
  const put = (name, buf) => {
    fs.writeFileSync(path.join(outDir, name), buf);
    files[name] = { sha256: sha256(buf), bytes: Buffer.byteLength(buf) };
  };
  for (const name of OUTPUTS) {
    const t0 = Date.now();
    const out = await minify(sources[`build/${name}.js`], { module: true, format: { comments: /@license/ } });
    if (!out.code) die(`terser produced no code for ${name}`);
    put(`${name}.min.js`, out.code);
    console.log(`[vendor-three] ${name}.min.js ${out.code.length} bytes (${Date.now() - t0} ms)`);
  }
  put("LICENSE.txt", fs.readFileSync(path.join(pkg, "LICENSE")));
  for (const [from, to] of ADDONS) put(to, fs.readFileSync(path.join(pkg, from)));

  if (keepPatches) fs.writeFileSync(patchesMd, keepPatches);

  // 4. The manifest — what --check and the canary read.
  const manifest = {
    generatedBy: "tools/gen/vendor-three.mjs",
    three: version,
    terser: terserVersion,
    terserOptions: { module: true, format: { comments: "/@license/" } },
    tarball: { name: path.basename(tarball), sha256: tarballSha },
    pristine,
    patches: PATCHES.map((p) => p.id),
    files,
  };
  fs.writeFileSync(path.join(outDir, "MANIFEST.json"), JSON.stringify(manifest, null, 2) + "\n");
  // 5. Swap: the old tree leaves only after the new one is complete.
  const oldDir = `${finalDir}.old-${process.pid}`;
  if (fs.existsSync(finalDir)) fs.renameSync(finalDir, oldDir);
  fs.renameSync(outDir, finalDir);
  fs.rmSync(oldDir, { recursive: true, force: true });
  console.log(`[vendor-three] wrote ${rel(finalDir)}/ (${Object.keys(files).length} files + MANIFEST.json). Now: PATCHES.md, index.html's import map, sw.js, js/game.js preloadThreeVendor, the tests — grep the old version string.`);
}

const args = process.argv.slice(2);
if (args.includes("--check")) check();
else {
  const version = args.find((a) => /^\d+\.\d+\.\d+$/.test(a));
  if (!version) die("usage: vendor-three.mjs <version> [--tarball <path>] | --check");
  const ti = args.indexOf("--tarball");
  await generate(version, ti >= 0 ? args[ti + 1] : null);
}
