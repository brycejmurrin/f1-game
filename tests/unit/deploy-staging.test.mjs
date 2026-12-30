/* deploy-staging.test.mjs — everything the browser fetches must be DEPLOYED.
 *
 * WHY THIS EXISTS. .github/workflows/pages.yml does not upload the repo root
 * (that shipped a ~174 MB artifact and timed out the Pages deploy). It stages
 * an ALLOW-LIST of runtime directories via tools/desktop/stage.mjs (shared with
 * the Electron packager). An allow-list edited by hand is a list that goes
 * stale, and this one did: `vendor/` was never in it, so every dynamically
 * imported library — trystero, rapier, jsQR, three.js — 404'd on the deployed
 * site while working in every local run and every test, because those serve
 * the repo root.
 *
 * The failure mode is what makes it worth a test. A missing <script> tag breaks
 * the page instantly and loudly. A missing DYNAMIC import breaks one feature,
 * on one screen, only in production, and only for whoever taps that button —
 * it reached a real player as "could not load the room service".
 *
 * So: read the stage allow-list, read what the shipped code can fetch, and
 * assert the second is covered by the first. Also pin that pages.yml calls the
 * shared stage script (not a forked inline cp list).
 *
 * Run: node --test tests/unit/deploy-staging.test.mjs   (npm run test:tooling-fast)
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { createRequire } from "node:module";
import { spawnSync } from "node:child_process";
import { stageSite, stampStaged } from "../../tools/desktop/stage.mjs";
import { STAGE_DIRS, STAGE_EXCLUDE, STAGE_ROOT_FILES, stageExcluded, stagedNames } from "../../tools/desktop/stage-files.mjs";
import { mkTmpDir } from "../helpers/tmp-dir.mjs";
import { ROOT } from "../helpers/root.mjs";

const { LAZY_DATA, SW_LEARN, SW_LOCALES } = createRequire(import.meta.url)("../../tools/manifest.cjs");
const read = (p) => fs.readFileSync(path.join(ROOT, p), "utf8");

const workflow = read(".github/workflows/pages.yml");
const html = read("index.html");
const sw = read("sw.js");

function staged() {
  return stagedNames();
}

/* Every same-origin path the shipped code can request, as its top-level entry
 * (a file for `sw.js`, a directory for `vendor/…`). */
function referenced() {
  const hits = new Map();          // top-level entry -> an example full path
  const add = (url, where) => {
    if (/^[a-z]+:/i.test(url) || url.startsWith("//") || url.startsWith("#")) return;
    const clean = url.replace(/^\.?\//, "").split(/[?#]/)[0];
    if (!clean) return;
    const top = clean.split("/")[0];
    if (!hits.has(top)) hits.set(top, `${clean}  (${where})`);
  };

  // Tags and the importmap. The importmap is the ONLY thing that resolves the
  // bare specifiers the ES-module islands import, so its targets are fetched.
  for (const m of html.matchAll(/(?:src|href)="([^"]+)"/g)) add(m[1], "index.html tag");
  const map = html.match(/<script type="importmap">([\s\S]*?)<\/script>/);
  if (map) for (const v of Object.values(JSON.parse(map[1]).imports)) add(v, "importmap");

  // The service worker precaches by literal path, and a precache miss is a
  // failed install rather than a missing feature.
  for (const m of sw.matchAll(/"((?:\.\/)?(?:js|css|icons|assets|vendor|worker)\/[^"]+)"/g)) {
    add(m[1], "sw.js precache");
  }

  for (const url of SW_LOCALES) add(url, "manifest SW_LOCALES");
  for (const locale of Object.keys(JSON.parse(read("locales/manifest.json")))) add(`locales/${locale}.json`, "locale catalog");

  // Runtime URLs built in JS — `new URL("../../vendor/…", src)` is how the
  // debris world reaches rapier, and no tag or importmap mentions it. assets/ and
  // worker/ literals are fetched the same way, so they are swept too, as is car-studio/.
  for (const file of walk("js")) {
    const src = fs.readFileSync(path.join(ROOT, file), "utf8");
    for (const m of src.matchAll(/["'`]((?:\.\.\/)*(?:(?:vendor|assets|worker)\/[^"'`\s]+|car-studio\/[^"'`\s]*))["'`]/g)) {
      add(m[1].replace(/^(\.\.\/)+/, ""), file);
    }
  }
  return hits;
}

