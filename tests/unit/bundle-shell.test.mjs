/**
 * bundle-shell.test.mjs — the deploy-only eager-shell bundler (tools/gen/bundle-shell.mjs, #11105, D-075).
 *
 *  1. The real shell: bundling the committed eager roster (from source) gives ≤ 8 eager script tags, every
 *     bundle parses as a strict script, and no hoisted name collides (with each other or the inline scripts).
 *  2. Isolation (VM): a file that throws inside a bundle stops only itself; later files and later bundles
 *     still run, see the earlier files' top-level consts, and the error is reported with its file.
 *  3. Source maps: a frame in a bundle resolves back to its source file and line.
 *  4. Refusals: shapes a bundle would silently change are build errors.
 * The staged boot itself is CI's `staged-boot` job (ci.yml), which stages with stage.mjs (bundled by default).
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import * as espree from "espree";
import { ROOT, read } from "../helpers/root.mjs";
import { eagerScriptsOf } from "../../tools/check/boot-wall.mjs";
import { minifySource } from "../../tools/desktop/minify.mjs";
import { BUNDLE_DIR, bundleStaged, eagerBlock, hoistFile, assertUniqueNames, inlineNames, splitGroups, resolveBundlePosition }
  from "../../tools/gen/bundle-shell.mjs";

const parse = (code) => espree.parse(code, { ecmaVersion: "latest", sourceType: "script" });
const MAX_EAGER_REQUESTS = 8;
// Fixture paths are built, not literal: they name no repo file (docs-integrity scans literals).
const J = (rel) => ["js", rel].join("/");   // #11105 Done-when

function fixture(name) {
  fs.mkdirSync(path.join(ROOT, "scratch"), { recursive: true });
  return fs.mkdtempSync(path.join(ROOT, `scratch/bundle-${name}-`));
}
const tag = (rel) => `<script defer crossorigin="anonymous" src="${rel}?v=dev"></script>`;
function writeSite(dir, files, { inline = "" } = {}) {
  for (const [rel, code] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
    fs.writeFileSync(path.join(dir, rel), code);
  }
  const block = Object.keys(files).map(tag).join("\n");
  fs.writeFileSync(path.join(dir, "index.html"),
    `<!doctype html><html><head>${inline}<!-- @gen-shell:scripts -->\n${block}\n<!-- /@gen-shell:scripts --></head></html>`);
}
const bundleTags = (dir) => eagerScriptsOf(fs.readFileSync(path.join(dir, "index.html"), "utf8"));

test("the real eager shell bundles into at most 8 script requests, each a strict script", async () => {
  const html = read("index.html");
  const { files } = eagerBlock(html);
  assert.ok(files.length > 100, `the committed shell tags ${files.length} eager files; expected the full roster`);
  const dir = fixture("real");
  try {
    fs.writeFileSync(path.join(dir, "index.html"), html);
    for (const rel of files) {
      fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
      fs.copyFileSync(path.join(ROOT, rel), path.join(dir, rel));
    }
    const r = await bundleStaged(dir);
    assert.equal(r.files, files.length);
    const tags = bundleTags(dir);
    assert.ok(tags.length <= MAX_EAGER_REQUESTS, `staged shell makes ${tags.length} eager script requests (cap ${MAX_EAGER_REQUESTS})`);
    assert.deepEqual(tags, r.bundles.map((b) => b.rel));
    for (const b of r.bundles) {
      assert.ok(b.rel.startsWith(`${BUNDLE_DIR}/`), b.rel);
      // two levels deep like every eager file, so document.currentScript-relative "../../" URLs still resolve
      assert.equal(b.rel.split("/").length, 3, b.rel);
      const code = fs.readFileSync(path.join(dir, b.rel), "utf8");
      assert.ok(code.startsWith('"use strict";'), `${b.rel} is a strict script`);
      parse(code);
    }
    assert.equal(r.bundles.reduce((a, b) => a + b.files, 0), files.length, "every eager file lands in exactly one bundle");
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test("a throwing file inside a bundle does not stop later files or later bundles", async () => {
  const dir = fixture("iso");
  try {
    writeSite(dir, {
      [J("a/one.js")]: `"use strict";\nconst One = (() => ({ n: 1 }))();\nvar log = ["one"];\n`,
      [J("a/two.js")]: `"use strict";\nconst Two = (() => { throw new Error("boom in two"); })();\nlog.push("two-after");\n`,
      [J("a/three.js")]: `"use strict";\nconst Three = (() => ({ n: One.n + 2, later: typeof Four }))();\nlog.push("three");\n`,
      [J("b/four.js")]: `"use strict";\nconst Four = (() => ({ n: Three.n + 1 }))();\nlog.push("four");\n`,
    });
    const r = await bundleStaged(dir, { count: 2 });
    assert.equal(r.bundles.length, 2);
    const reported = [];
    const ctx = vm.createContext({ reportError: (e) => reported.push(e), setTimeout });
    ctx.self = ctx;
    for (const rel of bundleTags(dir)) new vm.Script(fs.readFileSync(path.join(dir, rel), "utf8"), { filename: path.join(dir, rel) }).runInContext(ctx);
    const out = JSON.parse(vm.runInContext("JSON.stringify({ log, one: One.n, two: String(typeof Two === \"undefined\" ? undefined : Two), three: Three, four: Four.n })", ctx));
    assert.deepEqual(out.log, ["one", "three", "four"], "two.js stopped at its throw; three.js and four.js ran");
    assert.equal(out.one, 1);
    assert.equal(out.two, "undefined", "the throwing file's const stays unassigned");
    assert.equal(out.three.n, 3, "a later file reads an earlier file's top-level const");
    assert.equal(out.three.later, "undefined", "typeof of a global not yet run reads undefined, not a throw");
    assert.equal(out.four, 4, "a later bundle reads an earlier bundle's top-level const");
    assert.equal(reported.length, 1);
    assert.match(String(reported[0].message), /boom in two/);
    assert.equal(reported[0].apexFile, J("a/two.js"));
    assert.equal(vm.runInContext("Object.prototype.hasOwnProperty.call(this, 'One')", ctx), false,
      "a hoisted const stays a script binding, never a window property");
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test("a bundle frame resolves back to its source file and line through the bundle's index map", async () => {
  const dir = fixture("map");
  try {
    const srcs = {
      [J("m/alpha.js")]: `"use strict";\nconst Alpha = (() => {\n  function go() { return 1; }\n  return { go };\n})();\n`,
      [J("m/beta.js")]: `"use strict";\n// a comment line\nconst Beta = (() => {\n  const k = 2;\n  function markerFn() { return Alpha.go() + k; }\n  return { markerFn };\n})();\n`,
    };
    const site = {};
    for (const [rel, src] of Object.entries(srcs)) {
      const m = await minifySource(src, rel);
      site[rel] = m.code;
      fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
      fs.writeFileSync(path.join(dir, rel + ".map"), m.map);
    }
    writeSite(dir, site);
    const [rel] = (await bundleStaged(dir, { count: 1 })).bundles.map((b) => b.rel);
    const code = fs.readFileSync(path.join(dir, rel), "utf8");
    const map = JSON.parse(fs.readFileSync(path.join(dir, rel + ".map"), "utf8"));
    assert.equal(map.sections.length, 2);
    const lines = code.split("\n");
    const line = lines.findIndex((l) => l.includes("markerFn"));
    assert.ok(line > 0, "the bundle keeps the kept name markerFn");
    const column = lines[line].indexOf("markerFn");
    const pos = resolveBundlePosition(map, line, column);
    assert.ok(pos, "the frame maps");
    assert.equal(pos.source, J("m/beta.js"));
    assert.equal(pos.line, 4, "0-based line 4 is `function markerFn` in beta.js");
    const alphaLine = lines.findIndex((l) => l.includes("go"));
    assert.equal(resolveBundlePosition(map, alphaLine, lines[alphaLine].indexOf("go")).source, J("m/alpha.js"));
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test("hoistFile blanks top-level const/let keywords column-for-column and refuses unhoistable shapes", () => {
  const src = `"use strict";\nconst A = 1, B = 2;\nlet C = 3;\nvar D = 4;\n`;
  const h = hoistFile(src, "x.js", parse);
  assert.equal(h.code.length, src.length);
  assert.deepEqual(h.code.split("\n").map((l) => l.length), src.split("\n").map((l) => l.length));
  assert.deepEqual(h.names, ["A", "B", "C"]);
  assert.deepEqual(h.vars, ["D"]);
  assert.match(h.code, /^ {5} A = 1, B = 2;$/m);
  assert.throws(() => hoistFile("function f() {}", "f.js", parse), /FunctionDeclaration/);
  assert.throws(() => hoistFile("class K {}", "k.js", parse), /ClassDeclaration/);
  assert.throws(() => hoistFile("const { a } = o;", "d.js", parse), /destructuring/);
  assert.throws(() => hoistFile("let z;", "z.js", parse), /no initialiser/);
});

test("name collisions a bundle would turn into a SyntaxError are refused at build", () => {
  assert.throws(() => assertUniqueNames([{ rel: "a.js", names: ["X"], vars: [] }, { rel: "b.js", names: ["X"], vars: [] }], []), /declares X/);
  assert.throws(() => assertUniqueNames([{ rel: "a.js", names: [], vars: ["X"] }, { rel: "b.js", names: ["X"], vars: [] }], []), /declares X/);
  assert.throws(() => assertUniqueNames([{ rel: "a.js", names: ["Boot"], vars: [] }],
    inlineNames(`<script>var Boot = 1;</script>`, parse)), /inline index.html script/);
  assert.doesNotThrow(() => assertUniqueNames([{ rel: "a.js", names: [], vars: ["X"] }, { rel: "b.js", names: [], vars: ["X"] }], []));
});

test("a non-standard tag in the eager block is refused, and groups split contiguously", () => {
  assert.throws(() => eagerBlock(`<!-- @gen-shell:scripts -->\n${tag(J("a.js"))}\n<script src=J("b.js")></script>\n<!-- /@gen-shell:scripts -->`),
    /not the standard eager shape/);
  assert.deepEqual(splitGroups([1, 1, 1, 1], 2), [2, 4]);
  assert.deepEqual(splitGroups([10, 1, 1, 1], 4).at(-1), 4);
  assert.ok(splitGroups(Array(296).fill(1), 4).length <= 4);
});
