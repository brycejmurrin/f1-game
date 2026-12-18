// apex-lsp (tools/mcp/lsp-mcp.mjs) on scratch FIXTURE workspaces: freshness, ambiguity,
// window globals, guarded head aliases, callers/outline/paging, exportsIn and the
// hardening cases. Split from lsp-mcp.test.mjs (T3-16); the real-tree MCP-client
// cases stay there. Workspaces come from tests/helpers/lsp-fixture.mjs. No browser.
import "../helpers/git-fixture-env.mjs"; // FIRST: scrubs the GIT_DIR & co. a git hook exports (#1807)
import { gitIn } from "../helpers/git-fixture-env.mjs";
import { lspFixture, jsconfig } from "../helpers/lsp-fixture.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { Lsp, callTool } from "../../tools/mcp/lsp-mcp.mjs";
import { ROOT } from "../helpers/root.mjs";


test("fixture workspace: freshness, ambiguity, window globals, honest misses", { timeout: 60000 }, async () => {
  const { dir, w } = lspFixture("lsp-mcp-");
  w("jsconfig.json", jsconfig());
  w("src/a.js", `"use strict";\nconst Alpha = (function () {\n  function ping(x) { return x + 1; }\n  function wrap(s) { return s; }\n  function quiet(x) { return x; }\n  return { ping, quiet };\n})();\n`);
  w("src/b.js", `"use strict";\n// Alpha.ping in a comment\nconst msg = "Alpha.ping in a string";\nfunction wrap(s) { return s * 2; }\nconst v = Alpha.ping(1);\n`);
  w("src/c.js", `"use strict";\nwindow.Beta = {\n  KEY: 5,\n  go() { return 1; },\n};\nconst k = Beta.KEY + Beta.KEY;\n`);
  w("src/d.js", `"use strict";\nconst {\n  go, KEY: key } = Beta;\n// key in a comment\nconst twice = key * 2;\nconst B = Beta;\nconst again = B.KEY;\n`);
  const lsp = new Lsp({ root: dir, src: "src", anchor: "src/a.js", idleMs: 0 });
  const text = async (name, args) => { const r = await callTool(lsp, name, args); return { err: r.isError, t: r.content[0].text }; };
  try {
    let r = await text("lsp_definition", { symbol: "Alpha.ping" });
    assert.match(r.t, /\(Alpha\.ping resolved from a use at src\/b\.js:5:\d+; declared at src\/a\.js:3:\d+\)/, "the code use on line 5, not the comment (2) or the string (3); the header names the declaration");
    assert.match(r.t.split("\n")[1], /^src\/a\.js:3:\d+ {2}\[def\] function ping\(x\)/, "declaration listed before the export");

    r = await text("lsp_definition", { symbol: "wrap" });
    assert.match(r.t, /2 separate top-level declarations named wrap|^2 definitions/);
    // #8055 S7: symbol + file is a file-scoped lookup (it threw "pass symbol or file+line, not both"); a use in a
    // comment (`// Alpha.ping in a comment` in the fixture) is skipped for the code use after it.
    r = await text("lsp_definition", { symbol: "wrap", file: "src/b.js" });
    assert.ok(!r.err, r.t);
    assert.equal(r.t, "1 definition (at the declaration)\nsrc/b.js:4:10  [def] function wrap(s) { return s * 2; }", "the wrap declared in the named file");
    r = await text("lsp_definition", { symbol: "Alpha.ping", file: "src/b.js" });
    assert.equal(r.t.split("\n")[0], "1 definition (+1 export/alias row) (query at src/b.js:5:17)");
    assert.equal(r.t.split("\n")[1], "src/a.js:3:12  [def] function ping(x) { return x + 1; }", "a use in the named file resolves to its declaration");
    r = await text("lsp_definition", { symbol: "Alpha.ping", file: "src/a.js" });
    assert.ok(!r.err, r.t);
    const pingDef = "src/a.js:3:12  [def] function ping(x) { return x + 1; }";
    assert.deepEqual(r.t.split("\n").slice(0, 2), ["1 definition (at the declaration)", pingDef]);
    r = await text("lsp_definition", { symbol: "Alpha.ping", file: "src/a.js", line: 6 });
    assert.ok(!r.err, r.t);
    assert.equal(r.t.split("\n")[0], "1 definition (query at src/a.js:6:12)");
    assert.equal(r.t.split("\n")[1], pingDef);
    r = await text("lsp_definition", { symbol: "Alpha.ping", file: "src/a.js", line: 4 });
    assert.deepEqual([r.err, r.t], [true, "Alpha.ping does not appear in src/a.js at line 4; pass symbol alone or file+line"]);
    r = await text("lsp_definition", { symbol: "Beta.ping", file: "src/a.js" });
    assert.deepEqual([r.err, r.t], [true, "Beta.ping does not appear in src/a.js; pass symbol alone or file+line"]);
    r = await text("lsp_definition", { symbol: "nothere", file: "src/b.js" });
    assert.deepEqual([r.err, r.t], [true, "nothere does not appear in src/b.js; pass symbol alone or file+line"]);
    r = await text("lsp_definition", { symbol: "Alpha.wrap" });
    assert.match(r.t, /src\/a\.js:4:\d+ {2}\[def\] function wrap/, "the wrap in Alpha's file, never b.js's");
    assert.doesNotMatch(r.t, /src\/b\.js/);
    assert.match(r.t, /no direct Alpha\.wrap use in src\/.*module-file fallback.*export and caller coverage unverified/, "fallback cannot establish export membership");
    r = await text("lsp_definition", { symbol: "Alpha.quiet" });
    assert.equal(r.t, "1 definition (at the declaration; no direct Alpha.quiet use in src/; module-file fallback for quiet; " +
      "export and caller coverage unverified)\nsrc/a.js:5:12  [def] function quiet(x) { return x; }");
    assert.doesNotMatch(r.t, /may not export/, "an exported unused member must not imply missing export");
    r = await text("lsp_definition", { symbol: "Alpha.nope" });
    assert.equal(r.err, true); assert.match(r.t, /has no member nope/);
    r = await text("lsp_definition", { symbol: "Gamma.ping" });
    assert.equal(r.err, true); assert.match(r.t, /not found/);

    r = await text("lsp_references", { symbol: "Beta.KEY" });
    assert.match(r.t, /^6 references in 2 files .*text match/, r.t);
    assert.match(r.t, /src\/d\.js:3:7 {2}\[alias\] \(top level\) {2}go, KEY: key \} = Beta;/, "a multi-line, renamed destructure");
    assert.match(r.t, /src\/d\.js:5:15 {2}\[use\] \(top level\) {2}const twice = key \* 2;/, "the local it binds");
    assert.match(r.t, /src\/d\.js:7:17 {2}\[alias\] \(top level\) {2}const again = B\.KEY;/, "a read through const B = Beta, renamed: an alias");
    assert.match(r.t, /src\/c\.js:3:3 {2}\[def\] \(top level\) {2}KEY: 5/);
    r = await text("lsp_references", { symbol: "Beta.KEY", files: true });
    assert.match(r.t, /^6 references in 2 files .*\nsrc\/c\.js 3\nsrc\/d\.js 3$/, "files: true prints only per-file counts");
    r = await text("lsp_symbols", { query: "wrap" });
    assert.match(r.t, /^wrap {2}function {2}src\/a\.js:4:\d+\nwrap {2}function {2}src\/b\.js:4:\d+$/, r.t);
    r = await text("lsp_definition", { symbol: "Beta.go" });
    assert.match(r.t, /src\/c\.js:4:3 {2}\[def\] go\(\)/);

    // Freshness: a new use and a renamed declaration are seen on the next call.
    w("src/b.js", fs.readFileSync(path.join(dir, "src/b.js"), "utf8") + "const v2 = Alpha.ping(2);\n");
    w("src/a.js", `"use strict";\n\nconst Alpha = (function () {\n  function ping(x) { return x + 1; }\n  return { ping };\n})();\n`);
    r = await text("lsp_references", { symbol: "Alpha.ping" });
    assert.match(r.t, /src\/b\.js:6:\d+ {2}\[use\] \(top level\) {2}const v2 = Alpha\.ping\(2\);/, r.t);
    assert.match(r.t, /src\/a\.js:4:\d+ {2}\[def\] \(Alpha\) {2}function ping/, "the moved declaration is at its new line");
  } finally { lsp.stop(); fs.rmSync(dir, { recursive: true, force: true }); }
});