function walk(dir, out = []) {
  for (const e of fs.readdirSync(path.join(ROOT, dir), { withFileTypes: true })) {
    const rel = `${dir}/${e.name}`;
    if (e.isDirectory()) walk(rel, out);
    else if (e.name.endsWith(".js")) out.push(rel);
  }
  return out;
}

test("pages.yml stages via the shared tools/desktop/stage.mjs (no forked cp list)", () => {
  const from = workflow.indexOf("- name: Stage site");
  assert.ok(from >= 0, "Stage site step missing");
  const rest = workflow.slice(from + 1);
  const nextStep = rest.indexOf("- name:");
  const stage = (nextStep >= 0 ? rest.slice(0, nextStep) : rest)
    .split("\n").map((l) => l.replace(/#.*$/, "")).join("\n");
  assert.match(stage, /tools\/desktop\/stage\.mjs/,
    "pages.yml must call tools/desktop/stage.mjs so Pages and Electron share one allow-list");
  assert.doesNotMatch(stage, /^\s*cp\b/m,
    "do not re-introduce an inline cp allow-list; edit tools/desktop/stage-files.mjs");
});

test("the Pages workflow stages every directory the shipped code can fetch", () => {
  const have = staged();
  const missing = [];
  for (const [top, example] of referenced()) {
    if (!have.has(top)) missing.push(`${top}/ — e.g. ${example}`);
  }
  assert.deepEqual(missing, [],
    "these will 404 on the deployed site and work perfectly in every local run");
});

test("vendor/ is staged, because every dynamic import lives there", () => {
  // Named explicitly as well as caught by the sweep above: this is the entry
  // that was missing, and the sweep only catches it while something still
  // references it. A regression here should read as itself.
  assert.ok(staged().has("vendor"), "vendor/ must be copied into _site");
});

test("everything the stage allow-list names actually exists in the repo", () => {
  for (const p of [...STAGE_ROOT_FILES, ...STAGE_DIRS]) {
    assert.ok(fs.existsSync(path.join(ROOT, p)), `stage-files names "${p}", which is not in the repo`);
  }
});

test("importmap targets are real files", () => {
  // Staging the right directory does not help if the path inside it is wrong.
  const map = JSON.parse(html.match(/<script type="importmap">([\s\S]*?)<\/script>/)[1]).imports;
  for (const [spec, target] of Object.entries(map)) {
    if (target.endsWith("/")) continue;                  // a prefix mapping, not a file
    const rel = target.replace(/^\.?\//, "");
    assert.ok(fs.existsSync(path.join(ROOT, rel)), `importmap "${spec}" points at a missing ${rel}`);
  }
});

// R3-PHONE-8: the lazy files (DEFERRED backends, circuits, scenery, LAZY_*) have
// no tag, so they were requested as `?v=<build>` — every deploy a new URL for
// ~200 files whether or not they changed. The stamp writes a content-hash map
// into the staged shell; ScriptLoader.url() and sw.js key on it.
test("the stamp maps every staged lazy file to its content hash; one changed file changes one key", async () => {
  const { spawnSync } = await import("node:child_process");
  const { createHash } = await import("node:crypto");
  const tmpRoot = path.join(ROOT, "artifacts", "tmp");
  fs.mkdirSync(tmpRoot, { recursive: true });
  const dir = fs.mkdtempSync(path.join(tmpRoot, "lazyv-"));
  const bump = (...a) => spawnSync("node", ["tools/ci/bump-cache.mjs", ...a, "--root", dir], { cwd: ROOT, encoding: "utf8" });
  const put = (rel, body) => { fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true }); fs.writeFileSync(path.join(dir, rel), body); };
  const mapOf = () => {
    const m = fs.readFileSync(path.join(dir, "index.html"), "utf8").match(/<script type="application\/json" id="apex-lazy-v">([\s\S]*?)<\/script>/g);
    assert.equal(m && m.length, 1, "exactly one map block");
    return JSON.parse(m[0].replace(/^<script[^>]*>|<\/script>$/g, ""));
  };
  // the bitmap worker is stamped like every other lazy file since audit4 I3 B6 (its client keys by ScriptLoader.url)
  const lazy = ["js/circuits/monza.js", "js/circuits/scenery/monza.js", "js/render/glx/glx.js", "js/track/build-worker.js", "js/workers/bitmap-decode-worker.js"];
  try {
    for (const rel of lazy) put(rel, `// ${rel}\n`);
    const entry = "js/" + "game" + ".js";
    put(entry, "// shell tag\n");
    put("index.html", `<head>\n<meta name="apex-build" content="7">\n<script src="${entry}?v=dev"></script>\n</head>\n`);
    put("version.json", `{ "build": 7 }\n`);
    assert.equal(bump("--apply", "--at", "4100", "--json").status, 0);
    const first = mapOf();
    assert.deepEqual(Object.keys(first).sort(), [...lazy].sort(), "every lazy file the root holds, nothing else");
    for (const rel of lazy) {
      assert.equal(first[rel], createHash("sha256").update(fs.readFileSync(path.join(dir, rel))).digest("hex").slice(0, 12), rel);
    }
    assert.equal(bump("--check").status, 0, "the staged copy verifies, map included");

    put("js/circuits/monza.js", "// monza, edited\n");
    assert.equal(bump("--check").status, 1, "a stale map entry fails the staged check");
    assert.equal(bump("--apply", "--at", "4101", "--json").status, 0);
    const second = mapOf();
    assert.deepEqual(Object.keys(second).filter((k) => second[k] !== first[k]), ["js/circuits/monza.js"],
      "two stagings differ in exactly the changed file's key");
    assert.equal(bump("--check").status, 0);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

// #4992: on a STAMPED shell ScriptLoader.integrity() refuses any lazy file with no `apex-lazy-integrity` key
// (js/core/script-loader.js: a present map without the key returns false and the file is never fetched). bump-cache
// hand-listed the rosters and missed LAZY_GARAGE_EXTERIOR and LAZY_DEV, so the garage's pit exterior never loaded
// on the deployed site and nothing failed locally. The oracle is the RUNTIME, not the stamper: every file roster
// shipped code reads off `ApexRoster.<NAME>` must be keyed in both maps of a stamped tree.
test("a stamped tree keys every lazy file the runtime can request (apex-lazy-v and apex-lazy-integrity)", () => {
  const M = createRequire(import.meta.url)("../../tools/manifest.cjs");
  const names = new Set();
  const walk = (dir) => {
    for (const e of fs.readdirSync(path.join(ROOT, dir), { withFileTypes: true })) {
      const rel = dir + "/" + e.name;
      if (e.isDirectory()) walk(rel);
      else if (rel.endsWith(".js")) for (const m of read(rel).matchAll(/\bApexRoster\.([A-Z][A-Z0-9_]*)/g)) names.add(m[1]);
    }
  };
  walk("js");
  const strings = (v) => (Array.isArray(v) ? v : v && typeof v === "object" ? Object.values(v).flat() : []).filter((f) => typeof f === "string" && f.endsWith(".js"));
  // TRACK_VM / TRACK_WORKER_EXTRA name files a worker importScripts by its own key, never through ScriptLoader.
  const rosters = [...names].filter((n) => /^(DEFERRED|LAZY_)/.test(n) && !/_EDGES$/.test(n)).sort();
  for (const pin of ["DEFERRED", "LAZY_RACE", "LAZY_GARAGE_EXTERIOR", "LAZY_DEV"]) assert.ok(rosters.includes(pin), `shipped code reads ApexRoster.${pin}`);
  const want = [...new Set(rosters.flatMap((n) => strings(M[n])))].sort();
  assert.ok(want.includes("js/garage/exterior.js") && want.length > 100, "the rosters resolved to real file lists");

  const dir = mkTmpDir("lazy-sri-");
  const put = (rel, body) => { fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true }); fs.writeFileSync(path.join(dir, rel), body); };
  try {
    for (const rel of want) put(rel, fs.readFileSync(path.join(ROOT, rel)));
    const entry = "js/" + "game" + ".js";
    put(entry, "// shell tag\n");
    put("index.html", `<head>\n<meta name="apex-build" content="7">\n<script src="${entry}?v=dev"></script>\n</head>\n`);
    put("version.json", `{ "build": 7 }\n`);
    const r = spawnSync("node", ["tools/ci/bump-cache.mjs", "--apply", "--at", "4100", "--json", "--root", dir], { cwd: ROOT, encoding: "utf8" });
    assert.equal(r.status, 0, r.stderr || r.stdout);
    const staged = fs.readFileSync(path.join(dir, "index.html"), "utf8");
    const mapOf = (id) => JSON.parse(staged.match(new RegExp(`<script type="application/json" id="${id}">([\\s\\S]*?)</script>`))[1]);
    const v = mapOf("apex-lazy-v"), sri = mapOf("apex-lazy-integrity");
    const unkeyed = want.filter((rel) => !/^[0-9a-f]{12}$/.test(v[rel] || "") || !/^sha256-[A-Za-z0-9+/]{43}=$/.test(sri[rel] || ""));
    assert.deepEqual(unkeyed, [], "ScriptLoader refuses these on the deployed site: no version or integrity key");
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test("the repo shell carries no lazy map (it is stamped at deploy only)", () => {
  assert.doesNotMatch(html, /id="apex-lazy-v"/);
});


test("real stageSite preserves manifest-declared locale catalogs and SW locale bytes", () => {
  const tmp = mkTmpDir("locale-stage-");
  const root = path.join(tmp, "source"), dest = path.join(tmp, "site");
  const put = (rel, bytes) => {
    fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
    fs.writeFileSync(path.join(root, rel), bytes);
  };
  try {
    for (const name of STAGE_ROOT_FILES) put(name, "fixture\n");
    for (const name of STAGE_DIRS) fs.mkdirSync(path.join(root, name), { recursive: true });
    const manifest = JSON.parse(read("locales/manifest.json"));
    // A future translated catalog must follow the same staging path as English.
    manifest.zz = { name: "Fixture", dir: "ltr" };
    put("locales/manifest.json", JSON.stringify(manifest));
    for (const locale of Object.keys(manifest)) {
      put(`locales/${locale}.json`, locale === "zz" ? '{"hello":"Fixture é"}\n' : fs.readFileSync(path.join(ROOT, `locales/${locale}.json`)));
    }
    stageSite(dest, { root, build: false });
    const targets = new Set([...SW_LOCALES, "locales/manifest.json", ...Object.keys(manifest).map((locale) => `locales/${locale}.json`)]);
    for (const rel of targets) {
      assert.deepEqual(fs.readFileSync(path.join(dest, rel)), fs.readFileSync(path.join(root, rel)), rel);
    }
    assert.deepEqual(JSON.parse(fs.readFileSync(path.join(dest, "locales/manifest.json"))), manifest);
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
});

// STAGE_EXCLUDE drops author-time inputs (assets/atlases/, 15.1 MB) from the
// deploy. That is only safe while nothing the browser loads can name them: scan
// every shipped text file for an excluded path, the way referenced() scans
// for top-level entries.
test("no shipped file references a STAGE_EXCLUDE path", () => {
  assert.ok(STAGE_EXCLUDE.length > 0);
  const offenders = [];
  const scan = (rel) => {
    const abs = path.join(ROOT, rel);
    if (stageExcluded(rel)) return;
    const st = fs.statSync(abs);
    if (st.isDirectory()) { for (const n of fs.readdirSync(abs)) scan(rel + "/" + n); return; }
    if (!/\.(m?js|cjs|css|html|json|webmanifest)$/.test(rel)) return;
    const text = fs.readFileSync(abs, "utf8");
    for (const x of STAGE_EXCLUDE) if (text.includes(x + "/") || text.includes(x + "\"")) offenders.push(`${rel} -> ${x}`);
  };
  for (const name of [...STAGE_ROOT_FILES, ...STAGE_DIRS]) if (fs.existsSync(path.join(ROOT, name))) scan(name);
  assert.deepEqual(offenders, [], "a shipped file names an excluded path: stage it again or drop the reference");
});

// BUILT ON DEMAND (2026-11-11, issue #5427): a tools-only generator output that git ignores. A committed or
// re-added copy is what made two circuit PRs conflict; it must stay out of git and out of the staged site.
test("every ON_DEMAND_PATHS file is gitignored, untracked, not a site file, and has a builder", async () => {
  const { ON_DEMAND_PATHS, BUILT_PATHS, GENERATED_PATHS, isBuilt } = await import("../../tools/lib/generated-paths.mjs");
  const { ensureOnDemand } = await import("../../tools/gen/ensure-built.mjs");
  const git = (...a) => spawnSync("git", a, { cwd: ROOT, encoding: "utf8" });
  assert.ok(ON_DEMAND_PATHS.length > 0);
  for (const p of ON_DEMAND_PATHS) {
    assert.equal(git("check-ignore", "-q", "--no-index", "--", p).status, 0, `${p} must be in .gitignore`);
    assert.equal(git("ls-files", "--", p).stdout.trim(), "", `${p} must not be tracked`);
    assert.equal(STAGE_DIRS.includes(p.split("/")[0]), false, `${p} is tools-only: it must not sit under a staged directory`);
    assert.equal(BUILT_PATHS.includes(p) || GENERATED_PATHS.includes(p), false, `${p} is in one list only`);
    assert.equal(isBuilt(p), true, `${p}: deploy.mjs cures its modify/delete conflict as a built path`);
  }
  assert.throws(() => ensureOnDemand("tools/README.md"), { message: `ensure-built: tools/README.md is not in ON_DEMAND_PATHS (${ON_DEMAND_PATHS.join(", ")})` }, "an unknown target fails loudly, never a silent skip");
});

// BUILT, NOT COMMITTED (2026-10-28; docs/notes/DEPLOY-TIME-GEN-2026-10-28.md): a served generator output that
// git ignores reaches the live site only because stageSite renders it from source. Pin both halves.
test("every BUILT_PATHS file is gitignored, untracked, and rendered into the staged site from source", async () => {
  const { BUILT_PATHS } = await import("../../tools/lib/generated-paths.mjs");
  const git = (...a) => spawnSync("git", a, { cwd: ROOT, encoding: "utf8" });
  for (const p of BUILT_PATHS) {
    assert.equal(git("check-ignore", "-q", "--no-index", "--", p).status, 0, `${p} must be in .gitignore`);
    assert.equal(git("ls-files", "--", p).stdout.trim(), "", `${p} must not be tracked`);
    assert.ok(STAGE_DIRS.includes(p.split("/")[0]), `${p} must sit under a staged directory`);
  }
  const tmp = mkTmpDir("built-stage-");
  const root = path.join(tmp, "source");
  try {
    for (const name of STAGE_ROOT_FILES) { fs.mkdirSync(root, { recursive: true }); fs.writeFileSync(path.join(root, name), "fixture\n"); }
    for (const name of STAGE_DIRS) fs.mkdirSync(path.join(root, name), { recursive: true });
    stageSite(path.join(tmp, "fixture-site"), { root, build: false });
    for (const p of BUILT_PATHS) assert.equal(fs.existsSync(path.join(tmp, "fixture-site", p)), false, `an explicit copy-only fixture builds nothing: ${p}`);
    // A second source root must supply its own manifest and circuits, even if a
    // stale local build product is present. The module checkout's roster differs.
    fs.mkdirSync(path.join(root, "tools"), { recursive: true });
    fs.mkdirSync(path.join(root, "js/circuits"), { recursive: true });
    fs.mkdirSync(path.join(root, "js/track"), { recursive: true });
    fs.writeFileSync(path.join(root, "tools/manifest.cjs"), 'module.exports = { CIRCUITS: ["chosen"], circuitPath: id => "js/circuits/" + id + ".js" };\n');
    fs.writeFileSync(path.join(root, "js/circuits", "chosen.js"), 'window.TrackDefs.push({ id: "chosen", name: "Selected source", country: "ZZ", lengthKm: 5, path: [[0, 0], [1, 1]] });\n');
    fs.writeFileSync(path.join(root, "js/track/circuit-meta.js"), "stale output from selected root\n");
    stageSite(path.join(tmp, "site"), { root });
    const sandbox = { window: { TrackDefs: [] } };
    vm.runInNewContext(fs.readFileSync(path.join(tmp, "site/js/track/circuit-meta.js"), "utf8"), sandbox, { filename: path.join(tmp, "site/js/track/circuit-meta.js") });
    assert.equal(sandbox.window.TrackDefs.length, 1);
    assert.equal(sandbox.window.TrackDefs[0].id, "chosen");
    assert.equal(sandbox.window.TrackDefs[0].name, "Selected source");
    assert.equal(sandbox.window.TrackDefs[0].path, undefined, "staging renders metadata, not the full circuit payload");

  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
});

test("stageSite skips STAGE_EXCLUDE paths and keeps their siblings", () => {
  assert.equal(stageExcluded("assets/atlases"), true);
  assert.equal(stageExcluded("assets/atlases/atlas-arch-albedo.png"), true);
  assert.equal(stageExcluded("assets/atlases-old/x.png"), false);
  assert.equal(stageExcluded("assets/pack/mat-albedo-128.png"), false);
  const tmp = mkTmpDir("exclude-stage-");
  const root = path.join(tmp, "source"), dest = path.join(tmp, "site");
  const put = (rel) => {
    fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
    fs.writeFileSync(path.join(root, rel), "fixture\n");
  };
  try {
    for (const name of STAGE_ROOT_FILES) put(name);
    for (const name of STAGE_DIRS) fs.mkdirSync(path.join(root, name), { recursive: true });
    put("assets/atlases/atlas-arch-albedo.png");
    put("assets/atlases/README.md");
    put("assets/pack/mat-albedo-128.png");
    stageSite(dest, { root, build: false });
    assert.equal(fs.existsSync(path.join(dest, "assets/atlases")), false);
    assert.equal(fs.existsSync(path.join(dest, "assets/pack/mat-albedo-128.png")), true);
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
});

test("All Learn lesson frames and local dependencies stage with bare offline URLs", () => {
  const assets = new Set();
  for (const id of fs.readdirSync(path.join(ROOT, "learn"), { withFileTypes: true }).filter(entry => entry.isDirectory()).map(entry => entry.name)) {
    const dir = "learn/" + id;
    const entry = dir + "/index.html";
    assets.add(entry);
    for (const [, rel] of read(entry).matchAll(/(?:href|src)="([^":]+)"/g)) {
      assets.add(path.posix.join(dir, rel));
    }
  }
  const tmp = mkTmpDir("learn-stage-");
  const root = path.join(tmp, "source"), dest = path.join(tmp, "site");
  try {
    for (const dir of STAGE_DIRS) fs.mkdirSync(path.join(root, dir), { recursive: true });
    for (const name of STAGE_ROOT_FILES) fs.writeFileSync(path.join(root, name), "");
    for (const asset of assets) {
      fs.mkdirSync(path.dirname(path.join(root, asset)), { recursive: true });
      fs.copyFileSync(path.join(ROOT, asset), path.join(root, asset));
    }
    stageSite(dest, { root, build: false });
    for (const asset of assets) {
      assert.equal(fs.readFileSync(path.join(dest, asset), "utf8"), read(asset), asset);
    }
    const cacheEntries = new Set(Array.from(sw.matchAll(/^\s*"([^"\n]+)",$/gm), ([, url]) => url));
    const shared = ["js/core/mat4.js", "js/data/telemetry-model.js"];
    for (const asset of shared) assert.ok(assets.has(asset), asset + " is loaded by a lesson");
    const shellScripts = new Set(Array.from(read("index.html").matchAll(/<script[^>]* src="([^"?]+)\?v=[^"]+"/g), ([, src]) => src));
    assert.ok(shellScripts.has(shared[0]), "the shell loads a versioned copy of mat4");
    const cachedData = LAZY_DATA.filter(asset => cacheEntries.has(asset));
    assert.ok(new Set(cachedData).has(shared[1]), "Data Hub precaches the shared telemetry model");
    const bare = [...assets].filter(asset => !shared.includes(asset));
    assert.deepEqual(bare.filter(asset => !SW_LEARN.includes(asset) || !cacheEntries.has(asset)), []);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

/* What the real worker answers for one bare same-origin URL: `caches` is { name: { path: body } }, `net` a body or
 * null (offline). Resolves to the body text, or null when the worker has only an error. */
async function workerAnswer(rel, caches, net) {
  const base = "https://apex.test/";
  const stores = new Map(Object.entries(caches).map(([name, files]) =>
    [name, new Map(Object.entries(files).map(([file, body]) => [new URL(file, base).href, body]))]));
  const keyOf = (req) => new URL(typeof req === "string" ? req : req.url, base).href;
  const listeners = {};
  const self = {
    location: { origin: "https://apex.test", hostname: "apex.test", href: base + "sw.js?v=321" },
    addEventListener(type, fn) { listeners[type] = fn; },
  };
  const get = (store, req) => (store?.has(keyOf(req)) ? new Response(store.get(keyOf(req))) : undefined);
  const context = vm.createContext({
    URL, Request, Response, AbortController, setTimeout, clearTimeout, self,
    caches: {
      keys: async () => [...stores.keys()],
      match: async (req, opts) => get(stores.get(opts?.cacheName), req),
      open: async (name) => ({ match: async (req) => get(stores.get(name), req), put: async () => {} }),
    },
    fetch: async (req) => {
      if (net === null) throw new TypeError("offline");
      return keyOf(req).includes("version.json") ? Response.json({ build: 321 }) : new Response(net);
    },
  });
  vm.runInContext(sw, context, { filename: path.join(ROOT, "sw.js") });
  let answer;
  const waits = [];
  listeners.fetch({ request: new Request(base + rel), respondWith(p) { answer = p; }, waitUntil(p) { waits.push(p); } });
  const res = await answer;
  await Promise.all(waits);
  return res.ok ? res.text() : null;
}

// #15227: a bare URL has no `?v=` to tell builds apart, so the worker needs a rule for it: a seed, the learn-script
// lookup, or car-studio's own-generation-first order. Both sweeps ask the real worker, not its source text.
test("every car-studio module js/ can import by bare URL is never an older build's copy while online", async () => {
  const modules = new Set();
  for (const file of walk("js")) {
    for (const [, lit] of read(file).matchAll(/["'`](?:\.\.\/)*(car-studio\/[^"'`\s]*)["'`]/g)) {
      if (!lit.endsWith("/")) modules.add(lit);
      else for (const name of fs.readdirSync(path.join(ROOT, lit))) if (name.endsWith(".mjs")) modules.add(lit + name);
    }
  }
  assert.ok(modules.has("car-studio/garage.mjs") && modules.has("car-studio/race.mjs"), "the sweep sees both importers");
  const settled = { __apex_install_settled__: "settled" };
  for (const rel of modules) {
    assert.ok(fs.existsSync(path.join(ROOT, rel)), rel + " exists");
    const old = { "apex26-320": { ...settled, [rel]: "OLD" }, "apex26-321": settled };
    assert.equal(await workerAnswer(rel, old, "NEW"), "NEW", rel + " while online");
    assert.equal(await workerAnswer(rel, old, null), "OLD", rel + " while offline");
  }
});

test("every script a lesson injects by bare URL is answered offline from the shell's cache", async () => {
  const seeds = new Set(Array.from(sw.matchAll(/^\s*"([^"\n]+)",$/gm), ([, url]) => url));
  const injected = new Set();
  for (const file of walk("learn")) {
    for (const [, rel] of read(file).matchAll(/\.src\s*=\s*["'`]([^"'`:]+\.m?js)["'`]/g)) {
      injected.add(path.posix.join(path.posix.dirname(file), rel));
    }
  }
  assert.ok(injected.has("js/physics/consts.js"), "the sweep sees the Aero lab's injected script");
  const unanswered = [];
  for (const rel of injected) {
    assert.ok(fs.existsSync(path.join(ROOT, rel)), rel + " exists");
    if (rel.startsWith("learn/") && seeds.has(rel)) continue;   // js/ seeds are filed under ?v=, so a bare js/ URL misses them
    const tag = html.match(new RegExp(`<script[^>]* src="${rel.replaceAll(".", "\\.")}\\?v=[^"]+"`))?.[0];
    const cache = { "index.html": html, __apex_install_settled__: "settled" };
    if (tag) cache[tag.match(/src="([^"]+)"/)[1]] = "PINNED";
    if (await workerAnswer(rel, { "apex26-321": cache }, null) !== "PINNED") unanswered.push(rel);
  }
  assert.deepEqual(unanswered, [], "offline the worker has no copy for these: add them to matchLearnScript in sw.js");
});

test("stampStaged re-stamps a staged tree with a new sha in place (#10916 G207)", (t) => {
  const dest = path.join(mkTmpDir("restamp-"), "site");
  t.after(() => fs.rmSync(path.dirname(dest), { recursive: true, force: true }));
  stageSite(dest, { root: ROOT });
  const first = "0123456789abcdef0123456789abcdef01234567";
  const second = "fedcba9876543210fedcba9876543210fedcba98";
  stampStaged(dest, { at: 4300, sha: first });
  assert.equal(stampStaged(dest, { at: 4301, sha: second }), 4301, "a second stamp with a new --sha must not throw");
  const html = fs.readFileSync(path.join(dest, "index.html"), "utf8");
  const metas = [...html.matchAll(/<meta name="apex-sha" content="([^"]*)">/g)].map((m) => m[1]);
  assert.deepEqual(metas, [second], "one apex-sha meta, replaced in place, not appended");
});
