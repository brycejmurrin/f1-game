// #10920: every hand-authored LEARN page carries a strict Content-Security-Policy <meta>. The lessons share the
// game's origin (localStorage, IndexedDB, CacheStorage, the service worker), so a page without one is the weak
// door into the game's storage. The policy has no 'unsafe-eval' and no 'unsafe-inline', so the pages and the
// scripts they load must hold to it: no inline script, handler attribute or style attribute, no eval.
// Each check collects its offenders and compares the list with [], so a red names every page at once.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import test from "node:test";

const require = createRequire(import.meta.url);
const { SW_LEARN } = require("../../tools/manifest.cjs");
const root = new URL("../../", import.meta.url);
const read = (path) => readFileSync(new URL(path, root), "utf8");

const pages = SW_LEARN.filter((path) => path.endsWith("/index.html"));
const META = /<meta\s+http-equiv="Content-Security-Policy"\s+content="([^"]*)"\s*\/?>/gi;

function policyOf(html) {
  const metas = [...html.matchAll(META)];
  if (metas.length !== 1) return null;
  return {
    index: metas[0].index,
    directives: new Map(metas[0][1].split(";").map((part) => part.trim()).filter(Boolean)
      .map((part) => { const [name, ...values] = part.split(/\s+/); return [name.toLowerCase(), values]; })),
  };
}

/** Each [label, regex] whose regex finds a hit in text, as "<where>: <label>". */
function hits(where, text, rules) {
  return rules.filter(([, re]) => re.test(text)).map(([label]) => `${where}: ${label}`);
}

test("the manifest lists the 15 learn pages", () => {
  assert.equal(pages.length, 15, pages.join(", "));
});

test("every learn page has exactly one CSP meta, before any script or stylesheet", () => {
  const bad = [];
  for (const page of pages) {
    const html = read(page);
    const policy = policyOf(html);
    if (!policy) { bad.push(`${page}: needs exactly one Content-Security-Policy <meta>`); continue; }
    const firstLoad = html.search(/<script\b|<link\b[^>]*rel="stylesheet"/i);
    if (firstLoad >= 0 && policy.index > firstLoad) bad.push(`${page}: the CSP meta comes after the first load`);
  }
  assert.deepEqual(bad, []);
});

test("every learn page's CSP is strict: no unsafe-eval or unsafe-inline, self-only scripts, no plugins", () => {
  const bad = [];
  const want = {"default-src": "'self'", "script-src": "'self'", "object-src": "'none'", "base-uri": "'self'"};
  for (const page of pages) {
    const policy = policyOf(read(page));
    if (!policy) { bad.push(`${page}: no CSP`); continue; }
    for (const [name, values] of policy.directives) {
      for (const banned of ["'unsafe-eval'", "'unsafe-inline'", "'unsafe-hashes'", "*"]) {
        if (values.indexOf(banned) >= 0) bad.push(`${page}: ${name} allows ${banned}`);
      }
    }
    for (const [name, value] of Object.entries(want)) {
      const got = (policy.directives.get(name) ?? []).join(" ");
      if (got !== value) bad.push(`${page}: ${name} is "${got}", want "${value}"`);
    }
    if (!policy.directives.has("form-action")) bad.push(`${page}: no form-action`);
  }
  assert.deepEqual(bad, []);
});

test("no learn page has markup the policy would block", () => {
  const bad = [];
  for (const page of pages) {
    const html = read(page);
    for (const tag of html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)) {
      if (!/\bsrc="/.test(tag[1]) || tag[2].trim()) bad.push(`${page}: inline <script> (needs a hash in the CSP)`);
    }
    bad.push(...hits(page, html, [
      ["inline <style> (style-src 'self')", /<style\b/i],
      ["style= attribute (style-src 'self')", /<[a-z][^>]*\sstyle\s*=/i],
      ["on*= handler attribute (script-src 'self')", /<[a-z][^>]*\son[a-z]+\s*=/i],
    ]));
    for (const ref of html.matchAll(/<(?:script|link)\b[^>]*\b(?:src|href)="([^"]+)"/gi)) {
      if (/^(?:[a-z]+:)?\/\//i.test(ref[1])) bad.push(`${page}: ${ref[1]} is cross-origin`);
    }
  }
  assert.deepEqual(bad, []);
});

test("the scripts learn pages load need neither eval nor inline styles or handlers", () => {
  const scripts = new Set();
  for (const page of pages) {
    for (const ref of read(page).matchAll(/<script\b[^>]*\bsrc="([^"]+)"/gi)) {
      scripts.add(new URL(ref[1], new URL(page, root)).pathname);
    }
  }
  assert.ok(scripts.size > 15, [...scripts].join(", "));
  const bad = [];
  for (const path of scripts) {
    bad.push(...hits(path, readFileSync(path, "utf8"), [
      ["eval / new Function / string timer", /\beval\s*\(|\bnew\s+Function\s*\(|\bsetTimeout\s*\(\s*["'`]/],
      ["inline style markup (use the CSSOM: el.style.prop = …)",
        /setAttribute\(\s*["']style["']|\.cssText\s*=|\sstyle\s*=\s*\\?["']|<style\b/],
      ["on*= handler in markup", /\son[a-z]+\s*=\s*\\?["']/],
    ]));
  }
  assert.deepEqual(bad, []);
});