// Guarded whole-head aliases (`const PC = typeof PhysicsConsts !== "undefined" ? …`)
// must feed PC.VMAX (etc.) into textRefs — the bare `const X = Head` pattern missed them.
test("fixture: guarded typeof / || {} head aliases feed member refs", { timeout: 60000 }, async () => {
  const { dir, w } = lspFixture("lsp-mcp-guard-");
  w("jsconfig.json", jsconfig());
  w("src/c.js", `"use strict";\nwindow.Beta = {\n  KEY: 5,\n};\n`);
  // The three forms that appear on PhysicsConsts (player-forces / brake-cue / driving-cues /
  // overtake-mode style): ternary, (typeof && H) || {}, and window.H || {} / H || {}.
  w("src/d.js", `"use strict";
const A = typeof Beta !== "undefined" ? Beta : {};
const B = (typeof Beta !== "undefined" && Beta) || {};
const C = window.Beta || {};
const D = Beta || {};
const E = typeof Beta !== "undefined" ? Beta : null;
const Wrong = typeof Beta !== "undefined" ? Other : {};
const Unguarded = enabled ? Beta : {};
const a = A.KEY;
const b = B.KEY;
const c = C.KEY;
const d = D.KEY;
const e = E.KEY;
const wrong = Wrong.KEY;
const unguarded = Unguarded.KEY;
`);
  const lsp = new Lsp({ root: dir, src: "src", anchor: "src/c.js", idleMs: 0 });
  try {
    const r = await callTool(lsp, "lsp_references", { symbol: "Beta.KEY" });
    const t = r.content[0].text;
    assert.equal(r.isError, false, t);
    // Member reads through the local (`A.KEY`) tag as [alias], same as `const again = B.KEY`.
    assert.match(t, /src\/d\.js:\d+:\d+ {2}\[alias\] \(top level\) {2}const a = A\.KEY;/);
    assert.match(t, /src\/d\.js:\d+:\d+ {2}\[alias\] \(top level\) {2}const b = B\.KEY;/);
    assert.match(t, /src\/d\.js:\d+:\d+ {2}\[alias\] \(top level\) {2}const c = C\.KEY;/);
    assert.match(t, /src\/d\.js:\d+:\d+ {2}\[alias\] \(top level\) {2}const d = D\.KEY;/);
    assert.match(t, /\[alias\].*const e = E\.KEY;/);
    assert.doesNotMatch(t, /const (?:wrong|unguarded) =/);
    assert.match(t, /^6 references in 2 files .*5 of them through a destructure or alias/, t);
  } finally { lsp.stop(); fs.rmSync(dir, { recursive: true, force: true }); }
});

