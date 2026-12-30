// load-order.test.mjs — asserts index.html / tools/carview.html against the
// single source of truth in tools/manifest.cjs.
//
// The tag blocks, sw.js's precache seed and js/roster.js are GENERATED from
// the manifest by tools/gen/gen-shell.mjs; this test makes divergence impossible
// to ship:
//   - every generated block is byte-identical to a fresh `gen-shell` run
//   - the <script> sequence must equal MANIFEST.FULL exactly (order included)
//   - the stylesheet <link> sequence must equal MANIFEST.CSS
//   - every ?v= token is the literal `dev` (hashes are stamped at deploy)
//   - the shell build meta and version.json generation must match
//   - every file under js/**/*.js must appear in FULL ∪ DEFERRED ∪ LAZY_*
//     (no forgotten tags, no dead files) — catches "created the file but
//     forgot the manifest entry"
//   - every HARD_EDGES pair must be ordered in FULL (eval-time dependencies)
//   - LAZY_AGENT has no <script> tag and is not SW-optional (V8 full-compiles
//     install puts)
//   - tools/carview.html's tags must equal MANIFEST.CARVIEW
//   - TRACK_VM entries must exist and appear in FULL
//
// Run: node --test tests/unit/load-order.test.mjs   (part of npm run test:tooling)

import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { createHash } from "node:crypto";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";
import vm from "node:vm";
import { absSrc } from "../helpers/abs-src.mjs";

import { stale as genShellStale, inlineScripts } from "../../tools/gen/gen-shell.mjs";
import { checkRepo as checkModuleBoundaries, checkSource as checkBoundarySource, checkFunctionSource,
  scanRepo as scanGlobalRepo, scanSource, scanSourceUncached, buildGraph, checkGraph } from "../../tools/check/scan-globals.mjs";
import { ROOT } from "../helpers/root.mjs";
import { mkTmpDir } from "../helpers/tmp-dir.mjs";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

const require = createRequire(import.meta.url);
const MANIFEST = require("../../tools/manifest.cjs");

test("selected classic-script modules obey explicit capability boundaries", () => {
  const result = checkModuleBoundaries(ROOT);
  assert.ok(result.checked.length >= 3, "keep a useful initial contract set");
  assert.deepEqual(result.violations, []);
});

test("scan-globals boundary CLI checks contracts while default JSON retains graph behavior", () => {
  const run = (...args) => {
    const child = spawnSync(process.execPath, ["tools/check/scan-globals.mjs", ...args], { cwd: ROOT, encoding: "utf8", maxBuffer: 16 * 1024 * 1024, timeout: 90000 });
    assert.equal(child.error, undefined);
    assert.equal(child.status, 0, child.stderr);
    return child.stdout;
  };
  const boundary = JSON.parse(run("--boundaries", "--json"));
  assert.deepEqual(boundary, checkModuleBoundaries(ROOT));
  assert.ok(boundary.checked.some((identity) => identity.includes("#createTransport")), "private policy contract is included");
  assert.equal(run("--boundaries").trim(), `module boundaries: ${boundary.checked.length} checked, 0 violations`);
  // In-process first: it fills the shared per-file result cache, so the child parses nothing twice (#15430).
  const exportedGraph = buildGraph(scanGlobalRepo(ROOT));
  const graph = JSON.parse(run("--json"));
  // Graph production timestamps describe separate calls, not structural changes.
  delete graph.generatedAt; delete exportedGraph.generatedAt;
  assert.deepEqual(graph, exportedGraph, "default CLI still exposes the original graph exports");
});

test("the cached global scan equals a fresh parse and still fails on a planted load-order violation (#15430)", () => {
  const saved = process.env.APEX_LINT_CACHE;
  const root = mkTmpDir("scan-globals-");
  process.env.APEX_LINT_CACHE = join(root, "cache");
  try {
    const src = `const A = (() => { const w = window["B"]; window[key] = 1;\n return () => { window.C = D; typeof E; }; })();`;
    const want = scanSourceUncached(src, "a.js");
    assert.deepEqual([...want.evalReads].sort(), ["B", "key"]);
    assert.deepEqual([want.bracketLiteral, want.unscannable], [[{ line: 1, name: "B" }], [{ line: 1, site: "window[key]" }]]);
    assert.deepEqual([scanSource(src, "a.js"), scanSource(src, "a.js")], [want, want], "miss, then hit");
    assert.equal(readdirSync(join(root, "cache", "scan-globals")).length, 1, "the second call was a hit");

    const catalog = { FULL: ["reader.js", "provider.js"], DEFERRED: {} };
    const put = (body) => writeFileSync(join(root, "reader.js"), body);
    const violations = () => checkGraph(scanGlobalRepo(root, { catalog })).toposort;
    writeFileSync(join(root, "provider.js"), "const Provider = { x: 1 };");
    put("const Reader = () => Provider.x;");
    assert.deepEqual([violations(), violations()], [[], []], "a call-time read is fine, cold and cached");
    put("const Reader = Provider.x;");
    assert.deepEqual(violations(), [{ file: "reader.js", name: "Provider", providers: ["provider.js"] }], "an edit misses the cache");
    assert.equal(violations().length, 1, "a cached violation still fails");
  } finally {
    if (saved === undefined) delete process.env.APEX_LINT_CACHE; else process.env.APEX_LINT_CACHE = saved;
    rmSync(root, { recursive: true, force: true });
  }
});

const pureFixtureContract = { export: "Pure", globals: { Math: ["imul"], Object: ["freeze"] } };
const fixture = (body) => `const Pure = (() => { ${body}; return {}; })(); Object.freeze(Pure);`;

test("boundary resolution permits lexical shadows and ignores property names, strings and comments", () => {
  assert.deepEqual(checkBoundarySource(fixture(`
    // fetch, G.player and window are prose, not dependencies
    const label = "document.body";
    function helper(fetch, G) { return { window: fetch, player: G.player }; }
    const n = Math.imul(3, 7);
  `), pureFixtureContract), []);
});

test("boundary rejects effect/domain access inside deferred bodies and typeof probes", () => {
  for (const body of ["function later() { return fetch('/x'); }", "function later() { return G.player; }",
    "const exists = typeof document !== 'undefined'", "const n = Math.random()",
    "const { random } = Math", "const alias = Math; alias.random()", "toString()"] ) {
    const violations = checkBoundarySource(fixture(body), pureFixtureContract, "fixture.js");
    assert.ok(violations.some((v) => v.rule === "global"), body);
    assert.ok(violations.every((v) => v.file === "fixture.js" && v.line > 0 && v.column > 0));
  }
});

test("boundary rejects window aliases, computed global access and code-generation escapes", () => {
  for (const body of ["const w = window; w['fetch']('/x')", "globalThis[key]()", "self.fetch('/x')",
    "eval('G.player')", "const e = eval; e('fetch()')", "new Function('return window')()",
    "Math[key](1)", "const root = this", "import('./effect.js')", "({}).constructor.constructor('return this')()"] ) {
    assert.ok(checkBoundarySource(fixture(body), pureFixtureContract).length > 0, body);
  }
});

test("boundary rejects writes through permitted globals, extra exports and syntax errors", () => {
  for (const body of ["Math.imul = () => 1", "Math.imul.x++", "delete Math.imul", "Math = {}"] ) {
    assert.ok(checkBoundarySource(fixture(body), pureFixtureContract).some((v) => v.rule === "global-write"), body);
  }
  assert.ok(checkBoundarySource(`${fixture("")} const Extra = {};`, pureFixtureContract).some((v) => v.rule === "exports"));
  assert.ok(checkBoundarySource("const Pure = (", pureFixtureContract).some((v) => v.rule === "parse"));
  assert.throws(() => checkBoundarySource(fixture(""), { export: "Pure", globals: { window: ["<value>"] } }), /invalid permitted/);
  const missingFixture = ["js", "core", "does-not-exist.js"].join("/");
  const missing = checkModuleBoundaries(ROOT, { modules: { [missingFixture]: pureFixtureContract }, functions: {} });
  assert.equal(missing.violations[0].rule, "source");
});

test("private function boundaries reject captured domain/effect globals and ambient clocks", () => {
  const contract = { globals: { Date: ["parse"] } };
  const wrapper = (body) => `const Outer = (() => { const Career = {}, Parts = {};\n  function policy(effects) { ${body} }\n  return {}; })();`;
  for (const body of ["return Career.hash(1)", "return Parts.resolveSetup({})", "return fetch('/x')",
    "return Date.now()", "return new Date()", "return Date()", "const clock = Date; return clock.now()"] ) {
    const violations = checkFunctionSource(wrapper(body), "policy", contract, "private.js");
    assert.ok(violations.some((v) => v.rule === "global" && v.scope === "policy"), body);
    assert.ok(violations.every((v) => v.line === 2), "diagnostic retains original line");
  }
  assert.deepEqual(checkFunctionSource(wrapper("return Date.parse(effects.header) - effects.now()"), "policy", contract), []);
  assert.deepEqual(checkFunctionSource(wrapper("const Career = effects; return Career.hash()"), "policy", contract), [], "injected/local names resolve lexically");
  assert.equal(checkFunctionSource(wrapper("return 1"), "missing", contract)[0].rule, "function");
  assert.equal(checkFunctionSource(`${wrapper("return 1")} function policy() {}`, "policy", contract)[0].rule, "function");
  assert.throws(() => checkBoundarySource(fixture(""), { export: "Pure", globals: { Date: ["now"] } }), /invalid permitted/);
});

