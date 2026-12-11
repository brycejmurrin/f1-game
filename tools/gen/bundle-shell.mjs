// @doc Deploy-only bundling of the EAGER shell scripts into a few content-hashed files (#11105; D-075).
// @skill check-changes
/**
 * bundle-shell.mjs — concatenate the staged, minified eager scripts into BUNDLE_COUNT
 * bundles and point the staged index.html at them. The repo stays no-build: the
 * committed shell, `node tools/serve.mjs`, unit tests and browser specs load the
 * 296 files one by one; only the stage (tools/desktop/stage.mjs → pages.yml,
 * ci.yml staged-boot, desktop/mobile packs) ships bundles.
 *
 * WHAT A CLASSIC SCRIPT GIVES THAT A NAIVE CONCATENATION LOSES, and how each is kept:
 *  1. Failure isolation. A file that throws while evaluating stops only itself.
 *     Each file sits in its own `try { … } catch (e) { report }`; the report is
 *     `reportError(e)` (an uncaught-error event on window, so the shell's error
 *     catcher, boot trail and __apexErrors see it exactly as before), with a
 *     `setTimeout` rethrow where reportError is missing.
 *  2. Shared top-level names. A top-level `const X` of one classic script is
 *     visible to every later one (tools/manifest.cjs HARD_EDGES). Inside a try
 *     block it would be block-scoped, so each top-level `const`/`let` is
 *     HOISTED: the bundle opens with `let X, Y, …;` (script scope, like the
 *     const it replaces, never a window property) and the declaration keyword
 *     is blanked to spaces, leaving `X = …` (an assignment). Hoisting to the
 *     bundle's first line also keeps `typeof LaterGlobal` safe: the binding is
 *     initialised to undefined before any file runs, so no TDZ throw where a
 *     separate script used to read "undefined".
 *  3. Strictness. The bundle is strict as a whole. Every eager file is already
 *     strict code except a few top-level statements and two arrow callbacks
 *     (surveyed 2026-12-11); the whole-bundle parse below refuses anything
 *     strict mode rejects, and tests/unit/bundle-shell.test.mjs pins the shapes.
 *  4. document.currentScript-relative URLs. Bundles live in js/bundle/, two
 *     levels deep like every eager file, so `new URL("../../vendor/…", src)`
 *     (js/physics/debris-world.js) resolves to the same place.
 *  5. Source names. One index source map per bundle (`sections`, one per file,
 *     each the file's own terser map at its line offset); the keyword blanking
 *     keeps every column, so a bundle frame resolves to the repo file and line
 *     (`resolveBundlePosition`). No sourceMappingURL comment, as minify.mjs.
 *
 * Refused at build (throws, so a deploy cannot ship a broken bundle): a
 * top-level function or class declaration, a destructuring top-level const,
 * a tag in the @gen-shell:scripts block that is not the standard eager shape,
 * and a bundle that does not parse as a strict script.
 */
import fs from "node:fs";
import path from "node:path";

export const BUNDLE_DIR = "js/bundle";
export const BUNDLE_COUNT = 4;
const BLOCK_RE = /<!-- @gen-shell:scripts -->([\s\S]*?)<!-- \/@gen-shell:scripts -->/;
const EAGER_TAG_RE = /<script defer crossorigin="anonymous" src="(js\/[^"?#]+)\?v=dev"><\/script>/g;
const REPORT = "self.__apexBundleError";
// One per bundle (a later bundle reuses the first one's). Attaches the source
// file to the error object, then reports it as an uncaught error.
const HELPER = `${REPORT}||(${REPORT}=function(e,f){try{if(e&&typeof e==="object"&&!e.apexFile)e.apexFile=f}catch(_){}`
  + `if(typeof reportError==="function")reportError(e);else setTimeout(function(){throw e})});`;

let _espree = null;
async function parser() {
  if (!_espree) _espree = await import("espree");
  return (code) => _espree.parse(code, { ecmaVersion: "latest", sourceType: "script" });
}

/**
 * The eager files the shell's @gen-shell:scripts block tags, in order, and the block's span.
 * @param {string} html
 * @returns {{ files: string[], start: number, end: number }}
 */
export function eagerBlock(html) {
  const m = BLOCK_RE.exec(html);
  if (!m) throw new Error("bundle-shell: index.html has no @gen-shell:scripts block");
  const body = m[1];
  const files = [...body.matchAll(EAGER_TAG_RE)].map((t) => t[1]);
  const scripts = (body.match(/<script\b/g) || []).length;
  if (scripts !== files.length) {
    throw new Error(`bundle-shell: ${scripts - files.length} <script> tag(s) in the @gen-shell:scripts block are not `
      + "the standard eager shape (defer crossorigin src=…?v=dev); bundling would change their order or attributes");
  }
  return { files, start: m.index, end: m.index + m[0].length };
}