test("fixture workspace: callers, outline, body, paging, concise, diagnostics new since HEAD", { timeout: 90000 }, async () => {
  const { dir, w, git } = lspFixture("lsp-mcp2-");
  w("jsconfig.json", jsconfig());
  w("src/a.js", `"use strict";\nconst Alpha = (function () {\n  const SECRET = 1;\n  function ping(x) {\n    return x + SECRET;\n  }\n  return { ping };\n})();\n`);
  w("src/b.js", `"use strict";\nfunction useIt() {\n  return Alpha.ping(1) + Alpha.ping(2);\n}\nconst v = Alpha.ping(3);\nconst old = notDefinedAnywhere;\n`);
  git("init", "-q"); git("add", "-A"); git("commit", "-qm", "base");
  const lsp = new Lsp({ root: dir, src: "src", anchor: "src/a.js", idleMs: 0 });
  const text = async (name, args) => { const r = await callTool(lsp, name, args); return { err: r.isError, t: r.content[0].text }; };
  try {
    let r = await text("lsp_callers", { symbol: "Alpha.ping" });
    assert.match(r.t, /^3 uses in 2 functions across 1 file/, r.t);
    assert.match(r.t, /\nsrc\/b\.js:3 {2}useIt {2}×2 {2}\(line 3\)/, "two uses on one line: one line listed");
    assert.match(r.t, /\nsrc\/b\.js:5 {2}top level {2}×1/);

    r = await text("lsp_references", { symbol: "Alpha.ping" });
    assert.match(r.t, /src\/b\.js:3:\d+ {2}\[use\] \(useIt\) {2}return Alpha\.ping/, "rows name the enclosing function");
    r = await text("lsp_references", { symbol: "Alpha.ping", format: "concise", limit: 1, offset: 1 });
    assert.match(r.t, /\nsrc\/\w\.js:\d+:\d+ {2}\[\w+\] \([^)]+\)\n… \d+ more \(offset: 2/, r.t);
    for (const [name, rows] of [["lsp_references", 5], ["lsp_callers", 2]]) {
      const full = await text(name, { symbol: "Alpha.ping" });
      r = await text(name, { symbol: "Alpha.ping", limit: 1, offset: 99999 });
      assert.equal(r.err, false, r.t);
      assert.deepEqual(r.t.split("\n").filter(Boolean), [full.t.split("\n")[0], `offset 99999 is past the last of ${rows} rows`]);
    }

    r = await text("lsp_outline", { symbol: "Alpha" });
    assert.match(r.t, /Alpha {2}:2 {2}IIFE module: 1 exported, 1 internal\n {2}\[export\] ping {2}function {2}:4 {2}function ping\(x\) \{\n {2}… 1 internal/, r.t);
    r = await text("lsp_outline", { file: "src/a.js", all: true });
    assert.match(r.t, /SECRET {2}\w+ {2}:3/);
    const fullOutline = await text("lsp_outline", { file: "src/a.js" });
    const pageableRows = fullOutline.t.split("\n").slice(1).filter(l => /^  /.test(l)).length;
    r = await text("lsp_outline", { file: "src/a.js", limit: 1, offset: 99999 });
    assert.deepEqual(r, { err: false, t: `src/a.js\noffset 99999 is past the last of ${pageableRows} rows` });

    r = await text("lsp_definition", { symbol: "Alpha.ping", body: true });
    assert.match(r.t, /\n\nsrc\/a\.js:\n {5}4 {4}function ping\(x\) \{\n {5}5 {6}return x \+ SECRET;\n {5}6 {4}\}$/, r.t);

    // Unchanged from HEAD: the pre-existing unknown name is hidden unless all: true.
    r = await text("lsp_diagnostics", { file: "src/b.js" });
    assert.equal(r.err, false, r.t);
    // An edit that misspells a member and passes an extra argument (JS parameters are optional
    // to the checker, so too FEW is never an error): only the new ones show.
    w("src/b.js", fs.readFileSync(path.join(dir, "src/b.js"), "utf8") + "const typo = Alpha.pin(4);\nconst arity = Alpha.ping(1, 2);\n");
    r = await text("lsp_diagnostics", { file: "src/b.js" });
    assert.match(r.t, /^2 new since HEAD in src\/b\.js \(1 pre-existing hidden/, r.t);
    assert.match(r.t, /\nsrc\/b\.js:7:\d+ {2}TS2551 Property 'pin' does not exist .*Did you mean 'ping'\?/, r.t);
    assert.match(r.t, /\nsrc\/b\.js:8:\d+ {2}TS2554 Expected 0-1 arguments, but got 2\./, r.t);
    r = await text("lsp_diagnostics", { file: "src/b.js", all: true });
    assert.match(r.t, /^3 high-signal diagnostics/);
    // The pragma never leaks: an ordinary query afterwards sees the disk text.
    r = await text("lsp_definition", { symbol: "Alpha.ping" });
    assert.match(r.t, /src\/a\.js:4:\d+ {2}\[def\] function ping/);
  } finally { lsp.stop(); fs.rmSync(dir, { recursive: true, force: true }); }
});

test("diagnostic delta skips compiler startup only for a proven unchanged project", async () => {
  const { dir, w, git } = lspFixture("lsp-clean-delta-");
  w(".gitignore", "src/local.js\n");
  w("jsconfig.json", jsconfig());
  w("src/a.js", "const old = UnknownAtHead;\n");
  git("init", "-q"); git("add", "-A"); git("commit", "-qm", "base");
  const lsp = new Lsp({ root: dir, src: "src", anchor: "src/a.js", idleMs: 0 });
  let prepared = 0;
  lsp.prepare = async () => { prepared++; throw Error("compiler fallback selected"); };
  try {
    const clean = await callTool(lsp, "lsp_diagnostics", { file: "src/a.js" });
    assert.equal(clean.isError, false);
    assert.equal(clean.content[0].text, "0 new since HEAD in src/a.js (project inputs unchanged; pre-existing diagnostics were not enumerated; all: true lists them)");
    assert.equal(prepared, 0);
    await assert.rejects(lsp.diagnose("src/a.js", true), /compiler fallback selected/);
    w("src/local.js", "const local = 1;\n");
    await assert.rejects(lsp.diagnose("src/a.js"), /compiler fallback selected/);
    fs.unlinkSync(path.join(dir, "src/local.js"));
    git("update-index", "--assume-unchanged", "src/a.js");
    w("src/a.js", "const current = UnknownNow;\n");
    await assert.rejects(lsp.diagnose("src/a.js"), /compiler fallback selected/);
    assert.equal(prepared, 3);
  } finally { lsp.stop(); fs.rmSync(dir, { recursive: true, force: true }); }
});

test("dirty files outside diagnostics can skip overlays only with a closed compiler file list", async () => {
  const { dir, w, git } = lspFixture("lsp-dirty-delta-");
  const original = "export const version = 1;\n", changed = "export const version = 2;\n";
  w(".gitignore", "fixtures/ignored.mjs\npackage.json\n");
  w("jsconfig.json", jsconfig());
  w("src/a.js", "/** @type {import('../fixtures/ignored.mjs').version} */\nlet optional;\n");
  w("fixtures/probe.mjs", original);
  git("init", "-q"); git("add", "-A"); git("commit", "-qm", "base");
  const lsp = new Lsp({ root: dir, src: "src", anchor: "src/a.js", idleMs: 0 });
  const fallback = Error("compiler fallback selected");
  lsp.prepare = async () => { throw fallback; };
  const diagnose = () => lsp.diagnose("src/a.js");
  const unchanged = "0 new since HEAD in src/a.js (project inputs unchanged; pre-existing diagnostics were not enumerated; all: true lists them)";
  const remove = file => fs.unlinkSync(path.join(dir, file));
  try {
    w("fixtures/probe.mjs", changed);
    assert.deepEqual([await diagnose(), lsp.proc], [unchanged, null]);

    // This ignored path does not enter Git status. The live compiler input
    // list catches it as soon as the existing import starts resolving to it.
    w("fixtures/ignored.mjs", original);
    await assert.rejects(diagnose(), fallback);
    remove("fixtures/ignored.mjs");
    assert.equal(await diagnose(), unchanged);

    w("package.json", '{"type":"module"}\n');
    await assert.rejects(diagnose(), fallback);
    remove("package.json");

    w("fixtures/new.mjs", original);
    await assert.rejects(diagnose(), fallback);
    remove("fixtures/new.mjs");
    w("jsconfig.json", jsconfig({ include: ["src/excluded.js"] }));
    await assert.rejects(diagnose(), fallback);
    w("jsconfig.json", jsconfig());

    // A real external dependency cannot be proven irrelevant even when the
    // only dirty path has the same extension and status as the first case.
    w("src/a.js", "const dependency = () => import('../fixtures/probe.mjs');\n");
    w("fixtures/probe.mjs", original);
    git("add", "-A"); git("commit", "-qm", "import external dependency");
    w("fixtures/probe.mjs", changed);
    await assert.rejects(diagnose(), fallback);
    if (process.platform !== "win32") {
      remove("fixtures/probe.mjs");
      fs.symlinkSync("../src/a.js", path.join(dir, "fixtures/probe.mjs"));
      await assert.rejects(diagnose(), fallback);
    }
  } finally { lsp.stop(); fs.rmSync(dir, { recursive: true, force: true }); }
});

test("diagnostics see changed configured dependencies outside the navigation index", async () => {
  const { dir, w, git } = lspFixture("lsp-external-delta-");
  const consumer = "src/consumer.js", provider = "lib/provider.js";
  const original = "export function ping(value, more) { return value + more; }\n";
  const changed = "export function ping(value) { return value; }\n";
  w("jsconfig.json", jsconfig({ include: ["src/**/*.js", "lib/**/*.js"] }));
  w(provider, original);
  w(consumer, "import { ping } from '../lib/provider.js';\nconst result = ping(1, 2);\n");
  git("init", "-q"); git("add", "-A"); git("commit", "-qm", "base");
  const worker = () => new Lsp({ root: dir, src: "src", anchor: consumer, idleMs: 0 });
  const warm = worker(), cold = worker();
  const arityError = /TS2554 Expected 0-1 arguments, but got 2/;
  const evidence = text => ({
    clean: /^0 high-signal diagnostics/.test(text),
    skipped: /HEAD subtraction skipped: compiler inputs outside the index/.test(text),
    arityError: arityError.test(text),
  });
  const clean = { clean: true, skipped: false, arityError: false };
  const unclassified = { clean: false, skipped: true, arityError: true };
  try {
    const before = evidence(await warm.diagnose(consumer, true));
    const workerWasWarm = Boolean(warm.proc);
    w(provider, changed);
    const freshDelta = evidence(await cold.diagnose(consumer));
    const warmAll = evidence(await warm.diagnose(consumer, true));

    w(provider, original);
    const reverted = evidence(await warm.diagnose(consumer, true));
    w(provider, changed);
    const warmDelta = evidence(await warm.diagnose(consumer));
    const providerWasIndexed = warm.mtimes.has(provider);

    w(provider, original);
    const final = evidence(await warm.diagnose(consumer, true));
    assert.deepEqual({ before, workerWasWarm, freshDelta, warmAll, reverted, warmDelta, providerWasIndexed, final }, {
      before: clean, workerWasWarm: true, freshDelta: unclassified,
      warmAll: { clean: false, skipped: false, arityError: true },
      reverted: clean, warmDelta: unclassified, providerWasIndexed: false, final: clean,
    });
  } finally { warm.stop(); cold.stop(); fs.rmSync(dir, { recursive: true, force: true }); }
});

test("failed alias expansion is a retryable error in both callers and references", async () => {
  const { dir, w } = lspFixture("lsp-alias-retry-");
  const decl = "src/a.js", other = "src/b.js";
  w(decl, "function ping() {}\n");
  w(other, "function consumer() { ping(); }\n");
  const lsp = new Lsp({ root: dir, src: "src", anchor: decl, idleMs: 0 });
  const loc = (file, character) => ({ uri: lsp.uriOf(file), range: { start: { line: 0, character } } });
  lsp.mtimes.set(decl, "a"); lsp.mtimes.set(other, "b");
  lsp.ensureOpen = () => 1;
  lsp.at = async () => ({ p: { file: decl, line0: 0, col0: 9 }, result: [loc(decl, 9)] });
  let failed = true;
  lsp.request = async method => {
    if (failed && method === "textDocument/references") throw Error("fixture hop failed");
    return method === "textDocument/references" ? [loc(decl, 9), loc(other, 22)] : [];
  };
  try {
    for (const name of ["lsp_references", "lsp_callers"]) {
      const r = await callTool(lsp, name, { file: decl, line: 1, column: 10 });
      assert.equal(r.isError, true);
      assert.equal(r.content[0].text, "Alias traversal incomplete at src/a.js:1:10; retry this LSP query (fixture hop failed)");
    }
    failed = false;
    for (const name of ["lsp_references", "lsp_callers"]) {
      const r = await callTool(lsp, name, { file: decl, line: 1, column: 10 });
      assert.equal(r.isError, false, r.content[0].text);
      const hits = r.content[0].text.split("\n").slice(1).map(row => row.trim().split(/\s+/, 1)[0].split(":", 2).join(":"));
      assert.deepEqual(hits.filter(fileLine => fileLine === `${other}:1`), [`${other}:1`], r.content[0].text);
    }
  } finally { lsp.stop(); fs.rmSync(dir, { recursive: true, force: true }); }
});

test("ES module outlines separate exports, re-exports and private object keys", { timeout: 60000 }, async () => {
  const { dir, w } = lspFixture("lsp-module-outline-");
  w("jsconfig.json", jsconfig());
  w("src/a.js", "const Anchor = {};\n");
  w("fixtures/private.mjs", "export const original = 1;\n");
  w("fixtures/module.mjs", "const details = { hidden: 1 };\nexport async function run() { return details.hidden; }\nexport { original as shared } from './private.mjs';\n");
  const lsp = new Lsp({ root: dir, src: "src", anchor: "src/a.js", idleMs: 0 });
  try {
    const args = { file: "fixtures/module.mjs", format: "concise" };
    const readOutline = async all => {
      const result = await callTool(lsp, "lsp_outline", { ...args, all });
      assert.equal(result.isError, false, result.content[0].text);
      return result.content[0].text.split("\n").slice(2).map(row => row.trim().split(/\s+/));
    };
    const exports = [["[export]", "run", "function", ":2"], ["[re-export]", "shared", "variable", ":3"]];
    assert.deepEqual(await readOutline(false), [...exports, ["…", "all:", "true", "lists", "internal", "declarations"]]);
    const fullOutline = await readOutline(true);
    assert.deepEqual(fullOutline.slice(0, 2), exports);
    assert.deepEqual(fullOutline.slice(2).map(([name]) => name), ["details", "hidden"]);
  } finally { lsp.stop(); fs.rmSync(dir, { recursive: true, force: true }); }
});

test("CommonJS whole exports and named writes lead to their source and bodies", async () => {
  const { dir, w } = lspFixture("lsp-cjs-exports-");
  const exportFile = "fixtures/backend.cjs";
  w("jsconfig.json", jsconfig());
  w("src/anchor.js", "const Anchor = {};\n");
  w(exportFile, `"use strict";
/** Converts a sample. */
function convert(sample) {
  return sample + 1;
}
module.exports = {
  convert,
};
const preview = module["exports"];
module.exports["action"] = convert;
`);
  w("fixtures/importer.cjs", `const backend = require("./backend.cjs");\nbackend.convert(2);\n`);
  const lsp = new Lsp({ root: dir, src: "src", anchor: "src/anchor.js", idleMs: 0 });
  const call = async (name, args) => {
    const answer = await callTool(lsp, name, args);
    assert.equal(answer.isError, false, answer.content[0].text);
    return answer.content[0].text.split("\n");
  };
  const assignment = `${exportFile}:6:8  [def] module.exports = {`;
  try {
    for (const at of [{ file: exportFile, line: 6, column: 8 }, { file: exportFile, line: 9, column: 25 },
      { file: exportFile, symbol: "module.exports", line: 9 }]) {
      const answer = await call("lsp_definition", { ...at, body: true, maxLines: 2 });
      assert.equal(answer[1], assignment);
      assert.deepEqual(answer.slice(-3).map(row => row.trim()), ["6  module.exports = {", "7    convert,", "… 1 more lines (maxLines)"]);
    }
    const named = await call("lsp_definition", { file: exportFile, symbol: "module.exports.action", body: true });
    assert.equal(named[1], `${exportFile}:3:10  [def] function convert(sample) {`);
    assert.deepEqual(named.slice(-3).map(row => row.trim()), ["3  function convert(sample) {", "4    return sample + 1;", "5  }"]);

    const hover = await call("lsp_hover", { file: exportFile, line: 9, column: 25 });
    assert.equal(hover.find(row => row.startsWith("at ")), `at ${assignment}`);
    const namedHover = await call("lsp_hover", { file: exportFile, symbol: "module.exports.action" });
    assert.equal(namedHover.find(row => row.startsWith("at ")), `at ${named[1]}`);
    const alias = await call("lsp_definition", { file: "fixtures/importer.cjs", symbol: "backend", body: true });
    assert.deepEqual(alias.slice(-3).map(row => row.trim()), ["6  module.exports = {", "7    convert,", "8  };"]);
    const importedMember = await call("lsp_definition", { file: "fixtures/importer.cjs", symbol: "backend.convert" });
    assert.equal(importedMember[1], named[1]);
  } finally { lsp.stop(); fs.rmSync(dir, { recursive: true, force: true }); }
});

test("CommonJS source anchors keep competing whole writes and decline shadowed or detached wrappers", async () => {
  const { dir, w } = lspFixture("lsp-cjs-competing-");
  const file = "fixtures/choices.cjs";
  w("src/anchor.js", "const Anchor = {};\n");
  w(file, `module.exports = { first: true };
if (pickOther) module["exports"] = { other: true };
const current = module.exports;
exports.detached = 1;
function shadow(module, exports) {
  module.exports = {};
  exports.local = 2;
}
`);
  w("fixtures/shorthand.cjs", "function made() {}\nexports.exposed = made;\n");
  w("fixtures/rebound.cjs", "module = alternate;\nmodule.exports = 5;\n");
  const lsp = new Lsp({ root: dir, src: "src", anchor: "src/anchor.js", idleMs: 0 });
  const targets = (file, line, column) => lsp.commonJsTargets({ file, line0: line - 1, col0: column - 1 }).map(result =>
    [result.range.start.line + 1, result.range.start.character + 1]);
  try {
    assert.deepEqual(targets(file, 3, 24), [[1, 8], [2, 24]]);
    assert.deepEqual(targets(file, 2, 24), [[2, 24]]);
    assert.deepEqual(targets(file, 4, 9), []);
    assert.deepEqual(targets(file, 6, 10), []);
    assert.deepEqual(targets(file, 7, 11), []);
    assert.deepEqual(targets("fixtures/shorthand.cjs", 2, 9), [[1, 10]]);
    assert.deepEqual(targets("fixtures/rebound.cjs", 2, 8), []);
  } finally { lsp.stop(); fs.rmSync(dir, { recursive: true, force: true }); }
});

test("an unresolved window factory and a known missing object member have distinct errors", async () => {
  const { dir, w } = lspFixture("lsp-dynamic-window-");
  w("src/a.js", "window.Runtime = Factory.create();\nwindow.Literal = { present: 1 };\nwindow.Runtime = null;\n");
  const lsp = new Lsp({ root: dir, src: "src", anchor: "src/a.js", idleMs: 0 });
  try {
    lsp.scan(true);
    await assert.rejects(lsp.textFallback(["Runtime", "race"], "textDocument/definition"),
      /cannot verify member race; unresolved values at src\/a\.js:1 \(Factory\.create\(\)\)/);
    await assert.rejects(lsp.textFallback(["Literal", "race"], "textDocument/definition"), /window\.Literal .* has no member race/);
  } finally { lsp.stop(); fs.rmSync(dir, { recursive: true, force: true }); }
});

test("window factory members resolve through the exported callable and its return bindings", async () => {
  const { dir, w } = lspFixture("lsp-window-factory-");
  w("jsconfig.json", jsconfig());
  w("src/factory.js", `const Factory = (() => {
  function create() {
    function actual() { return 1; }
    function internal() { return { privateMember() {} }; }
    const api = Object.freeze({ race: actual });
    return api;
  }
  return { create };
})();
`);
  w("src/boot.js", `window.runtime = null;
window.runtime = Factory.create();
runtime.race();
window.runtime.race();
function shadows(runtime) { return runtime.race(); }
`);
  const lsp = new Lsp({ root: dir, src: "src", anchor: "src/boot.js", idleMs: 0 });
  const call = async (name, args) => {
    const result = await callTool(lsp, name, args);
    return { error: result.isError, text: result.content[0].text };
  };
  try {
    const definition = await call("lsp_definition", { symbol: "runtime.race", body: true });
    assert.equal(definition.error, false, definition.text);
    assert.equal(definition.text.split("\n")[1], "src/factory.js:3:14  [def] function actual() { return 1; }");
    const refs = await call("lsp_references", { symbol: "runtime.race", format: "concise" });
    assert.equal(refs.error, false, refs.text);
    assert.deepEqual(refs.text.split("\n").slice(1), ["src/boot.js:3:9  [use] (top level)", "src/boot.js:4:16  [use] (top level)", "src/factory.js:3:14  [def] (Factory › create)"]);
    const missing = await call("lsp_definition", { symbol: "runtime.privateMember" });
    assert.deepEqual(missing, { error: true, text: "window.runtime (src/boot.js:1) has no member privateMember in its statically resolved factory returns" });
    for (const [line, column] of [[3, 9], [4, 16]]) {
      const at = await call("lsp_definition", { file: "src/boot.js", line, column });
      assert.equal(at.error, false, at.text);
      assert.equal(at.text.split("\n")[1], definition.text.split("\n")[1]);
    }
    const shadowed = await call("lsp_definition", { file: "src/boot.js", line: 5, column: 44 });
    assert.equal(shadowed.error, false, shadowed.text);
    assert.equal(shadowed.text.split(" ", 2).join(" "), "0 definitions");
    assert.deepEqual(shadowed.text.split("\n").slice(1).filter(row => row.startsWith("src/")), []);
  } finally { lsp.stop(); fs.rmSync(dir, { recursive: true, force: true }); }
});

test("window factory navigation preserves partial results and declines ambiguous factories", async () => {
  const { dir, w } = lspFixture("lsp-window-factory-uncertain-");
  w("src/a.js", `const Branch = { create(dynamic) {
  if (dynamic) return unknown();
  return {
    visible() {},
  };
} };
const Replaced = { create: () => ({ wrong: true }) };
const Duplicate = { create: () => ({ wrong: true }) };
`);
  w("src/b.js", `const Duplicate = { create: () => ({ wrong: false }) };
Replaced.create = unknown;
window.BranchApi = Branch.create(flag);
window.ReplacedApi = Replaced.create();
window.DuplicateApi = Duplicate.create();
function install(Branch) { window.ShadowApi = Branch.create(); }
`);
  const lsp = new Lsp({ root: dir, src: "src", anchor: "src/a.js", idleMs: 0 });
  try {
    lsp.scan(true);
    const resolve = (head, member) => lsp.textFallback([head, member], "textDocument/definition");
    assert.deepEqual((await resolve("BranchApi", "visible")).p, { file: "src/a.js", line0: 3, col0: 4 });
    for (const [head, member, line, factory] of [["BranchApi", "missing", 3, "Branch"],
      ["ReplacedApi", "wrong", 4, "Replaced"], ["DuplicateApi", "wrong", 5, "Duplicate"], ["ShadowApi", "visible", 6, "Branch"]]) {
      await assert.rejects(resolve(head, member), { message: `window.${head} (src/b.js:${line}): cannot verify member ${member}; unresolved values at src/b.js:${line} (${factory}.create())` });
    }
  } finally { lsp.stop(); fs.rmSync(dir, { recursive: true, force: true }); }
});

test("scoped factory member navigation excludes unrelated properties with the same name", async () => {
  const { dir, w } = lspFixture("lsp-factory-use-scope-");
  w("jsconfig.json", jsconfig());
  w("src/tape.js", `const Tape = (() => {
  function create() {
    function apply(value) { return value; }
    return { apply };
  }
  return { create };
})();
function inspect() {}
`);
  w("src/boot.js", "const playback = Tape.create();\nplayback.apply(1);\n");
  w("src/alias.js", "const held = playback.apply;\n");
  w("src/unrelated.js", "const inventory = { apply() {}, inspect() {} };\ninventory.apply();\ninventory.inspect();\n");
  const lsp = new Lsp({ root: dir, src: "src", anchor: "src/boot.js", idleMs: 0 });
  const call = async (name, args) => {
    const result = await callTool(lsp, `lsp_${name}`, args);
    const text = result.content[0].text;
    assert.equal(result.isError, false, text);
    const [header, ...rows] = text.split("\n");
    return { header, rows: rows.filter(Boolean) };
  };
  try {
    const anchor = { file: "src/tape.js", line: 3, column: 14 };
    const unrelated = { ...anchor, path: "src/unrelated.js" };
    const absent = await call("references", { ...unrelated, includeDeclaration: false });
    assert.equal(absent.header.split(" (")[0], "0 references in 0 files");
    assert.equal(absent.header.split("; ").at(-1), "factory member Tape.create().apply has no named-instance matches here (aliases and instance handoffs may be missed))");
    assert.deepEqual(absent.rows, []);

    const callers = await call("callers", unrelated);
    assert.equal(callers.header.split(" (")[0], "0 uses in 0 functions across 0 files");
    assert.deepEqual(callers.rows, []);

    const real = await call("references", { ...anchor, path: "src/boot.js", includeDeclaration: false });
    assert.deepEqual(real.rows, ["src/boot.js:2:10  [use] (top level)  playback.apply(1);"]);

    const alias = await call("references", { ...anchor, path: "src/alias.js", includeDeclaration: false });
    assert.deepEqual(alias.rows, ["src/alias.js:1:23  [alias] (top level)  const held = playback.apply;"]);
    assert.equal(alias.header.split("; ").find(part => part.startsWith("factory member ")), undefined);

    const ordinary = await call("references", { ...unrelated, line: 8, column: 10, includeDeclaration: false });
    assert.deepEqual(ordinary.rows, ["src/unrelated.js:3:11  [use] (top level)  inventory.inspect();"]);
  } finally { lsp.stop(); fs.rmSync(dir, { recursive: true, force: true }); }
});

// Field test 2026-10-30 (scratch/mcp-field-lsp-debugger-gateway.md A): callers at an
// exported declaration kept only the export's uses; an out-of-range file+line answered
// for another name; Head.member references lost the [def] behind a destructured re-export.
test("fixture: callers merge same-file uses, positions are bounds-checked, re-export chains reach the def", { timeout: 60000 }, async () => {
  const { dir, w } = lspFixture("lsp-mcp5-");
  w("jsconfig.json", jsconfig());
  w("src/a.js", `"use strict";\nconst Alpha = (function () {\n  function ping(x) { return x + 1; }\n  function twice(x) { return ping(ping(x)); }\n  return { ping, twice };\n})();\n`);
  w("src/s.js", `"use strict";\nconst Spline = (function () {\n  function curv(t) { return t * 2; }\n  return { curv };\n})();\n`);
  w("src/t.js", `"use strict";\nconst Trk = (function () {\n  const { curv } = Spline;\n  return { curv };\n})();\n`);
  w("src/b.js", `"use strict";\nconst v = Alpha.ping(1);\nconst k = Trk.curv(2) + Trk.curv(3);\n`);
  const lsp = new Lsp({ root: dir, src: "src", anchor: "src/a.js", idleMs: 0 });
  const text = async (name, args) => { const r = await callTool(lsp, name, args); return { err: r.isError, t: r.content[0].text }; };
  try {
    let r = await text("lsp_callers", { file: "src/a.js", line: 3, column: 12 });
    // Same-file calls (twice) survive the re-anchor on Alpha.ping; its export's use stays.
    assert.equal(r.t, "3 uses in 2 functions across 2 files (query at src/a.js:3:12)\nsrc/a.js:4  Alpha › twice  ×2  (line 4)\nsrc/b.js:2  top level  ×1");

    r = await text("lsp_hover", { file: "src/a.js", line: 3, column: 500 });
    assert.equal(r.err, true);
    assert.equal(r.t, "line 3 of src/a.js has 36 characters; column 500 is past its end");
    r = await text("lsp_definition", { file: "src/a.js", line: 999999 });
    assert.equal(r.err, true);
    assert.equal(r.t, "src/a.js has 6 lines; line 999999 is out of range");
    r = await text("lsp_hover", { file: "src/a.js", line: 3, column: 37 });
    assert.equal(r.err, false, "the end-of-line cursor stays valid");

    r = await text("lsp_references", { symbol: "Trk.curv" });
    // Trk's export → its `curv` alias of Spline → Spline's export → the [def]; the header names both ends.
    assert.equal(r.t, "6 references in 3 files (Trk.curv resolved from a use at src/b.js:3:15; declared at src/s.js:3:12)\n" +
      "src/b.js:3:15  [use] (top level)  const k = Trk.curv(2) + Trk.curv(3);\nsrc/b.js:3:29  [use] (top level)  const k = Trk.curv(2) + Trk.curv(3);\n" +
      "src/s.js:3:12  [def] (Spline)  function curv(t) { return t * 2; }\nsrc/s.js:4:12  [export] (Spline)  return { curv };\n" +
      "src/t.js:3:11  [alias] (Trk)  const { curv } = Spline;\nsrc/t.js:4:12  [export] (Trk)  return { curv };");
  } finally { lsp.stop(); fs.rmSync(dir, { recursive: true, force: true }); }
});

test("fixture: exportsIn reads the module's own return, never a nested one or a // in a string", { timeout: 60000 }, async () => {
  const { dir, w } = lspFixture("lsp-mcp3-");
  w("jsconfig.json", jsconfig());
  w("src/log.js", `"use strict";\nconst Lg = (function () {\n  const BASE = "https://a.b/c";\n  function fn() { return 1; }\n  function inner() { return 2; }\n  return {\n    BASE, fn,\n    warn(ns) { return { consoleNs: ns, bufferNs: ns }; },\n    // other: a comment, not a key\n    other: () => inner(),\n  };\n})();\n`);
  const lsp = new Lsp({ root: dir, src: "src", anchor: "src/log.js", idleMs: 0 });
  try {
    const r = await callTool(lsp, "lsp_outline", { symbol: "Lg", all: true });
    // BASE, fn, warn, other are the module's keys (the "https://" string and the comment do not cut the list); inner is internal.
    assert.match(r.content[0].text, /Lg {2}:2 {2}IIFE module: 4 exported, 1 internal/, r.content[0].text);
    assert.doesNotMatch(r.content[0].text, /\[export\] (consoleNs|bufferNs) /, "keys of an object returned by a method are not module exports");
    assert.match(r.content[0].text, /\[export\] other {2}function/, "an arrow-valued key reads as a function");
    for (const bad of [{ file: "../outside.js" }, { file: "jsconfig.json" }]) {
      const d = await callTool(lsp, "lsp_diagnostics", bad);
      assert.equal(d.isError, true); assert.match(d.content[0].text, /inside the workspace|checks JavaScript/);
    }
  } finally { lsp.stop(); fs.rmSync(dir, { recursive: true, force: true }); }
});

test("fixture: declaration freshness, owner boundaries, lexical aliases, dependency baseline and file lifecycle", { timeout: 60000 }, async () => {
  const base = path.join(ROOT, "scratch"); fs.mkdirSync(base, { recursive: true });
  const { dir, w, git } = lspFixture("lsp-hardening-", base);
  w("jsconfig.json", jsconfig({ typeAcquisition: false, include: ["src/**/*.js", "types/**/*.d.ts"] }));
  w("src/a.js", "const Alpha = { ping(x) { return x; } };\n");
  w("src/b.js", "const value = Alpha.ping(1);\n");
  w("src/w.js", "window.Beta = { KEY: 1 };\nwindow.Other = { nope: 2 };\nfunction local() { const { KEY: key } = Beta; return key; }\nfunction unrelated(key) { return key; }\n// const { KEY: commented } = Beta;\nfunction unrelatedComment(commented) { return commented; }\nfunction alias() { const B = Beta; return B.KEY; }\nfunction shadow(B) { return B.KEY; }\nfunction shadowOwner() { const Beta = { shadowOnly: 2 }; }\n");
  w("src/frozen.js", "window.Frozen = (function () {\n  function resolve() { return 1; }\n  function internal() { return 2; }\n  return Object.freeze({ resolve });\n})();\n");
  w("src/assigned.js", "window.Merged = Object.assign(window.Merged || {}, { first: 1 });\n");
  w("src/assigned-extra.js", "window.Merged = Object.assign(window.Merged || {}, Object.freeze({ second: 2 }));\nwindow.Foreign = { hidden: 3 };\n");
  w("types/game-ctx.d.ts", "interface GameCtx {\n  old: number;\n}\ninterface OldType {}\n");
  git("init", "-q"); git("add", "."); git("commit", "-qm", "base");
  const lsp = new Lsp({ root: dir, src: "src", anchor: "src/a.js", idleMs: 0 });
  const q = async (name, args) => { const r = await callTool(lsp, name, args); assert.equal(r.isError, false, r.content[0].text); return r.content[0].text; };
  try {
    assert.match(await q("lsp_definition", { symbol: "G.old" }), /old: number/);
    w("types/game-ctx.d.ts", "interface GameCtx {\n  fresh: string;\n}\ninterface FreshType {}\n");
    assert.match(await q("lsp_definition", { symbol: "G.fresh" }), /fresh: string/);
    assert.equal((await callTool(lsp, "lsp_definition", { symbol: "G.old" })).isError, true);
    assert.match(await q("lsp_definition", { symbol: "FreshType" }), /interface FreshType/);
    assert.equal((await callTool(lsp, "lsp_definition", { symbol: "OldType" })).isError, true);
    assert.equal((await callTool(lsp, "lsp_definition", { symbol: "Beta.nope" })).isError, true);
    assert.equal((await callTool(lsp, "lsp_definition", { symbol: "Beta.shadowOnly" })).isError, true);
    assert.match(await q("lsp_definition", { symbol: "Frozen.resolve" }), /function resolve/);
    assert.equal((await callTool(lsp, "lsp_definition", { symbol: "Frozen.internal" })).isError, true);
    assert.match(await q("lsp_definition", { symbol: "Merged.first" }), /src\/assigned\.js/);
    assert.match(await q("lsp_definition", { symbol: "Merged.second" }), /src\/assigned-extra\.js/);
    assert.equal((await callTool(lsp, "lsp_definition", { symbol: "Merged.hidden" })).isError, true);
    const refs = await q("lsp_references", { symbol: "Beta.KEY", includeDeclaration: false });
    assert.doesNotMatch(refs, /\[def\]|unrelated|commented|shadow/);
    assert.match(refs, /return key/); assert.match(refs, /return B\.KEY/);
    assert.match(refs, /^3 references/, refs); // alias binding, same-line local read, whole-object alias read
    assert.match(await q("lsp_diagnostics", { file: "src/b.js" }), /0 high-signal diagnostics.*HEAD subtraction skipped/);
    w("src/a.js", "const Alpha = { ping() { return 1; } };\n");
    const diag = await q("lsp_diagnostics", { file: "src/b.js" });
    assert.match(diag, /HEAD subtraction skipped.*dependencies differ from HEAD/);
    assert.match(diag, /TS2554 Expected 0 arguments, but got 1/);
    await q("lsp_definition", { symbol: "Alpha.ping" });
    fs.renameSync(path.join(dir, "src/a.js"), path.join(dir, "src/moved.js"));
    assert.match(await q("lsp_definition", { symbol: "Alpha.ping" }), /src\/moved\.js/);
    fs.unlinkSync(path.join(dir, "src/moved.js"));
    assert.equal((await callTool(lsp, "lsp_definition", { symbol: "Alpha.ping" })).isError, true);
    w("src/new.js", "const Added = { yes: 1 };\nconst useAdded = Added.yes;\n");
    assert.match(await q("lsp_definition", { symbol: "Added.yes" }), /src\/new\.js/);
    // A staged rename has a source path in status's unprefixed second record.
    // Moving a dependency outside src must prevent a false clean HEAD baseline.
    w("src/a.js", "const Alpha = { ping(x) { return x; } };\n");
    git("checkout", "HEAD", "--", "types/game-ctx.d.ts");
    fs.unlinkSync(path.join(dir, "src/new.js"));
    git("mv", "src/a.js", "outside-a.js");
    const movedDependency = await q("lsp_diagnostics", { file: "src/b.js" });
    assert.match(movedDependency, /HEAD subtraction skipped.*dependencies differ from HEAD/);
    assert.match(movedDependency, /TS2304 Cannot find name 'Alpha'/);
  } finally { lsp.stop(); fs.rmSync(dir, { recursive: true, force: true }); }
});


// ── apex-lsp accuracy batch #6716: scenery `api` destructures, renamed destructures and G["x"] writes (#6492), the
// PARTIAL label outside the configured project (#6491), the APX member baseline of a dependency edit (#6490). ──
const tool = lsp => async (name, args) => { const r = await callTool(lsp, name, args); return { err: r.isError, t: r.content[0].text }; };
// Parsed answers: rows keyed `file:line[:col]` with the tag / code, a callers row's ×count and via; files: true counts.
const rowsOf = t => t.split("\n").slice(1).map(l => /^(\S+?:\d+(?::\d+)?)\s+(?:\[(\w+)\]|(APX\d|TS\d+))?.*?(?:\(via ([\w$]+)\))?\s*(?:×(\d+))?(?:\s+\(lines? [^)]*\))?$/.exec(l))
  .filter(Boolean).map(([, at, tag, code, via, n]) => ({ at, tag: tag || code, via, n: n && Number(n) }));
const tagAt = t => new Map(rowsOf(t).map(r => [r.at.split(":").slice(0, 2).join(":"), r.tag]));
const filesOf = t => new Map(t.split("\n").slice(1).map(l => l.split(" ")).filter(x => x.length === 2).map(([f, n]) => [f, Number(n)]));
const head = t => t.split("\n")[0];

// #6490: the HEAD baseline's member index came from the working tree, so a dropped export
// counted its own APX1 row as pre-existing and diag reported 0 new.
test("#6490: a dependency that drops an export makes the caller's APX1 row new", { timeout: 60000 }, async () => {
  const { dir, w, git } = lspFixture("lsp-6490-");
  w("jsconfig.json", jsconfig());
  w("src/a.js", `"use strict";\nconst Alpha = (function () {\n  function ping(x) { return x; }\n  function forTeam(t) { return t; }\n  return { ping, forTeam };\n})();\n`);
  w("src/b.js", `"use strict";\nconst v = Alpha.forTeam(1);\n`);
  w("src/unrelated.js", `"use strict";\nconst Unrelated = 2;\n`);
  w("tools/manifest.cjs", `module.exports = { HARD_EDGES: [["src/a.js", "src/b.js"]] };\n`);
  git("init", "-q"); git("add", "-A"); git("commit", "-qm", "base");
  const lsp = new Lsp({ root: dir, src: "src", anchor: "src/a.js", idleMs: 0 });
  const q = tool(lsp);
  try {
    assert.equal(head((await q("lsp_diagnostics", { file: "src/b.js" })).t).split(" in ")[0], "0 new since HEAD");
    lsp.stopCompiler();
    w("src/a.js", `"use strict";\nconst Alpha = (function () {\n  function ping(x) { return x; }\n  function forTeam(t) { return t; }\n  return { ping };\n})();\n`);
    const { structuredContent: preview } = await callTool(lsp, "lsp_diagnostics_change");
    assert.equal(preview.dryRun, true);
    assert.equal(preview.plan.head, gitIn(dir)("rev-parse", "HEAD"));
    assert.equal(preview.plan.coverage.dependents, "direct-manifest");
    assert.deepEqual(preview.plan.candidates, [{ file: "src/a.js", reason: "changed" }, {
      file: "src/b.js", reason: "declared-dependent", provider: "src/a.js", manifestKey: "HARD_EDGES", manifestPosition: 1,
    }]);
    assert.equal(lsp.proc, null, "the cold change plan never starts the compiler");
    const { structuredContent: capped } = await callTool(lsp, "lsp_diagnostics_change", { maxFiles: 1 });
    assert.deepEqual(capped.plan.omitted, [{ file: "src/b.js", reason: "file-limit" }]);
    const { structuredContent: executed } = await callTool(lsp, "lsp_diagnostics_change", { dryRun: false });
    assert.deepEqual(executed.plan, preview.plan);
    assert.equal(executed.stopped, null);
    assert.deepEqual(executed.results.map(x => [x.file, x.isError]), [["src/a.js", false], ["src/b.js", false]]);
    const diagnostics = executed.results.find(x => x.file === "src/b.js").text;
    assert.match(head(diagnostics), /^1 new since HEAD in src\/b\.js .*baseline with 1 other edited file at HEAD \(src\/a\.js\)/, diagnostics);
    assert.deepEqual(rowsOf(diagnostics).map(x => [x.at.split(":").slice(0, 2).join(":"), x.tag]), [["src/b.js:2", "APX1"]], diagnostics);
    const hover = await q("lsp_hover", { file: "src/b.js", line: 2, column: 11 });
    assert.equal(hover.err, false, hover.t);
    const type = hover.t.split("```")[1];
    const members = type.split("\n").map(line => line.trim().split(":")[0]);
    assert.deepEqual(members.filter(name => name === "ping" || name === "forTeam"), ["ping"], hover.t);
    // Put back: nothing new, and the cached working-tree index is not poisoned by the baseline.
    git("checkout", "--", "src/a.js");
    assert.equal(head((await q("lsp_diagnostics", { file: "src/b.js", all: true })).t).split(" ").slice(0, 2).join(" "), "0 high-signal");
  } finally { lsp.stop(); fs.rmSync(dir, { recursive: true, force: true }); }
});

test("change diagnostics cap check starts and stop if the pinned HEAD moves", async t => {
  const { dir, w, git } = lspFixture("lsp-change-budget-");
  w("src/a.js", "const v = 1;\n");
  w("src/removed.js", "const Gone = true;\n");
  git("init", "-q"); git("add", "-A"); git("commit", "-qm", "base");
  const baseline = gitIn(dir)("rev-parse", "HEAD");
  w("src/a.js", "const v = 2;\n");
  w("src/new.js", "const Added = true;\n");
  fs.unlinkSync(path.join(dir, "src/removed.js"));
  const lsp = new Lsp({ root: dir, src: "src", idleMs: 0 });
  const run = options => callTool(lsp, "lsp_diagnostics_change", { ...options, dryRun: false, includeDependents: false });
  try {
    let now = 0;
    const clock = t.mock.method(performance, "now", () => now);
    lsp.diagnose = async (file, all, head) => {
      assert.deepEqual([file, all, head], ["src/a.js", false, baseline]);
      now = 2;
      return "check finished";
    };
    const { structuredContent: budget } = await run({ budgetMs: 1 });
    clock.mock.restore();
    assert.deepEqual(budget.plan.omitted, [{ file: "src/removed.js", reason: "removed" }]);
    assert.deepEqual(budget.results.map(r => [r.file, r.text]), [["src/a.js", "check finished"]]);
    assert.deepEqual([budget.stopped, budget.unstarted], ["start-budget", ["src/new.js"]]);

    lsp.diagnose = async (file, all, head) => {
      assert.deepEqual([file, all, head], ["src/a.js", false, baseline]);
      git("commit", "-qam", "new baseline");
      return "pinned check finished";
    };
    const { structuredContent: drift } = await run({});
    assert.equal(drift.plan.head, baseline);
    assert.deepEqual(drift.results.map(r => r.file), ["src/a.js"]);
    assert.deepEqual([drift.stopped, drift.unstarted], ["head-changed", ["src/new.js"]]);
  } finally { lsp.stop(); fs.rmSync(dir, { recursive: true, force: true }); }
});

// #6492: refs TrackGeom.addBox listed 7 of the 56 consumer files: scenery callbacks destructure from `api`.
test("#6492: scenery api destructures, renamed destructures and G[\"x\"] writes are references", { timeout: 60000 }, async () => {
  const { dir, w } = lspFixture("lsp-6492-");
  w("jsconfig.json", jsconfig());
  w("src/core/geom.js", `"use strict";\nconst TrackGeom = (function () {\n  function addBox(o) { return o; }\n  return { addBox };\n})();\nconst Lut = (function () {\n  const table = [1];\n  return { table };\n})();\n`);
  w("src/core/use.js", `"use strict";\nconst one = TrackGeom.addBox(1);\nconst { table: lutTable } = Lut;\nconst first = lutTable[0];\n`);
  w("src/circuits/scenery/zz.js", `"use strict";\nwindow.TrackScenery = {};\nwindow.TrackScenery.zz = function (api) {\n  const { addBox, vadd } = api;\n  addBox(1);\n  addBox(2);\n};\n`);
  w("src/elsewhere.js", `"use strict";\nfunction notScenery(api) { const { addBox } = api; return addBox(3); }\nfunction bagged(bag) { const { addBox } = bag; return addBox(4); }\n`);
  w("src/race.js", `"use strict";\nconst Race = { create(G) {\n  const orig = G.endRace;\n  G["endRace"] = function () { return orig(); };\n} };\n`);
  w("types/game-ctx.d.ts", "interface GameCtx {\n  endRace(): void;\n}\n");
  const lsp = new Lsp({ root: dir, src: "src", anchor: "src/core/geom.js", idleMs: 0 });
  const q = tool(lsp);
  try {
    let r = await q("lsp_references", { symbol: "TrackGeom.addBox", files: true });
    const files = filesOf(r.t);
    assert.equal(files.get("src/circuits/scenery/zz.js"), 3, `the api key and its two calls\n${r.t}`);
    assert.equal(files.has("src/elsewhere.js"), false, "an `api` outside the scenery dirs is not TrackGeom");
    assert.match(head(r.t), /PARTIAL: 2 destructures of addBox from another object not followed .*src\/elsewhere\.js:2 \(= api\), src\/elsewhere\.js:3 \(= bag\)/, r.t);
    r = await q("lsp_callers", { symbol: "TrackGeom.addBox" });
    const row = rowsOf(r.t).find(x => x.at === "src/circuits/scenery/zz.js:5");
    assert.deepEqual(row && [row.via, row.n], ["addBox", 2], r.t);
    r = await q("lsp_references", { symbol: "Lut.table" });
    assert.equal(tagAt(r.t).get("src/core/use.js:3"), "alias", r.t);
    assert.equal(tagAt(r.t).get("src/core/use.js:4"), "use", `the renamed local's use\n${r.t}`);
    r = await q("lsp_references", { symbol: "G.endRace" });
    assert.equal(tagAt(r.t).has("src/race.js:4"), true, `the string-keyed façade write\n${r.t}`);
  } finally { lsp.stop(); fs.rmSync(dir, { recursive: true, force: true }); }
});

// #6491: a file outside jsconfig (tools/, tests/) opens into an inferred project: "1 reference" read as dead, and the answer changed once
// another such file had been opened. Now: the query file's own rows, the PARTIAL label, the same text cold and warm.
test("#6491: a query outside jsconfig is labelled PARTIAL and answers the same cold and warm", { timeout: 60000 }, async () => {
  const { dir, w, git } = lspFixture("lsp-6491-");
  w("jsconfig.json", jsconfig());
  w("src/a.js", `"use strict";\nconst Alpha = { ping() { return 1; } };\n`);
  w("scripts/lib/flags.mjs", `export function parseFlags(argv) {\n  return argv;\n}\n`);
  w("scripts/run.mjs", `import { parseFlags } from "./lib/flags.mjs";\nexport function runTipGate() { return parseFlags([]); }\n`);
  w("spec/run.test.mjs", `import { parseFlags } from "../scripts/lib/flags.mjs";\nparseFlags([1]);\n`);
  git("init", "-q"); git("add", "-A"); git("commit", "-qm", "base");
  const query = { file: "scripts/lib/flags.mjs", line: 1, column: 17 };
  const cold = new Lsp({ root: dir, src: "src", anchor: "src/a.js", idleMs: 0 });
  const warm = new Lsp({ root: dir, src: "src", anchor: "src/a.js", idleMs: 0 });
  try {
    const c = await tool(cold)("lsp_references", query);
    assert.match(head(c.t), /^1 reference in 1 file .*PARTIAL: scripts\/lib\/flags\.mjs is outside jsconfig \(src\/ only\).*git grep -lw parseFlags: 2 other files: scripts\/run\.mjs, spec\/run\.test\.mjs/, c.t);
    // Warm: an unrelated tools file was opened first (its callers query loads the importer into tsc).
    await tool(warm)("lsp_callers", { file: "scripts/run.mjs", line: 2, column: 40 });
    assert.equal((await tool(warm)("lsp_references", query)).t, c.t, "the same answer cold and warm");
    const callers = await tool(warm)("lsp_callers", query);
    assert.match(head(callers.t), /PARTIAL: scripts\/lib\/flags\.mjs is outside jsconfig/, callers.t);
    assert.deepEqual(rowsOf(callers.t).filter(x => !x.at.startsWith("scripts/lib/flags.mjs:")), [], callers.t);
    // A by-name query never answers from a file only an earlier call happened to open.
    const d = await tool(warm)("lsp_definition", { symbol: "runTipGate" });
    assert.equal(d.err, true, d.t);
    assert.match(d.t, /symbol not found: runTipGate.*appears outside src\/ in scripts\/run\.mjs/, d.t);
  } finally { cold.stop(); warm.stop(); fs.rmSync(dir, { recursive: true, force: true }); }
});