test("collection capabilities permit indexing only where explicitly contracted", () => {
  const contract = { globals: { TABLE: ["length", "<index>"] } };
  assert.deepEqual(checkFunctionSource("function policy(i) { return TABLE[i % TABLE.length]; }", "policy", contract), []);
  assert.ok(checkFunctionSource("function policy(i) { return TABLE.map(i); }", "policy", contract).some((v) => v.rule === "global"));
  assert.ok(checkFunctionSource("function policy(i) { TABLE[i] = 1; }", "policy", contract).some((v) => v.rule === "global-write"));
});

test("boundary distinguishes nested assignment targets from computed keys and defaults", () => {
  for (const body of [
    "({ x: Math.imul } = input)", "[Math.imul] = input", "({ x: { y: Math.imul = fallback } } = input)",
    "({...Math.imul} = input)", "[...Math.imul] = input", "for (Math.imul of input) {}",
    "for (Math.imul in input) {}", "for ({x: Math.imul} of input) {}",
  ]) {
    const source = fixture(`const input = [], fallback = 0; ${body}`);
    assert.ok(checkBoundarySource(source, pureFixtureContract).some((v) => v.rule === "global-write"), body);
  }
  const reads = fixture(`
    const input = {}, output = {}; let local;
    ({ [Math.imul(1, 2)]: local = Math.imul(3, 4) } = input);
    output[Math.imul(2, 3)] = 1;
    for (output[Math.imul(1, 2)] of []) {}
  `);
  assert.deepEqual(checkBoundarySource(reads, pureFixtureContract), [], "keys/default RHS remain reads, not global writes");
});

// Extracted list blocks carry inline comments, and a bare /"…"/g pull treats a
// quoted phrase INSIDE a comment as a listed file — a round-6 audit measured
// the sw.js optional set capturing 'no side world' from a comment, meaning a
// DEFERRED file named only in prose would satisfy the precache lockstep (the
// exact build-895 failure this guard exists to prevent). Strip comments first.
function stripComments(block) {
  return block.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/[^\n]*/g, "");
}

const indexHtml = readFileSync(join(ROOT, "index.html"), "utf8");

// Same double-quoted attribute parse sw.js relies on at install time.
function parseTags(html, attrRe) {
  const out = [];
  for (const m of html.matchAll(attrRe)) out.push(m[1]);
  return out;
}
const scriptSrcs = parseTags(indexHtml, /<script[^>]*\bsrc="([^"]+)"/g);
const linkHrefs = parseTags(indexHtml, /<link[^>]*\brel="stylesheet"[^>]*\bhref="([^"]+)"/g);

const stripV = (u) => u.replace(/\?v=[A-Za-z0-9._-]+$/, "");

test("companion screens load the storage and arrangement owners in dependency order", () => {
  const owners = ["js/career/save-migrate.js", "js/core/store.js", "js/ui/screen-regions.js",
    "js/ui/screen-placement.js", "js/ui/screen-arranger.js"];
  for (const page of ["controller.html", "overlay.html"]) {
    const tags = parseTags(readFileSync(join(ROOT, page), "utf8"), /<script[^>]*\bsrc="([^"]+)"/g).map(stripV);
    assert.deepEqual(tags.filter(src => owners.includes(src)), owners, page);
  }
});

test("overlay.html script tags equal MANIFEST.OVERLAY_ROSTER: same order, same plain/defer kind", () => {
  const html = readFileSync(join(ROOT, "overlay.html"), "utf8");
  const tags = [...html.matchAll(/<script\b([^>]*)\bsrc="([^"]+)"[^>]*><\/script>/g)]
    .map((m) => ({ file: stripV(m[2]), defer: /\bdefer\b/.test(m[1]) }));
  assert.deepEqual(tags, MANIFEST.OVERLAY_ROSTER, "run `node tools/gen/gen-shell.mjs`");
  // render.js boots at parse time and reads <main> above it: never convert the plain scripts to defer.
  assert.deepEqual(tags.slice(0, 4).map((t) => t.defer), [false, false, false, false]);
  assert.ok(tags.slice(4).every((t) => t.defer));
  // the companion tail is ONE constant shared with controller.html
  for (const list of [MANIFEST.CONTROLLER, MANIFEST.OVERLAY_ROSTER.map((t) => t.file)])
    assert.deepEqual(list.filter((f) => MANIFEST.COMPANION_TAIL.includes(f)), MANIFEST.COMPANION_TAIL);
});

test("index.html script sequence equals MANIFEST.FULL", () => {
  assert.deepEqual(scriptSrcs.map(stripV), MANIFEST.FULL);
});

test("index.html stylesheet sequence equals MANIFEST.CSS", () => {
  assert.deepEqual(linkHrefs.map(stripV), MANIFEST.CSS);
});

// THE ONE DRIFT CHECK. index.html's tag blocks, carview's tags, sw.js's optional
// seed and js/roster.js are projections of the manifest; a hand edit inside a
// generated block, or a manifest edit without a regeneration, shows up here as
// the first differing line.
// L8-f: the CSP is generated (tools/gen/gen-shell.mjs cspFor), sits before every
// script it governs, and is the strictest the shell boots under: no script
// origin but ours and the Spotify SDK, no eval (WASM only), no plugins, no <base>,
// and (SEC2-7) no 'unsafe-inline' for scripts: one sha256 per inline <script>.
const cspOf = (html) => {
  const m = html.match(/<meta http-equiv="Content-Security-Policy" content="([^"]*)">/);
  assert.ok(m, "the page carries the generated CSP meta");
  return { at: m.index, text: m[1], dir: Object.fromEntries(m[1].split(/;\s*/).map((d) => { const [k, ...v] = d.split(/\s+/); return [k, v]; })) };
};
const sha = (t) => `'sha256-${createHash("sha256").update(t.replace(/\r\n?/g, "\n"), "utf8").digest("base64")}'`;
const inlineBodies = inlineScripts;

test("CSP hashing ignores HTML prose but preserves script text exactly", () => {
  const body = '\nconst prose = "<!-- keep this -->";\nconst label = "<script>";\n';
  assert.deepEqual(inlineScripts(`<!-- an external <script> races first paint -->
    <!-- <script>not executable</script> -->
    <div title="<script>also not executable</script>"></div>
    <script data-src="inline" title="src='fake' >">${body}</script>
    <SCRIPT SRC="external.js">ignored</SCRIPT>
    <script src>also external</script>
    <script>\r\nsecond();\r</script >`), [body, "\nsecond();\n"]);
});

test("CSP hashing skips script-shaped text in raw text and RCDATA elements", () => {
  const containers = ["style", "textarea", "title", "xmp", "iframe", "noembed", "noframes", "noscript"];
  const html = containers.map((tag) => `<${tag}><script>fake();</script></${tag}>`).join("");
  assert.deepEqual(inlineScripts(`${html}<script>real();</script><plaintext><script>fake();</script>`), ["real();"]);
});

test("the real prepaint preferences script has its own allowed hash", () => {
  // Extract this exact standalone script independently of the generator's
  // tokenizer: the preceding prose contains the literal <script> that broke it.
  const marker = indexHtml.indexOf("<!-- BODY DENSITY, BEFORE");
  assert.ok(marker >= 0);
  const afterComment = indexHtml.indexOf("-->", marker) + 3;
  const start = indexHtml.indexOf("<script>", afterComment) + "<script>".length;
  const body = indexHtml.slice(start, indexHtml.indexOf("</script>", start));
  assert.ok(body.includes('localStorage.getItem("apex26.motion")'));
  assert.ok(cspOf(indexHtml).dir["script-src"].includes(sha(body)),
    "prepaint preferences must run under the shipped CSP, without Playwright bypass");
});

test("the shell's Content-Security-Policy is generated, first, and strict where it can be", async () => {
  const { cspFor } = await import("../../tools/gen/gen-shell.mjs");
  const html = readFileSync(join(ROOT, "index.html"), "utf8");
  const { at, text, dir } = cspOf(html);
  assert.equal(text, cspFor(html), "the meta is the generated one");
  assert.ok(at < html.indexOf("<script"), "before the first <script>, or that script is ungoverned");
  assert.deepEqual(dir["object-src"], ["'none'"]);
  assert.deepEqual(dir["base-uri"], ["'self'"]);
  assert.ok(!dir["script-src"].includes("'unsafe-eval'"), "no eval; Rapier needs only 'wasm-unsafe-eval'");
  assert.ok(dir["script-src"].includes("'wasm-unsafe-eval'"));
  const origins = dir["script-src"].filter((s) => /^https?:/.test(s));
  assert.deepEqual(origins, ["https://sdk.scdn.co", "https://browser.sentry-cdn.com"], "the only third-party scripts are the Spotify SDK and the pinned Sentry bundle (tests/unit/sentry-shell.test.mjs)");
  // Every absolute script URL the game injects is allowed by script-src.
  const spotify = readFileSync(join(ROOT, "js/audio/spotify.js"), "utf8");
  for (const u of spotify.match(/https:\/\/[a-z.]+\/[\w./-]+\.js/g) || []) assert.ok(origins.includes(new URL(u).origin), u);
  assert.deepEqual(dir["frame-src"], ["'self'", "https://sdk.scdn.co"],
    "cockpit-view.html may embed without allowing arbitrary frame origins");
  // The Nostr relays are wss:, the data APIs https: — both inside connect-src.
  assert.ok(dir["connect-src"].includes("https:") && dir["connect-src"].includes("wss:"));
});