/**
 * Rewrite one minified file for a bundle: blank each top-level const/let keyword,
 * return the hoisted names. Column-preserving (same length, same lines).
 * @param {string} code
 * @param {string} rel for messages
 * @param {(code: string) => any} parse espree parse
 */
export function hoistFile(code, rel, parse) {
  const ast = parse(code);
  const names = [], vars = [];
  let out = code;
  for (const st of ast.body) {
    if (st.type === "FunctionDeclaration" || st.type === "ClassDeclaration") {
      throw new Error(`bundle-shell: ${rel}: top-level ${st.type} ${st.id && st.id.name} would become block-scoped `
        + "inside the bundle's try; write it as `const X = …`");
    }
    if (st.type !== "VariableDeclaration") continue;
    if (st.kind === "var") { for (const d of st.declarations) if (d.id.type === "Identifier") vars.push(d.id.name); continue; }
    for (const d of st.declarations) {
      if (d.id.type !== "Identifier") throw new Error(`bundle-shell: ${rel}: a destructuring top-level ${st.kind} cannot be hoisted`);
      if (!d.init) throw new Error(`bundle-shell: ${rel}: top-level ${st.kind} ${d.id.name} has no initialiser`);
      names.push(d.id.name);
    }
    if (out.slice(st.start, st.start + st.kind.length) !== st.kind) throw new Error(`bundle-shell: ${rel}: no ${st.kind} keyword at ${st.start}`);
    out = out.slice(0, st.start) + " ".repeat(st.kind.length) + out.slice(st.start + st.kind.length);
  }
  return { code: out, names, vars };
}

/**
 * Top-level names the shell's classic INLINE scripts declare (they run before any deferred bundle).
 * A bundle's hoisted `let X` beside an inline `var X` is a SyntaxError for the WHOLE bundle at runtime
 * (one file's worth before bundling), so such a pair is refused at build.
 */
export function inlineNames(html, parse) {
  const out = [];
  for (const m of html.matchAll(/<script(\s[^>]*)?>([\s\S]*?)<\/script>/gi)) {
    const attrs = m[1] || "";
    if (/\bsrc=/i.test(attrs) || (/\btype=/i.test(attrs) && !/\btype="(text|application)\/javascript"/i.test(attrs))) continue;
    let ast;
    try { ast = parse(m[2]); } catch (_) { continue; }   // the shell minifier owns inline syntax
    for (const st of ast.body) {
      if (st.type === "VariableDeclaration") {
        for (const d of st.declarations) if (d.id.type === "Identifier") out.push({ name: d.id.name, lexical: st.kind !== "var" });
      } else if ((st.type === "FunctionDeclaration" || st.type === "ClassDeclaration") && st.id) {
        out.push({ name: st.id.name, lexical: st.type === "ClassDeclaration" });
      }
    }
  }
  return out;
}

/** Throw where a hoisted `let` meets any other declaration of its name (files in bundles, inline scripts). */
export function assertUniqueNames(parts, inline) {
  const seen = new Map(inline.map((d) => [d.name, { who: "an inline index.html script", lexical: d.lexical }]));
  const add = (name, who, lexical) => {
    const prior = seen.get(name);
    if (prior && (prior.lexical || lexical)) {
      throw new Error(`bundle-shell: ${who} declares ${name}, already declared by ${prior.who}; `
        + "in a bundle that is a SyntaxError for every file in it");
    }
    seen.set(name, { who, lexical: lexical || (prior && prior.lexical) || false });
  };
  for (const p of parts) {
    for (const n of p.names) add(n, p.rel, true);
    for (const n of p.vars) add(n, p.rel, false);
  }
}

/** Split `sizes` into at most `count` contiguous groups of near-equal total. Returns end indices (exclusive). */
export function splitGroups(sizes, count) {
  const total = sizes.reduce((a, b) => a + b, 0);
  const ends = [];
  let acc = 0;
  for (let i = 0; i < sizes.length; i++) {
    acc += sizes[i];
    const k = ends.length + 1;
    if (k < count && acc >= (total * k) / count && i < sizes.length - 1) ends.push(i + 1);
  }
  ends.push(sizes.length);
  return ends;
}

/**
 * Build one bundle text and its index map from ordered [{ rel, code, map }] (code already hoisted).
 * @param {{ rel: string, code: string, map: object | null }[]} parts
 * @param {string[]} names hoisted names, all parts
 * @param {string} file bundle file name, for the map
 */
export function joinBundle(parts, names, file) {
  const chunks = [`"use strict";${names.length ? `let ${names.join(",")};` : ""}`, HELPER];
  let line = chunks.length;   // 0-based line the next chunk starts on
  const sections = [];
  const push = (text) => { chunks.push(text); line += text.split("\n").length; };
  for (const p of parts) {
    push("try{");
    if (p.map) sections.push({ offset: { line, column: 0 }, map: p.map });
    push(p.code.replace(/\n+$/, ""));
    push(`}catch(e){${REPORT}(e,${JSON.stringify(p.rel)})}`);
  }
  return { code: chunks.join("\n") + "\n", map: { version: 3, file, sections } };
}