// #5993: every other ROOT page ships the same generated policy, with its own
// inline-script hashes (none for overlay and cockpit-view), before its first <script>.
for (const page of ["overlay.html", "bench.html", "cockpit-view.html"]) {
  test(`${page}: carries the shell's generated CSP before any script`, async () => {
    const { cspFor } = await import("../../tools/gen/gen-shell.mjs");
    const html = readFileSync(join(ROOT, page), "utf8");
    const { at, text, dir } = cspOf(html);
    assert.equal(text, cspFor(html), "the meta is the generated one (run `node tools/gen/gen-shell.mjs`)");
    assert.ok(at < html.indexOf("<script"), "before the first <script>, or that script is ungoverned");
    assert.ok(!dir["script-src"].includes("'unsafe-inline'") && !dir["script-src"].includes("'unsafe-eval'"));
    assert.deepEqual(dir["object-src"], ["'none'"]);
    assert.deepEqual(dir["script-src"].filter((s) => s.startsWith("'sha256-")).sort(),
      [...new Set(inlineBodies(html).map(sha))].sort(), "script-src hashes == the inline scripts' hashes");
  });
}

// SEC2-7: an injected <img onerror=…> or <script> is the stored-XSS class the
// 2026-09-24 sweep fixed; 'unsafe-inline' in script-src would let it run again.
for (const page of ["index.html", "controller.html"]) {
  test(`${page}: script-src has no 'unsafe-inline' and one sha256 per inline <script>`, () => {
    const html = readFileSync(join(ROOT, page), "utf8");
    const { at, dir } = cspOf(html);
    const src = dir["script-src"];
    assert.ok(!src.includes("'unsafe-inline'"), "script-src must not allow inline");
    assert.ok(!src.includes("'unsafe-hashes'"), "no attribute-handler escape hatch either");
    const bodies = inlineBodies(html);
    assert.ok(bodies.length >= 4, "the inline scripts were found");
    const hashes = src.filter((s) => s.startsWith("'sha256-"));
    assert.deepEqual([...hashes].sort(), [...new Set(bodies.map(sha))].sort(),
      "script-src hashes == the inline scripts' hashes (run `node tools/gen/gen-shell.mjs`)");
    assert.equal(new Set(hashes).size, hashes.length, "no duplicate hash");
    assert.ok(at < html.indexOf("<script"), "CSP precedes the first <script>");
    // A handler attribute (onload=, onclick=) is inline script CSP now blocks.
    const tags = html.replace(/<script\b[\s\S]*?<\/script>/gi, "").replace(/<!--[\s\S]*?-->/g, "");
    assert.deepEqual(tags.match(/<[a-z][^>]*\s on[a-z]+\s*=/gi) || [], [], "no inline event-handler attributes");
    // bump-cache rewrites src=/href="…?v=…" anywhere in the page text; an inline
    // script holding one would change after its hash was taken.
    for (const b of bodies) assert.deepEqual(b.match(/\b(?:src|href)="[^"?#]+\?v=[A-Za-z0-9._-]+"/g) || [], []);
  });
}

// Playwright injects addInitScript / addScriptTag({content}) as unhashed inline
// scripts; the suite must bypass CSP or Smoke/TLX/selected go red on the
// console scrape. The production meta stays strict (players are unaffected).
test("Playwright bypasses CSP so the harness init scripts still run", () => {
  const cfg = readFileSync(join(ROOT, "playwright.config.js"), "utf8");
  assert.match(cfg, /\bbypassCSP:\s*true\b/,
    "playwright.config.js needs bypassCSP: true while script-src has no 'unsafe-inline'");
});

test("deferred stylesheets flip print→all from the hashed script, not an onload= attribute", async () => {
  const { DEFER_CSS_SCRIPT } = await import("../../tools/gen/gen-shell.mjs");
  const html = readFileSync(join(ROOT, "index.html"), "utf8");
  assert.ok(html.includes(DEFER_CSS_SCRIPT), "the flipper is in the shell");
  assert.ok(html.indexOf(DEFER_CSS_SCRIPT) > html.lastIndexOf('media="print">'), "after the last deferred <link>");
});

// #5394 row 1: a VM run of the shipped flipper against stub links.
async function runFlipper(links) {
  const vm = await import("node:vm");
  const { DEFER_CSS_SCRIPT } = await import("../../tools/gen/gen-shell.mjs");
  const body = DEFER_CSS_SCRIPT.replace(/^<script>/, "").replace(/<\/script>$/, "");
  const frames = [];
  const raf = (fn) => frames.push(fn);
  const win = { on: {}, requestAnimationFrame: raf, addEventListener(t, fn) { (this.on[t] = this.on[t] || []).push(fn); } };
  const asked = [];
  const ctx = { document: { querySelectorAll: (sel) => { asked.push(sel); return links; } }, requestAnimationFrame: raf, window: win };
  vm.runInNewContext(body, ctx, { filename: "gen-shell.mjs:DEFER_CSS_SCRIPT" });
  return { frames, win, asked };
}
function stubLink(loaded) {
  let writes = 0, media = "print";
  return { sheet: loaded ? {} : null, on: {}, get writes() { return writes; },
    get media() { return media; }, set media(v) { writes++; media = v; },
    addEventListener(t, fn) { (this.on[t] = this.on[t] || []).push(fn); } };
}

test("#5394: the deferred sheets flip together, in one frame, once every one has loaded or failed", async () => {
  const links = [stubLink(true), stubLink(false), stubLink(false), stubLink(false)];
  const { frames, win } = await runFlipper(links);
  const medias = () => links.map((l) => l.media).join();
  assert.equal(medias(), "print,print,print,print", "an already-loaded sheet waits for the rest");
  links[1].on.load[0]();
  links[2].on.error[0]();
  assert.equal(frames.length, 0, "no frame while one sheet is still loading");
  assert.equal(medias(), "print,print,print,print");
  links[3].on.load[0]();
  assert.equal(frames.length, 1, "exactly one frame is asked for");
  assert.equal(medias(), "print,print,print,print", "the flip waits for that frame");
  frames[0]();
  assert.equal(medias(), "all,all,all,all", "every sheet flips in the one frame (a failed one too)");
  win.on.load.forEach((fn) => fn());
  assert.deepEqual(links.map((l) => l.writes), [1, 1, 1, 1], "window load after the frame writes nothing again");
});

test("#5394: a sheet that failed before the flipper ran cannot hold the rest on print", async () => {
  // Already errored: no .sheet, and its error event fired before the listener existed.
  const links = [stubLink(true), stubLink(false)];
  const { frames, win } = await runFlipper(links);
  assert.equal(frames.length, 0);
  assert.equal(win.on.load.length, 1, "window load is the backstop");
  win.on.load[0]();
  assert.deepEqual(links.map((l) => l.media), ["all", "all"], "window load (every sheet settled) flips them all");
});

// #5394 row 2: route sheets (MANIFEST.CSS_ROUTE) stay on print until one of their screens is shown.
test("#5394: route sheets carry data-route in the shell and the boot flipper never selects them", async () => {
  const { CSS_ROUTE, CSS_DEFERRED } = MANIFEST;
  const html = readFileSync(join(ROOT, "index.html"), "utf8");
  const tags = [...html.matchAll(/<link rel="stylesheet" href="([^"?]+)\?v=dev"([^>]*)>/g)];
  const route = Object.fromEntries(tags.filter((m) => / data-route="/.test(m[2]))
    .map((m) => [m[1], m[2].match(/ data-route="([^"]*)"/)[1].split(" ")]));
  assert.deepEqual(route, CSS_ROUTE, "every route tag, and only those, names the manifest's roots");
  assert.deepEqual(Object.keys(CSS_ROUTE).filter((f) => !CSS_DEFERRED.includes(f)), [], "every route sheet is a deferred (print) sheet");
  // Each root is a static shell element, or one a named module builds (podium-beat.js makes #ceremony-podium).
  const BUILT = ["ceremony-podium"];
  const missing = [...new Set(Object.values(CSS_ROUTE).flat())].filter((id) => !BUILT.includes(id) && !html.includes(`id="${id}"`));
  assert.deepEqual(missing, [], "a route root the shell does not hold");
  const { asked } = await runFlipper([]);
  assert.deepEqual(asked, ['link[rel="stylesheet"][media="print"]:not([data-route])'], "the flipper leaves route tags alone");
});

function routeWorld(linkSpec, els) {
  const links = linkSpec.map(([href, ids]) => ({ href, media: "print", dataset: { route: ids } }));
  let observer = null, disconnected = 0;
  const timers = [], idles = [];
  const ctx = vm.createContext({
    console, Promise, queueMicrotask, URLSearchParams,
    ApexRoster: { DEFERRED: {}, DEFERRED_EDGES: [], LAZY_EDGES: [], LAZY_RACE: [], SCENERY_DIR: "js/circuits/scenery" },
    localStorage: { getItem() { return null; } }, navigator: { userAgent: "apex-game-vm" },
    location: { search: "", hostname: "example.com" }, Log: { warn() {}, info() {}, error() {} },
    setTimeout: (fn, ms) => { timers.push([fn, ms]); return timers.length; }, clearTimeout() {},
    requestIdleCallback: (fn) => { idles.push(fn); },
    MutationObserver: class { constructor(cb) { this.cb = cb; observer = this; } observe(t, o) { this.opts = o; } disconnect() { disconnected++; } },
    document: { documentElement: {},
      querySelectorAll: (sel) => (sel === 'link[rel="stylesheet"][data-route][media="print"]' ? links.filter((l) => l.media === "print")
        : sel.split(",").map((s) => els[s.slice(1)]).filter(Boolean)) },
  });
  ctx.window = ctx;
  vm.runInContext(readFileSync(join(ROOT, "js/core/lazy-bundles.js"), "utf8") + "\nthis.LazyBundles = LazyBundles;", ctx,
    { filename: absSrc("js/core/lazy-bundles.js") });
  const lb = ctx.LazyBundles.create({ els: {}, loadBackendScripts: async () => true, getContext: () => ({}) });
  const show = (el, attr) => { if (attr === "open") el.open = true; else el.hidden = false; observer.cb([{ target: el }]); };
  return { lb, links, timers, idles, show, observer: () => observer, disconnected: () => disconnected,
    medias: () => links.map((l) => l.media).join() };
}

test("#5394: a route sheet flips on the first reveal of one of its roots, before that frame paints", () => {
  const els = { career: { id: "career", hidden: true }, quali: { id: "quali", hidden: true, open: false },
    results: { id: "results", hidden: true, open: false }, hud: { id: "hud", hidden: true } };
  const w = routeWorld([["css/career.css", "career quali"], ["css/data.css", "datahub results"], ["css/career-experience.css", "career results"]], els);
  assert.equal(JSON.stringify(w.observer().opts), JSON.stringify({ subtree: true, attributes: true, attributeFilter: ["hidden", "open"] }));
  assert.equal(w.medias(), "print,print,print", "nothing shown yet: every route sheet stays on print");
  w.show(els.hud);
  assert.equal(w.medias(), "print,print,print", "a screen that is no route root flips nothing");
  w.show(els.quali, "open");
  assert.equal(w.medias(), "all,print,print", "the quali dialog's open flips career.css only");
  w.show(els.results);
  assert.equal(w.medias(), "all,all,all", "results flips both sheets that style it");
  assert.equal(w.disconnected(), 1, "no route sheet left: the observer goes");
  assert.equal(w.lb.ensureRouteCss("career"), 0, "an already-flipped sheet is not written again");
});

test("#5394: a root already shown at install flips at once; the idle backstop flips the rest", () => {
  const els = { trackdesigner: { id: "trackdesigner", hidden: false } };
  const w = routeWorld([["css/editor.css", "trackdesigner"], ["css/photo-studio.css", "photo-studio"]], els);
  assert.equal(w.medias(), "all,print", "a deep-linked screen gets its sheet at install");
  const back = w.timers.find(([, ms]) => ms === 15000);
  assert.ok(back, "the backstop waits 15 s, so the title intro never pays it");
  back[0]();
  assert.equal(w.medias(), "all,print", "then it waits for idle");
  w.idles.at(-1)();
  assert.equal(w.medias(), "all,all", "idle after the backstop flips every route sheet left");
  assert.equal(w.disconnected(), 1);
});

test("every gen-shell block is byte-identical to a fresh generation", () => {
  const drift = genShellStale();
  assert.deepEqual(drift.map((d) => `${d.rel}\n${d.diff}`), [],
    "run `node tools/gen/gen-shell.mjs` — a generated block has been hand-edited or the manifest changed");
});

test("every asset tag reads ?v=dev and the shell generation matches version.json", () => {
  // Hashes are stamped by the deploy (pages.yml --apply --at N --root _site);
  // the committed shell must never carry them, or index.html goes back to
  // being rewritten on every js/css edit.
  const stale = [...scriptSrcs, ...linkHrefs].filter((u) => !u.endsWith("?v=dev"));
  assert.deepEqual(stale, [], "a tag carries something other than ?v=dev — run `node tools/gen/gen-shell.mjs`");
  const versionJson = JSON.parse(readFileSync(join(ROOT, "version.json"), "utf8"));
  const meta = indexHtml.match(/<meta\s+name="apex-build"\s+content="(\d+)"/);
  assert.ok(meta, "index.html must declare the shell generation");
  assert.equal(versionJson.build, Number(meta[1]), "version.json build must equal the shell generation");
});

test("controller.html carries the same apex-build generation marker as the shell", () => {
  // sw.js reads the marker before caching a navigation; the deploy stamps both
  // pages (tools/ci/bump-cache.mjs EXTRA_PAGES), so the repo copy must match.
  const ctl = readFileSync(join(ROOT, "controller.html"), "utf8");
  const m = ctl.match(/<meta\s+name="apex-build"\s+content="(\d+)"/);
  assert.ok(m, "controller.html must declare the build generation");
  assert.equal(m[1], indexHtml.match(/<meta\s+name="apex-build"\s+content="(\d+)"/)[1]);
});

test("__APEX_BUILD is derived, not a stale literal", () => {
  assert.ok(!/window\.__APEX_BUILD\s*=\s*[1-9]\d*/.test(indexHtml),
    "index.html must not hardcode window.__APEX_BUILD = <number> (the ?v= bump sed does not touch it)");
});

test("shell leaves menu pinch-zoom to the user and cancels iOS double-tap / driving gestures", () => {
  // The viewport meta carries NO zoom cap — neither `user-scalable=no` nor
  // `maximum-scale`. Both fail WCAG 1.4.4 (Resize text) the same way: W3C ACT
  // rule b4f0c3 fails any `maximum-scale` under 2, iOS has ignored it since
  // iOS 10, and Chrome Android honours it unless the player has dug out the
  // "Force enable zoom" accessibility opt-in. `user-scalable=no` was dropped
  // first; `maximum-scale=1` survived by oversight and only ever cost Android
  // low-vision players their pinch. Nothing about the DRIVING surface changed:
  // `#game` and the in-race HUD chrome set `touch-action: none` in CSS, and the
  // cancellers below kill double-tap page-wide and iOS GestureEvents only on
  // the driving surface. If a
  // zoom cap ever comes back, it needs an a11y argument in index.html, not a
  // relaxed assertion here.
  const m = indexHtml.match(/<meta\s+name="viewport"\s+content="([^"]+)"/);
  console.log("[load-order] viewport content:", m ? m[1] : "NOT FOUND");
  assert.ok(m, "index.html must declare a viewport");
  assert.match(m[1], /width=device-width/, "viewport must map the layout viewport to the device");
  assert.doesNotMatch(m[1], /user-scalable\s*=\s*no/,
    "viewport must leave pinch-zoom to the user (WCAG 1.4.4; docs/PLATFORM.md)");
  assert.doesNotMatch(m[1], /maximum-scale/,
    "viewport must not cap zoom at all (W3C ACT b4f0c3 / WCAG 1.4.4) — see the " +
    "rationale comment at the top of index.html");
  // The driving surface opts out in CSS, not in the meta tag — that is what
  // makes dropping the cap safe, so pin it here too.
  const tokens = readFileSync(join(ROOT, "css/tokens.css"), "utf8");
  assert.match(tokens, /#game\s*\{[^}]*touch-action:\s*none/,
    "#game must keep `touch-action: none` — driving owns its gestures");
  console.log("[load-order] scoped iOS zoom cancel: OK");
});

test("service-worker registration derives the shell build", () => {
  assert.match(indexHtml, /meta\[name="apex-build"\]/,
    "inline shell code must discover the shell generation from metadata");
  assert.match(indexHtml, /register\("sw\.js" \+ \(loaded \? "\?v=" \+ loaded : ""\)\)/,
    "service-worker registration must append the parsed build once");
});

test("every js/**/*.js appears in FULL ∪ DEFERRED ∪ LAZY_AGENT (and vice versa)", () => {
  const files = [];
  (function walk(dir) {
    for (const name of readdirSync(join(ROOT, dir)).sort()) {
      const rel = `${dir}/${name}`;
      if (statSync(join(ROOT, rel)).isDirectory()) walk(rel);
      else if (name.endsWith(".js")) files.push(rel);
    }
  })("js");
  // FULL ∪ DEFERRED ∪ LAZY_AGENT: a tagless file has no <script> by design, but
  // it must still be accounted for, or "created the file, forgot to load it"
  // stops being catchable.
  const known = new Set([...MANIFEST.FULL, ...deferredFiles(), ...lazyFiles()]);
  const missing = files.filter((f) => !known.has(f));
  const dead = [...known].filter((f) => !files.includes(f));
  assert.deepEqual(missing, [], `js/ files with no manifest entry (add a <script> tag + manifest line, a DEFERRED entry, or a LAZY_AGENT entry): ${missing}`);
  assert.deepEqual(dead, [], `manifest entries with no file on disk: ${dead}`);
});

// ---- DEFERRED: js/ files with no tag, injected at runtime by game.js --------
// The manifest is the truth; js/roster.js (the loader table game.js uses) and sw.js's
// optional precache seed are generated from it (the SW discovers everything
// else by parsing tags, so a tagless file is invisible to it). A deferred
// backend that silently 404s in production while every local run passes was
// the build-895 failure; the seed tests below keep the generated block honest.
function deferredFiles() {
  return Object.values(MANIFEST.DEFERRED).flat();
}

function lazyFiles() {
  // LAZY_AGENT (dev/test surface) + LAZY_RACE (the race payload: no tag, pulled
  // by game.js once a session needs it). Both are tagless BY DESIGN and still
  // have to be accounted for, or "created the file, forgot to load it" stops
  // being catchable.
  return [...(MANIFEST.LAZY_AGENT || []), ...(MANIFEST.LAZY_DEV || []), ...(MANIFEST.OVERLAY_PAGE || []), ...(MANIFEST.LAZY_RACE || []),
    ...(MANIFEST.LAZY_RACE_SESSION || []),
    ...(MANIFEST.LAZY_TRACK_BUILD || []), ...(MANIFEST.LAZY_GARAGE_EXTERIOR || []),
    ...(MANIFEST.LAZY_CIRCUIT || []), ...(MANIFEST.LAZY_SCENERY || []), ...(MANIFEST.LAZY_AUDIO || []),
    ...(MANIFEST.LAZY_DATA || []),
    ...(MANIFEST.LAZY_NET || []), ...(MANIFEST.LAZY_WORKER || []), ...(MANIFEST.LAZY_EDITOR || []),
    ...(MANIFEST.LAZY_XR || []), ...(MANIFEST.LAZY_CAM_EDITOR || []),
    ...(MANIFEST.LAZY_CAREER_UI || []), ...(MANIFEST.LAZY_CAREER || []), ...(MANIFEST.LAZY_UI_PRESETS || []), ...(MANIFEST.LAZY_SAVES_DATA || []), ...(MANIFEST.LAZY_GARAGE_SETUP || []), ...(MANIFEST.LAZY_RESULTS_SHEET || []), ...(MANIFEST.LAZY_GFX_HI || []), ...(MANIFEST.LAZY_PACK_DECODE || []), ...(MANIFEST.LAZY_DECAL_CACHE || []), ...(MANIFEST.LAZY_PERF || []), ...(MANIFEST.LAZY_REAL_RACE || []), ...(MANIFEST.LAZY_LEARN || []), ...(MANIFEST.LAZY_DRILL_FORK || []), ...(MANIFEST.LAZY_DEBRIS || [])];
}

test("DEFERRED files have no <script> tag", () => {
  const tagged = new Set(scriptSrcs.map(stripV));
  for (const f of deferredFiles()) {
    assert.ok(!tagged.has(f), `${f} is DEFERRED but still has a <script> tag in index.html`);
  }
});

test("DEFERRED_EDGES are ordered within their group", () => {
  for (const [before, after] of MANIFEST.DEFERRED_EDGES) {
    const group = Object.values(MANIFEST.DEFERRED).find((g) => g.includes(before) && g.includes(after));
    assert.ok(group, `DEFERRED_EDGES pair ${before} -> ${after} spans no single group`);
    assert.ok(group.indexOf(before) < group.indexOf(after), `${before} must load before ${after}`);
  }
});

test("DEFERRED_EDGES leave more than one TLX file ready at wave 0", () => {
  const files = MANIFEST.DEFERRED.three;
  const preds = new Map(files.map((f) => [f, []]));
  for (const [a, b] of MANIFEST.DEFERRED_EDGES) {
    if (preds.has(a) && preds.has(b)) preds.get(b).push(a);
  }
  const wave0 = files.filter((f) => preds.get(f).length === 0);
  assert.ok(wave0.length >= 6, `TLX wave 0 should start the independent IIFEs together, got ${wave0.length}: ${wave0.join(",")}`);
  assert.ok(!wave0.includes("js/render/three/tlx.js"), "tlx.js must wait for its factories");
  assert.ok(!wave0.includes("js/render/three/tsl-lit.js"), "tsl-lit.js must wait for tsl-chunks.js");
});

test("sw.js seeds every DEFERRED file into its optional precache set", () => {
  const sw = readFileSync(join(ROOT, "sw.js"), "utf8");
  const optional = sw.match(/const optional = new Set\(\[([\s\S]*?)\]\);/);
  assert.ok(optional, "sw.js must declare an `optional` precache Set");
  const seeded = new Set([...stripComments(optional[1]).matchAll(/"([^"]+)"/g)].map((m) => m[1]));
  for (const f of deferredFiles()) {
    assert.ok(seeded.has(f), `${f} is DEFERRED, so sw.js must seed it (the tag parser cannot find it)`);
  }
  // LAZY_RACE + LAZY_SCENERY are tagless for the same reason and fail the same
  // way, only worse: loadBackendScripts resolves on error, so offline the
  // circuit builds BARE — road and terrain, no dressing — with no exception to
  // notice. LAZY_AGENT is deliberately NOT here (dev/test surface; a player who
  // never opens it should not pay for it in the install).
  for (const f of [...(MANIFEST.LAZY_RACE || []), ...(MANIFEST.LAZY_RACE_SESSION || []),
                   ...(MANIFEST.LAZY_TRACK_BUILD || []), ...(MANIFEST.LAZY_GARAGE_EXTERIOR || []),
                   ...(MANIFEST.LAZY_CIRCUIT || []),
                   ...(MANIFEST.LAZY_SCENERY || []), ...(MANIFEST.LAZY_AUDIO || []),
                   ...(MANIFEST.LAZY_DATA || []), ...(MANIFEST.LAZY_NET || []),
                   ...(MANIFEST.LAZY_WORKER || []), ...(MANIFEST.LAZY_EDITOR || []),
                   ...(MANIFEST.LAZY_XR || []), ...(MANIFEST.LAZY_CAM_EDITOR || []),
                   ...(MANIFEST.LAZY_CAREER_UI || []), ...(MANIFEST.LAZY_CAREER || []), ...(MANIFEST.LAZY_UI_PRESETS || []), ...(MANIFEST.LAZY_SAVES_DATA || []), ...(MANIFEST.LAZY_GARAGE_SETUP || []), ...(MANIFEST.LAZY_RESULTS_SHEET || []), ...(MANIFEST.LAZY_GFX_HI || []), ...(MANIFEST.LAZY_PACK_DECODE || []), ...(MANIFEST.LAZY_DECAL_CACHE || []), ...(MANIFEST.LAZY_PERF || []), ...(MANIFEST.LAZY_REAL_RACE || []), ...(MANIFEST.LAZY_LEARN || []), ...(MANIFEST.LAZY_DRILL_FORK || []), ...(MANIFEST.LAZY_DEBRIS || [])]) {
    assert.ok(seeded.has(f),
      `${f} is a lazily-injected asset, so sw.js must seed it or it is unreachable offline`);
  }
});

// The seed key has to MATCH the request. loadBackendScripts injects everything
// it loads as `<path>?v=<build>`, and the SW's fetch handler matches without
// ignoreSearch, so a bare seed is a key nothing ever asks for — the build-895
// shape, recorded in sw.js's own install comment.
// sw.js's STAMPED_LAZY block (its text and the parsed list) and the SW's predicate over it, rebuilt here and RUN
// rather than pattern-matching the source: the question is which paths actually get the ?v= suffix. The block is
// JSON (double quotes, no trailing comma), sliced together with the predicate line that follows it.
function swStamp() {
  const sw = readFileSync(join(ROOT, "sw.js"), "utf8");
  const m = sw.match(/\nconst STAMPED_LAZY = (\[\n[^\]]*\n\]);\nconst isStampedLazy = \(u\) => STAMPED_LAZY\.some\(\(p\) => \(p\.endsWith\("\/"\) \? u\.startsWith\(p\) : u === p\)\);\n[\s\S]*const stamped = urls\.optional\.map\(\(u\) =>\s*isStampedLazy\(u\) \? stampKey\(u\) : u\)/);
  assert.ok(m, "sw.js must map its optional seeds through the STAMPED_LAZY build stamp");
  const list = JSON.parse(m[1]);
  const covers = (p, u) => (p.endsWith("/") ? u.startsWith(p) : u === p);
  const optional = sw.match(/@gen-shell:sw-optional([\s\S]*?)\/@gen-shell:sw-optional/);
  const seeded = [...stripComments(optional[1]).matchAll(/"([^"]+)"/g)].map((x) => x[1]);
  return { text: m[1], list, covers, stamps: (u) => list.some((p) => covers(p, u)), seeded };
}

test("sw.js stamps every injected asset it seeds", () => {
  const { stamps } = swStamp();
  const injected = [...deferredFiles(), ...(MANIFEST.LAZY_RACE || []),
    ...(MANIFEST.LAZY_RACE_SESSION || []),
    ...(MANIFEST.LAZY_TRACK_BUILD || []), ...(MANIFEST.LAZY_GARAGE_EXTERIOR || []),
    ...(MANIFEST.LAZY_CIRCUIT || []), ...(MANIFEST.LAZY_SCENERY || []), ...(MANIFEST.LAZY_AUDIO || []),
    ...(MANIFEST.LAZY_DATA || []),
    ...(MANIFEST.LAZY_NET || []), ...(MANIFEST.LAZY_WORKER || []), ...(MANIFEST.LAZY_EDITOR || []),
    ...(MANIFEST.LAZY_XR || []), ...(MANIFEST.LAZY_CAM_EDITOR || []),
    ...(MANIFEST.LAZY_CAREER_UI || []), ...(MANIFEST.LAZY_CAREER || []), ...(MANIFEST.LAZY_UI_PRESETS || []), ...(MANIFEST.LAZY_SAVES_DATA || []), ...(MANIFEST.LAZY_GARAGE_SETUP || []), ...(MANIFEST.LAZY_RESULTS_SHEET || []), ...(MANIFEST.LAZY_GFX_HI || []), ...(MANIFEST.LAZY_PACK_DECODE || []), ...(MANIFEST.LAZY_DECAL_CACHE || []), ...(MANIFEST.LAZY_PERF || []), ...(MANIFEST.LAZY_REAL_RACE || []), ...(MANIFEST.LAZY_LEARN || []), ...(MANIFEST.LAZY_DRILL_FORK || []), ...(MANIFEST.LAZY_DEBRIS || [])];
  const unstamped = injected.filter((f) => !stamps(f));
  assert.deepEqual(unstamped, [],
    `these are injected as ?v=<build> but seeded bare, so the cache key is one nothing requests: ${unstamped}`);
});

// The list was ONE 1,433-character regex line: every PR that carved a lazy module appended to it, so any two of
// them conflicted (#8501). One sorted entry per line lets git merge two additions; this keeps it that way.
test("sw.js STAMPED_LAZY is one sorted, unique entry per line with no stale or redundant entry", () => {
  const { text, list, covers, stamps, seeded } = swStamp();
  const canonical = [...new Set(list)].sort();   // plain code-unit order
  assert.deepEqual(list, canonical, "STAMPED_LAZY must stay sorted and unique: insert the new path in place");
  assert.equal(text, JSON.stringify(canonical, null, 2), "one double-quoted entry per line, two-space indent, no trailing comma, nothing else in the block");
  const shape = /^js\/[\w./-]*(?:\/|\.js)$/;
  assert.deepEqual(list.filter((p) => !shape.test(p)), [], 'an entry is a js/ directory ("…/") or one .js file');
  assert.deepEqual(list.filter((p) => !seeded.some((u) => covers(p, u))), [], "these stamp no file in the sw-optional seed: remove them");
  assert.deepEqual(list.filter((p) => list.some((d) => d !== p && d.endsWith("/") && covers(d, p))), [], "already covered by a directory entry");
  // Exact files and whole directories only: no prefix, suffix or case slack (the old regex's ^…$ anchors).
  const mustStayBare = ["js/core/log.js", "index.html", "controller.html", "locales/manifest.json", "js/audio", "xjs/audio/a.js",
    "js/ui/results-sheet.jsx", "js/ui/results-sheet.js?v=1", ["js/ui/sub", "results-sheet.js"].join("/"), "./js/ui/results-sheet.js", "js/ui/", "JS/AUDIO/a.js", ""];
  assert.deepEqual(mustStayBare.filter(stamps), [], "stamped, but nothing requests these with ?v=");
  // Made-up names under real directory entries are joined at run time: a literal path to a file that does not
  // exist fails docs-integrity ("source comments reference only files that exist").
  const under = (dir, name) => `${dir}${name}`;
  const mustStamp = ["js/ui/results-sheet.js", under("js/audio/", "anything.js"), under("js/render/three/", "a/b.js"), under("js/track/scenery/", "x.js")];
  assert.deepEqual(mustStamp.filter((u) => !stamps(u)), []);
  // Every js/ seed is ScriptLoader-injected; the learn pages, controller.html and the locale manifest stay bare.
  const bare = seeded.filter((u) => !stamps(u));
  assert.deepEqual(bare.filter((u) => u.slice(0, 3) === "js/"), [], "every js/ seed needs its stamp");
  assert.notEqual(bare.length, 0, "the seed's non-injected files must stay bare");
});

// #11300 H1: sw.js seeds each STAMPED_LAZY js file under `?v=<lazy-map hash>` (stampKey falls back to the build),
// and its offline retry refuses a js/ key that is not 12-hex. A stamped file in no roster (overlay.html's pair) got
// the build key, so a missed install fetch stayed missing forever. The deploy stamper must key every one.
test("a stamped tree keys every js/ seed sw.js STAMPED_LAZY stamps (12-hex, so offline retry can fill it)", () => {
  const { stamps, seeded } = swStamp();
  const want = seeded.filter((u) => u.startsWith("js/") && stamps(u));
  assert.deepEqual(["js/overlay/render.js", "js/ui/companion-return.js"].filter((f) => !want.includes(f)), [], "the overlay pair is a stamped seed");
  assert.ok(want.length > 100, "the seed resolved to real file lists");
  const dir = mkTmpDir("sw-stamped-");
  const put = (rel, body) => { mkdirSync(dirname(join(dir, rel)), { recursive: true }); writeFileSync(join(dir, rel), body); };
  try {
    for (const rel of want) put(rel, readFileSync(join(ROOT, rel)));
    const entry = "js/" + "game" + ".js";   // the one shell tag (spelled split: a fixture, not a source read)
    put(entry, "// shell tag\n");
    put("index.html", `<head>\n<meta name="apex-build" content="7">\n<script src="${entry}?v=dev"></script>\n</head>\n`);
    put("version.json", '{ "build": 7 }\n');
    const r = spawnSync("node", ["tools/ci/bump-cache.mjs", "--apply", "--at", "4100", "--json", "--root", dir], { cwd: ROOT, encoding: "utf8" });
    assert.equal(r.status, 0, r.stderr || r.stdout);
    const v = JSON.parse(readFileSync(join(dir, "index.html"), "utf8").match(/<script type="application\/json" id="apex-lazy-v">([\s\S]*?)<\/script>/)[1]);
    assert.deepEqual(want.filter((rel) => !/^[0-9a-f]{12}$/.test(v[rel] || "")), [], "sw.js stamps these with the build: offline retry can never fill them");
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("LAZY_AGENT files have no <script> tag", () => {
  const tagged = new Set(scriptSrcs.map(stripV));
  assert.ok(lazyFiles().length >= 3, "LAZY_AGENT must list the agent surface");
  for (const f of lazyFiles()) {
    assert.ok(!tagged.has(f), `${f} is LAZY_AGENT but still has a <script> tag in index.html`);
  }
});

test("LAZY_EDGES are ordered within LAZY_AGENT", () => {
  const group = MANIFEST.LAZY_AGENT;   // not lazyFiles(): the all-rosters union hides a mis-ordered agent surface
  for (const [before, after] of MANIFEST.LAZY_EDGES) {
    assert.ok(group.includes(before) && group.includes(after),
      `LAZY_EDGES pair ${before} -> ${after} spans no LAZY_AGENT file`);
    assert.ok(group.indexOf(before) < group.indexOf(after), `${before} must load before ${after}`);
  }
});

// EVERY CIRCUIT LOADER MUST ALSO LOAD THE SCENERY DIRECTORY. Authored defs are
// CIRCUITS.map(circuitPath) (not a raw readdir — that would also pick up
// GENERATED meta.js). readdir of CIRCUITS_DIR does not descend into
// js/circuits/scenery/, so a loader that misses the roster builds every
// circuit BARE (road and terrain, no dressing) and still produces confident,
// plausible numbers. Measured while doing the split: tools/track/float-audit.cjs
// reported cota at 3,988 prop cells instead of 32,897 and the grounding
// baseline "grew" a floater, which reads as a scenery regression rather than
// as a missing include. Five loaders existed; four had to be found by chasing
// red tests. This is so the sixth cannot be.
test("every circuit loader also loads the split scenery roster", () => {
  // RECURSIVE over both trees, not a flat readdir of two fixed directories: the
  // test tree is about to be re-homed by topic (tests/guards, tests/node, …)
  // and a loader that moves one level down must stay in the sweep.
  const files = [];
  const walk = (dir) => {
    for (const name of readdirSync(join(ROOT, dir)).sort()) {
      if (name === "node_modules" || name.startsWith(".") || name.startsWith("_")) continue;
      const rel = `${dir}/${name}`;
      if (statSync(join(ROOT, rel)).isDirectory()) walk(rel);
      else if (/\.(mjs|cjs|js)$/.test(name)) files.push(rel);
    }
  };
  walk("tools");
  walk("tests");
  assert.ok(files.length > 150, `the loader sweep saw only ${files.length} files — the walk broke`);
  const offenders = [];
  for (const rel of files) {
    // CODE, not prose: read with comments stripped. The first cut of this
    // guard was satisfied by the word LAZY_SCENERY appearing in the very
    // comment explaining why the roster is needed, so deleting the actual
    // load left it green — a guard that passes on a mention of itself.
    const src = stripComments(readFileSync(join(ROOT, rel), "utf8"));
    // A loader is a file that RUNS circuit files, not one that merely names
    // the directory (manifest.cjs itself, or a path-building helper).
    if (!/CIRCUITS_DIR/.test(src)) continue;
    if (!/runFile\(|runInContext\(|runInNewContext\(/.test(src)) continue;
    if (/LAZY_SCENERY|sceneryPath/.test(src)) continue;
    offenders.push(rel);
  }
  assert.deepEqual(offenders, [],
    `these run circuit files but never load js/circuits/scenery/ — they will build every ` +
    `circuit bare and report it as a scenery regression: ${offenders.join(", ")}`);
});

test("LAZY_RACE files have no <script> tag", () => {
  const tagged = new Set(scriptSrcs.map(stripV));
  for (const f of (MANIFEST.LAZY_RACE || [])) {
    assert.ok(!tagged.has(f), `${f} is LAZY_RACE but still has a <script> tag in index.html`);
  }
});

test("LAZY_RACE_SESSION is tagless; FULL keeps the session stub", () => {
  const tagged = new Set(scriptSrcs.map(stripV));
  assert.ok(MANIFEST.FULL.includes("js/race/session-stub.js"), "session stub must stay on FULL");
  assert.ok((MANIFEST.LAZY_RACE_SESSION || []).includes("js/race/pit-lane.js"));
  for (const f of (MANIFEST.LAZY_RACE_SESSION || [])) {
    assert.ok(!tagged.has(f), `${f} is LAZY_RACE_SESSION but still has a <script> tag`);
    assert.ok(!MANIFEST.FULL.includes(f), `${f} must leave FULL when it joins LAZY_RACE_SESSION`);
  }
});

test("LAZY_TRACK_BUILD is tagless; TRACK_VM keeps the build files", () => {
  const tagged = new Set(scriptSrcs.map(stripV));
  const want = [
    "js/track/scenery/build-props.js", "js/track/scenery/cell-grid.js", "js/track/scenery/lamps.js", "js/track/scenery/festive-lights.js", "js/track/scenery/ad-graphics.js", "js/track/scenery/water.js", "js/track/scenery/baked-models.js", "js/track/scenery/api-wrap.js",
    "js/track/scenery/nature.js", "js/track/scenery/landforms.js",
    "js/track/scenery/city.js", "js/track/scenery/facade.js",
    "js/track/scenery/structures.js", "js/track/scenery/stands.js",
    "js/track/scenery/identity.js", "js/track/scenery/pit-bays.js", "js/track/scenery/pits.js",
    "js/track/scenery/venue.js", "js/track/scenery/circuit-kit.js", "js/track/scenery/landmark-kit.js",
    "js/track/scenery/models.js", "js/track/scenery/geo-buffers.js", "js/track/scenery/graph.js", "js/track/core/hidden-faces.js", "js/track/core/terrain-query.js", "js/track/core/build-run.js", "js/track/core/start-line.js", "js/track/core/pit-mesh.js", "js/track/scenery/themes.js",
    "js/track/scenery/guards.js",
    "js/track/scenery/region.js",
    "js/track/scenery/detail.js", "js/render/shared/mesh-detail-subdivide.js", "js/render/shared/mesh-detail.js",   // the detail tiers above ULTRA (#5951)
    "js/camera/flyby-shots-data.js", // shot table: flyby-seq reads it at eval, so it stays before it
    "js/camera/flyby-marks.js", // landmarks / corners: flyby-seq destructures FlybyMarks at eval (#9278 m1)
    "js/camera/flyby-seq.js",   // menu flyby: ensureScenery loads this bundle before any frame that calls FlybySeq (#7965)
  ];
  assert.equal((MANIFEST.LAZY_TRACK_BUILD || []).length, want.length);
  const notTrackVm = new Set(["js/camera/flyby-shots-data.js", "js/camera/flyby-marks.js", "js/camera/flyby-seq.js"]);
  for (const f of want) {
    assert.ok((MANIFEST.LAZY_TRACK_BUILD || []).includes(f), `${f} must be in LAZY_TRACK_BUILD`);
    if (!notTrackVm.has(f))
      assert.ok((MANIFEST.TRACK_VM || []).includes(f), `${f} must stay on TRACK_VM for harnesses`);
    assert.ok(!tagged.has(f), `${f} must not have a title <script> tag`);
    assert.ok(!MANIFEST.FULL.includes(f), `${f} must leave FULL`);
  }
  const build = MANIFEST.LAZY_TRACK_BUILD || [];
  assert.ok(build.indexOf("js/camera/flyby-shots-data.js") < build.indexOf("js/camera/flyby-seq.js"),
    "FlybyShotsData evaluates before FlybySeq reads DEFAULT");
  assert.ok(build.indexOf("js/camera/flyby-marks.js") < build.indexOf("js/camera/flyby-seq.js"),
    "FlybyMarks evaluates before FlybySeq destructures it");
  // mesh-detail.js calls MeshDetailSubdivide.create while it evaluates. List order is not the
  // wait: loadBackendScripts starts every predecessor-free file in one pump. The edge is.
  assert.equal(build.indexOf("js/render/shared/mesh-detail.js"),
    build.indexOf("js/render/shared/mesh-detail-subdivide.js") + 1,
    "MeshDetailSubdivide stays immediately before mesh-detail.js");
  assert.ok((MANIFEST.LAZY_TRACK_BUILD_EDGES || []).some(([from, to]) =>
    from === "js/render/shared/mesh-detail-subdivide.js" && to === "js/render/shared/mesh-detail.js"),
    "the loader pump waits on this edge, not on list order");
  const trackVm = MANIFEST.TRACK_VM || [];
  assert.equal(trackVm.indexOf("js/render/shared/mesh-detail.js"),
    trackVm.indexOf("js/render/shared/mesh-detail-subdivide.js") + 1,
    "TRACK_VM evals the kit in list order, with no edges");
  // Race-only scripts that hunt-2 flagged as stay-eager (not LAZY_TRACK_BUILD).
  // flyby-seq left FULL for the boot wall (#7965) and rides the bundle above.
  for (const f of ["js/race/driving-coach.js", "js/race/race-insights.js", "js/race/real-replay.js"]) {
    assert.ok(!(MANIFEST.LAZY_TRACK_BUILD || []).includes(f), `${f} must not move with track-build`);
  }
  // real-replay left FULL with the real-race family (#4978 row 6: LAZY_REAL_RACE behind the RealRace stub), and the
  // coach body with the race session (#4748: LAZY_RACE_SESSION behind the FULL DrivingCoach façade).
  for (const f of ["js/race/driving-coach-boot.js", "js/race/mastery-store.js"]) {
    assert.ok(MANIFEST.FULL.includes(f), `${f} must stay FULL (not moved with track-build)`);
  }
  assert.ok((MANIFEST.LAZY_REAL_RACE || []).includes("js/race/real-replay.js"), "real-replay is LAZY_REAL_RACE");
});

// hub.js calls Data*.create() at EVAL time, so these pairs are the difference
// between a working hub and a TypeError on the tab modules. The manifest
// DERIVES the hub predecessors and adds dependencies between extracted
// transport/telemetry modules. Assert both parts of the runtime DAG.
test("the data-hub DAG orders every tab module before hub.js", () => {
  const want = MANIFEST.LAZY_DATA.filter((f) => f !== "js/data/hub.js").map((f) => [f, "js/data/hub.js"]);
  assert.deepEqual(MANIFEST.LAZY_DATA_EDGES.filter(([, to]) => to === "js/data/hub.js"), want);
  assert.equal(want.length, MANIFEST.LAZY_DATA.length - 1,
    "every LAZY_DATA file except the hub itself must be ordered before it");
  for (const [from, to] of MANIFEST.LAZY_DATA_EDGES) {
    const before = MANIFEST.LAZY_DATA.indexOf(from), after = MANIFEST.LAZY_DATA.indexOf(to);
    assert.ok(before >= 0 && after > before, `${from} must precede ${to} within the data bundle`);
  }
});

// stamps / randomise / validate / canvas / designer destructure TrackShape at
// EVAL (js/editor/*); the codec and elev-presets stand alone (no TrackShape
// bind); the SCREEN (designer.js) reads every other editor module at init, so
// it is last and every module points at it. Derived like the data hub's.
test("the track-designer DAG orders shape.js before every module that destructures it, and the screen last", () => {
  const SHAPE = "js/editor/shape.js", CODEC = "js/editor/codec.js", ELEV = "js/editor/elev-presets.js", SCREEN = "js/editor/designer.js";
  const pure = new Set([SHAPE, CODEC, ELEV, SCREEN, "js/editor/scenery-preview.js", "js/editor/scenery-panel.js", "js/editor/selection-panel.js", "js/editor/followup-tools.js", "js/editor/bridge-panel.js", "js/editor/workspace.js", "js/editor/designer-share-card.js"]);
  assert.equal(MANIFEST.LAZY_EDITOR[0], SHAPE, "shape.js evaluates first");
  assert.equal(MANIFEST.LAZY_EDITOR[MANIFEST.LAZY_EDITOR.length - 1], SCREEN, "the screen evaluates last");
  const shapeEdges = MANIFEST.LAZY_EDITOR.filter((f) => !pure.has(f)).map((f) => [SHAPE, f]);
  const screenEdges = MANIFEST.LAZY_EDITOR.filter((f) => f !== SCREEN).map((f) => [f, SCREEN]);
  const helperEdges = [["js/editor/followup-tools.js", "js/editor/scenery-panel.js"]];
  assert.deepEqual(MANIFEST.LAZY_EDITOR_EDGES, shapeEdges.concat(helperEdges, screenEdges));
  for (const f of MANIFEST.LAZY_EDITOR) {
    const src = readFileSync(join(ROOT, f), "utf8");
    const binds = /const\s+S\s*=\s*TrackShape\b/.test(src);
    const hasShapeEdge = MANIFEST.LAZY_EDITOR_EDGES.some(([x, y]) => x === SHAPE && y === f);
    assert.equal(binds, hasShapeEdge, `${f}: an eval-time TrackShape bind must have a shape.js edge, and only then`);
  }
});

test("sw.js optional precache does not include LAZY_AGENT", () => {
  // Install-time Cache.put full-compiles (v8.dev). These three stay fetch-miss
  // only — do not seed them in optional the way DEFERRED backends are seeded.
  // MANIFEST.LAZY_AGENT, not lazyFiles(): that helper now spans three tagless
  // rosters and the other two (LAZY_RACE / LAZY_SCENERY) are REQUIRED to be
  // seeded, because a missed fetch there builds a bare circuit offline instead
  // of merely withholding a dev API.
  const sw = readFileSync(join(ROOT, "sw.js"), "utf8");
  const optional = sw.match(/const optional = new Set\(\[([\s\S]*?)\]\);/);
  assert.ok(optional, "sw.js must declare an `optional` precache Set");
  const seeded = new Set([...stripComments(optional[1]).matchAll(/"([^"]+)"/g)].map((m) => m[1]));
  for (const f of (MANIFEST.LAZY_AGENT || [])) {
    assert.ok(!seeded.has(f), `${f} is LAZY_AGENT — must not be SW-optional`);
    assert.ok(![...seeded].some((u) => u.includes(f)), `${f} must not appear in sw.js optional`);
  }
});

test("HARD_EDGES are ordered in FULL", () => {
  const idx = new Map(MANIFEST.FULL.map((f, i) => [f, i]));
  for (const [before, after] of MANIFEST.HARD_EDGES) {
    assert.ok(idx.has(before), `HARD_EDGES references unknown file ${before}`);
    assert.ok(idx.has(after), `HARD_EDGES references unknown file ${after}`);
    assert.ok(idx.get(before) < idx.get(after), `${before} must load before ${after}`);
  }
});

test("circuit meta loads before the tracks engine; full defs are LAZY_CIRCUIT; game.js loads last", () => {
  const idx = new Map(MANIFEST.FULL.map((f, i) => [f, i]));
  const tracksAt = idx.get(MANIFEST.PATHS.TRACKS_ENGINE);
  const metaAt = idx.get(MANIFEST.CIRCUIT_META);
  assert.ok(metaAt !== undefined && metaAt < tracksAt, `${MANIFEST.CIRCUIT_META} must precede js/track/tracks.js`);
  const lazy = new Set(MANIFEST.LAZY_CIRCUIT || []);
  for (const id of MANIFEST.CIRCUITS) {
    const full = `${MANIFEST.CIRCUITS_DIR}/${id}.js`;
    assert.ok(lazy.has(full), `${full} must be in LAZY_CIRCUIT`);
    assert.equal(idx.get(full), undefined, `${full} must not be a FULL script tag`);
  }
  assert.equal(MANIFEST.FULL[MANIFEST.FULL.length - 1], "js/game.js");
});

test("tools/carview.html tags equal MANIFEST.CARVIEW", () => {
  const carview = readFileSync(join(ROOT, "tools/carview.html"), "utf8");
  const srcs = parseTags(carview, /<script[^>]*\bsrc="([^"]+)"/g)
    .map((s) => s.replace(/^\.\.\//, "")).map(stripV);
  assert.deepEqual(srcs, MANIFEST.CARVIEW);
});

test("LAZY_XR is tagless and FULL keeps only the XR boot façade", () => {
  const tagged = new Set(scriptSrcs.map(stripV));
  const full = new Set(MANIFEST.FULL);
  assert.deepEqual([...full].filter((f) => f.startsWith("js/xr/")).sort(),
    ["js/xr/xr-boot.js", "js/xr/xr-opts.js"]);
  for (const f of (MANIFEST.LAZY_XR || [])) {
    assert.ok(!tagged.has(f), `${f} is LAZY_XR but still has a <script> tag`);
    assert.ok(!full.has(f), `${f} is LAZY_XR but still on FULL`);
  }
  for (const [before, after] of (MANIFEST.LAZY_XR_EDGES || [])) {
    const bi = MANIFEST.LAZY_XR.indexOf(before), ai = MANIFEST.LAZY_XR.indexOf(after);
    assert.ok(bi >= 0 && ai > bi, `${before} must precede ${after} in LAZY_XR`);
  }
});

test("FULL editor files are the picker boot half only (LAZY_EDITOR already lifted the rest)", () => {
  // props.js is FULL so CustomTracks.sync()/share see TrackDesignerProps without
  // opening the designer (ship #1129 scenery props palette).
  assert.deepEqual(MANIFEST.FULL.filter((f) => f.startsWith("js/editor/")), [
    "js/editor/track-themes.js",
    "js/editor/props.js",
    "js/editor/custom-tracks.js",
  ]);
  for (const f of MANIFEST.LAZY_EDITOR) {
    assert.ok(!MANIFEST.FULL.includes(f), `${f} is LAZY_EDITOR — must not also be FULL`);
  }
});

test("LAZY_CAM_EDITOR is tagless; FULL keeps FlybyPanel algebra + CamTunerPanel stub", () => {
  const tagged = new Set(scriptSrcs.map(stripV));
  const full = new Set(MANIFEST.FULL);
  assert.ok(full.has("js/camera/flyby-panel.js"), "shot algebra stays FULL for loadSaved at boot");
  assert.ok(full.has("js/camera/cam-tuner-boot.js"), "CamTunerPanel stub stays FULL");
  assert.ok(full.has("js/lighting/tuner-boot.js"));
  assert.ok(MANIFEST.LAZY_CAM_EDITOR.includes("js/lighting/tuner-panel.js"));
  assert.ok(!full.has("js/camera/tuner-panel.js"));
  assert.ok(!full.has("js/camera/flyby-editor.js"));
  for (const f of (MANIFEST.LAZY_CAM_EDITOR || [])) {
    assert.ok(!tagged.has(f), `${f} is LAZY_CAM_EDITOR but still has a <script> tag`);
  }
});

test("LAZY_CAREER_UI is tagless; FULL keeps CareerUI stub only", () => {
  const tagged = new Set(scriptSrcs.map(stripV));
  const full = new Set(MANIFEST.FULL);
  assert.ok(full.has("js/career/career-ui-boot.js"), "CareerUI stub stays FULL");
  assert.ok(!full.has("js/career/career-ui.js"));
  for (const f of (MANIFEST.LAZY_CAREER_UI || [])) {
    assert.ok(!tagged.has(f), `${f} is LAZY_CAREER_UI but still has a <script> tag`);
  }
});

test("TRACK_VM entries exist in FULL or LAZY_TRACK_BUILD", () => {
  // TRACK_VM is the Node/worker build roster. Most files are also FULL (title
  // tags); the build toolkit is LAZY_TRACK_BUILD on the page and stays on
  // TRACK_VM for verify-track / the build worker (hunt-2 T5).
  const known = new Set([...MANIFEST.FULL, ...(MANIFEST.LAZY_TRACK_BUILD || [])]);
  for (const entry of MANIFEST.TRACK_VM) {
    if (entry === "@circuits") continue;
    assert.ok(known.has(entry), `TRACK_VM entry ${entry} missing from FULL ∪ LAZY_TRACK_BUILD`);
  }
});

// #10919 G213 + G220: the generated optional seed lists each file once, and seeds the broadcast overlay page
// and its own script so overlay.html opens offline like controller.html.
test("sw.js optional seed lists each file once and seeds overlay.html with its script", () => {
  const sw = readFileSync(join(ROOT, "sw.js"), "utf8");
  const block = sw.match(/@gen-shell:sw-optional([\s\S]*?)\/@gen-shell:sw-optional/);
  const seeded = [...stripComments(block[1]).matchAll(/"([^"]+)"/g)].map((m) => m[1]);
  const twice = seeded.filter((f, i) => seeded.indexOf(f) !== i);
  assert.deepEqual(twice, [], "a file listed in two optional groups (dedupe in gen-shell swOptionalBlock)");
  const want = ["controller.html", "overlay.html", ...MANIFEST.OVERLAY_PAGE];
  assert.deepEqual(want.filter((f) => !seeded.includes(f)), [], "unseeded: overlay.html must answer offline");
});

// #10919 G216: an extensionless lesson URL (learn/<slug>/) is never the game shell; offline it answers from
// the lesson's precached index.html. sw.js is RUN on a minimal cache/fetch stub, not pattern-matched.
test("sw.js serves learn/<slug>/ its own lesson page, never the game shell", async () => {
  const ORIGIN = "https://apex.test";
  const key = (v) => (typeof v === "string" ? new URL(v, `${ORIGIN}/`).href : v.url);
  const source = readFileSync(join(ROOT, "sw.js"), "utf8");
  const navRace = Number(/const NAV_RACE_MS = (\d+);/.exec(source)[1]);
  const run = async (seed, path) => {
    const store = new Map(Object.entries(seed).map(([k, v]) => [key(k), new Response(v)]));
    const listeners = new Map();
    const caches = {
      async open() { return { async put(r, res) { store.set(key(r), res.clone()); }, async match(r) { return store.get(key(r)); } }; },
      async match(r) { return store.has(key(r)) ? store.get(key(r)).clone() : undefined; },
      async keys() { return ["apex26-321"]; },
      async delete() { return true; },
    };
    const ctx = vm.createContext({
      URL, AbortController, Request, Response, caches, fetch: () => Promise.reject(new TypeError("offline")),
      self: { location: { origin: ORIGIN, hostname: "apex.test", href: `${ORIGIN}/sw.js?v=321` }, clients: { async claim() {} },
        addEventListener(t, l) { listeners.set(t, l); }, skipWaiting() {} },
      setTimeout: (cb, ms, ...a) => (ms === navRace ? (queueMicrotask(() => cb(...a)), 1) : setTimeout(cb, ms, ...a)),
      clearTimeout,
      navigator: { onLine: false },
    });
    vm.runInContext(source, ctx, { filename: absSrc("sw.js") });
    let answer;
    listeners.get("fetch")({ request: { method: "GET", mode: "navigate", url: `${ORIGIN}${path}` },
      respondWith(x) { answer = Promise.resolve(x); }, waitUntil() {} });
    return answer;
  };
  const GAME = "the game shell";
  for (const path of ["/learn/aero/", "/f1-game/learn/aero/"]) {
    const lesson = path + "index.html";
    assert.equal(await (await run({ "index.html": GAME, [lesson]: "aero lesson" }, path)).text(), "aero lesson",
      `${path} offline answers from its precached index.html`);
    const miss = await run({ "index.html": GAME }, path);
    assert.equal(miss.status, 0, `${path} uncached offline fails honestly (Response.error), never the game shell`);
  }
  for (const path of ["/learn", "/learn/aero"]) {
    const res = await run({ "index.html": GAME }, path);
    assert.equal(res.status, 0, `${path} is a Learn path, not a game deep link`);
  }
  assert.equal(await (await run({ "index.html": GAME, "/learn/aero/index.html": "aero lesson" }, "/learn/aero")).text(),
    "aero lesson", "a lesson URL without its trailing slash still answers from the lesson page");
  assert.equal(await (await run({ "index.html": GAME }, "/f1-game/")).text(), GAME, "the game's own address keeps the shell");
});