/**
 * Bundle the eager scripts of a STAGED, minified tree in place: write js/bundle/shell-<n>.js (+ .map) and replace
 * the @gen-shell:scripts block of the staged index.html with their tags (`?v=dev`, stamped later by bump-cache).
 * The per-file sources stay staged (the track worker and lazy rosters still fetch some by path).
 * @param {string} siteRoot
 * @param {{ count?: number }} [opts]
 */
export async function bundleStaged(siteRoot, opts = {}) {
  const count = opts.count || BUNDLE_COUNT;
  const parse = await parser();
  const indexPath = path.join(siteRoot, "index.html");
  const html = fs.readFileSync(indexPath, "utf8");
  const block = eagerBlock(html);
  const parts = block.files.map((rel) => {
    const abs = path.join(siteRoot, rel);
    const src = fs.readFileSync(abs, "utf8");
    const mapPath = abs + ".map";
    const map = fs.existsSync(mapPath) ? JSON.parse(fs.readFileSync(mapPath, "utf8")) : null;
    let h;
    try { h = hoistFile(src, rel, parse); } catch (e) { throw new Error(e.message.startsWith("bundle-shell") ? e.message : `bundle-shell: ${rel}: ${e.message}`); }
    return { rel, code: h.code, names: h.names, vars: h.vars, map, bytes: Buffer.byteLength(src) };
  });
  assertUniqueNames(parts, inlineNames(html, parse));
  const ends = splitGroups(parts.map((p) => p.bytes), count);
  fs.mkdirSync(path.join(siteRoot, BUNDLE_DIR), { recursive: true });
  const bundles = [];
  let from = 0;
  for (const [i, end] of ends.entries()) {
    const group = parts.slice(from, end);
    from = end;
    const name = `shell-${i + 1}.js`;
    const names = group.flatMap((p) => p.names);
    const b = joinBundle(group, names, name);
    try { parse(b.code); } catch (e) {
      throw new Error(`bundle-shell: ${BUNDLE_DIR}/${name} does not parse as a strict script (${e.message}); `
        + `files ${group[0].rel} … ${group[group.length - 1].rel}`);
    }
    const rel = `${BUNDLE_DIR}/${name}`;
    fs.writeFileSync(path.join(siteRoot, rel), b.code);
    fs.writeFileSync(path.join(siteRoot, rel + ".map"), JSON.stringify(b.map));
    bundles.push({ rel, files: group.map((p) => p.rel), bytes: Buffer.byteLength(b.code) });
  }
  const tags = bundles.map((b) => `<script defer crossorigin="anonymous" src="${b.rel}?v=dev"></script>`).join("\n");
  const next = html.slice(0, block.start) + `<!-- @gen-shell:scripts -->\n${tags}\n<!-- /@gen-shell:scripts -->` + html.slice(block.end);
  fs.writeFileSync(indexPath, next);
  return { files: parts.length, bundles: bundles.map((b) => ({ rel: b.rel, files: b.files.length, bytes: b.bytes })) };
}

// --- source-map lookup (tests, de-minifying a field stack) -------------------------------------------------
const B64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
function decodeVlq(seg) {
  const out = [];
  let v = 0, shift = 0;
  for (const ch of seg) {
    const d = B64.indexOf(ch);
    if (d < 0) throw new Error(`bad VLQ digit ${ch}`);
    v += (d & 31) << shift;
    if (d & 32) { shift += 5; continue; }
    out.push(v & 1 ? -(v >>> 1) : v >>> 1);
    v = 0; shift = 0;
  }
  return out;
}

/**
 * Resolve a 0-based (line, column) in a bundle to { source, line, column } (0-based) through its index map.
 * Picks the last segment at or before the column on that line. Returns null where nothing maps.
 * @param {{ sections: { offset: { line: number, column: number }, map: any }[] }} indexMap
 */
export function resolveBundlePosition(indexMap, line, column) {
  let sec = null;
  for (const s of indexMap.sections) if (s.offset.line <= line) sec = s; else break;
  if (!sec) return null;
  const m = sec.map, rel = line - sec.offset.line;
  const rows = String(m.mappings).split(";");
  if (rel >= rows.length) return null;
  let src = 0, sl = 0, sc = 0, best = null;
  for (let r = 0; r <= rel; r++) {
    let col = 0;
    for (const seg of rows[r] ? rows[r].split(",") : []) {
      const f = decodeVlq(seg);
      col += f[0];
      if (f.length >= 4) { src += f[1]; sl += f[2]; sc += f[3]; }
      if (r === rel && f.length >= 4 && col <= column) best = { source: m.sources[src], line: sl, column: sc };
    }
  }
  return best;
}
