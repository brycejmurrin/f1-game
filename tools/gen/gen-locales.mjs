#!/usr/bin/env node
// @doc Regenerate locales/en.json and manifest hashes from I18n.t / data-i18n call sites.
/**
 * gen-locales — build locales/en.json and refresh locales/manifest.json hashes.
 *
 *   node tools/gen/gen-locales.mjs
 *   node tools/gen/gen-locales.mjs --check
 */
import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import vm from "node:vm";
import { fileURLToPath } from "node:url";
import { argGate, ensureFile } from "./gen-lib.mjs";
import { loadParts } from "../car/parts-sweep.mjs";
import { isMain } from "../lib/is-main.mjs";
import { walkSource } from "../lib/walk-source.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const EN_REL = "locales/en.json";
const MANIFEST_REL = "locales/manifest.json";
const INDEX = path.join(ROOT, "index.html");

function sha8(text) {
  return createHash("sha256").update(text).digest("hex").slice(0, 8);
}

const walkJs = (dir) => walkSource(dir, { match: (name) => name.endsWith(".js") });

const SIMPLE_ESCAPES = { n: "\n", t: "\t", r: "\r", b: "\b", f: "\f", v: "\v", 0: "\0" };

/** Decode the JS escape whose body starts at `k` (just past the backslash): { value, end } or null (#10917). */
function decodeEscape(text, k) {
  if (k >= text.length) return null;
  const c = text[k];
  if (c === "u") {
    if (text[k + 1] === "{") {
      const close = text.indexOf("}", k + 2);
      const hex = close < 0 ? "" : text.slice(k + 2, close);
      if (!/^[0-9a-fA-F]{1,6}$/.test(hex)) return null;
      return { value: String.fromCodePoint(parseInt(hex, 16)), end: close + 1 };
    }
    const hex = text.slice(k + 1, k + 5);
    if (!/^[0-9a-fA-F]{4}$/.test(hex)) return null;
    return { value: String.fromCharCode(parseInt(hex, 16)), end: k + 5 };
  }
  if (c === "x") {
    const hex = text.slice(k + 1, k + 3);
    if (!/^[0-9a-fA-F]{2}$/.test(hex)) return null;
    return { value: String.fromCharCode(parseInt(hex, 16)), end: k + 3 };
  }
  if (c === "\r") return { value: "", end: text[k + 1] === "\n" ? k + 2 : k + 1 };   // line continuation
  if (c === "\n" || c === "\u2028" || c === "\u2029") return { value: "", end: k + 1 };
  if (Object.prototype.hasOwnProperty.call(SIMPLE_ESCAPES, c) && !(c === "0" && /[0-9]/.test(text[k + 1] || ""))) {
    return { value: SIMPLE_ESCAPES[c], end: k + 1 };
  }
  return { value: c, end: k + 1 };   // \' \" \\ and identity escapes
}

/** Read a JS string literal starting at `i` (must point at ' or "). Returns { value, end } or null. */
export function readStringLiteral(text, i) {
  const q = text[i];
  if (q !== '"' && q !== "'") return null;
  let j = i + 1;
  let out = "";
  while (j < text.length) {
    const ch = text[j];
    if (ch === "\\") {
      const esc = decodeEscape(text, j + 1);
      if (!esc) return null;
      out += esc.value;
      j = esc.end;
      continue;
    }
    if (ch === q) return { value: out, end: j + 1 };
    out += ch;
    j++;
  }
  return null;
}

/**
 * Extract I18n.t / local tr("key", vars, "english") pairs.
 * Vars may contain commas and nested calls; the English default is the last
 * string-literal argument before the matching close paren (gettext style).
 * Skips dynamic keys (`"prefix." + x`) — those need a static default elsewhere.
 */
export function extractMessageCalls(text) {
  return new Map(extractMessageCallList(text));
}

/** Every (key, English default) call site in `text`, in source order, repeats kept. */
export function extractMessageCallList(text) {
  const out = [];
  const startRe = /\b(?:I18n\.t|tr|hT)\s*\(\s*/g;
  let m;
  while ((m = startRe.exec(text))) {
    let i = m.index + m[0].length;
    const keyLit = readStringLiteral(text, i);
    if (!keyLit) continue;
    if (/[+]/.test(text.slice(keyLit.end, Math.min(text.length, keyLit.end + 8)))) continue;
    i = keyLit.end;
    // depth counts ( [ { together: only a string at depth 1 is a call argument; one inside a
    // vars object or a nested call is not the English default (#10917).
    let depth = 1;
    let lastStr = null;
    while (i < text.length && depth > 0) {
      const ch = text[i];
      if (ch === '"' || ch === "'") {
        const lit = readStringLiteral(text, i);
        if (!lit) break;
        if (depth === 1) lastStr = lit.value;
        i = lit.end;
        continue;
      }
      if (ch === "(" || ch === "[" || ch === "{") depth++;
      else if (ch === ")" || ch === "]" || ch === "}") {
        depth--;
        if (depth === 0) break;
      }
      i++;
    }
    if (depth !== 0 || lastStr == null) continue;
    out.push([keyLit.value, lastStr]);
  }
  return out;
}

/** key -> { value, file } over every js/ call site, walked in sorted path order.
 *  Two call sites giving one key different English defaults throw, naming both
 *  files: before #11446 the last one walked won, so a new conflict flipped
 *  `--check` silently. */
export function jsCallSiteDefaults(root = ROOT) {
  const out = new Map();
  const jsRoot = path.join(root, "js");
  if (!fs.existsSync(jsRoot)) return out;
  const conflicts = [];
  for (const file of [...walkJs(jsRoot)].sort()) {
    const rel = path.relative(root, file).split(path.sep).join("/");
    for (const [k, v] of extractMessageCallList(fs.readFileSync(file, "utf8"))) {
      const prev = out.get(k);
      if (!prev) out.set(k, { value: v, file: rel });
      else if (prev.value !== v) conflicts.push({ key: k, first: prev, second: { value: v, file: rel } });
    }
  }
  if (conflicts.length) {
    const lines = conflicts.map((c) => `${c.key}: ${JSON.stringify(c.first.value)} (${c.first.file}) vs ${JSON.stringify(c.second.value)} (${c.second.file})`);
    const err = new Error(`gen-locales: ${conflicts.length} key(s) with conflicting English defaults — give each key one default:\n  ${lines.join("\n  ")}`);
    err.conflicts = conflicts;
    throw err;
  }
  return out;
}

function scanCallSites(root = ROOT) {
  const keys = new Map();
  for (const [k, { value }] of jsCallSiteDefaults(root)) keys.set(k, value);
  for (const cat of loadParts().Parts.CATALOG) {
    keys.set(`parts.${cat.id}.label`, cat.label);
    for (const o of cat.options) keys.set(`parts.${cat.id}.${o.id}.label`, o.label);
  }
  const indexPath = path.join(root, "index.html");
  if (fs.existsSync(indexPath)) {
    const html = fs.readFileSync(indexPath, "utf8");
    const re = /data-i18n=["']([^"']+)["'][^>]*>([^<]*)</g;
    let m;
    while ((m = re.exec(html))) {
      const k = m[1];
      const text = m[2].replace(/\s+/g, " ").trim();
      if (text) keys.set(k, text);
    }
  }
  return keys;
}

/** Keys present in en.json but not produced by generate() — hand-edited leftovers. */
export function deadLocaleKeys(root = ROOT) {
  const abs = path.join(root, EN_REL);
  if (!fs.existsSync(abs)) return [];
  const have = JSON.parse(fs.readFileSync(abs, "utf8"));
  const want = JSON.parse(generate(root)[EN_REL]);
  return Object.keys(have).filter((k) => !k.startsWith("_") && !Object.prototype.hasOwnProperty.call(want, k)).sort();
}

/** `radio.*` pools: js/race/radio-lines.js owns the English variants (the runtime default, no fetch
 *  for English); en.json mirrors them so translators copy one file and the lint sees every pool. */
function radioPools() {
  const file = path.join(ROOT, "js/race/radio-lines.js");
  if (!fs.existsSync(file)) return {};
  const ctx = vm.createContext({});
  const RL = vm.runInContext(fs.readFileSync(file, "utf8") + "\n;RadioLines", ctx, { filename: file });
  const out = {};
  for (const [k, v] of Object.entries(RL.POOLS)) out["radio." + k] = [...v];
  for (const [k, v] of Object.entries(RL.WHY)) out["radio.why." + k] = v;
  return out;
}

/** A translated locale's manifest row with hash and key count recomputed from its file, so the
 *  runtime's `?v=<hash>` busts the cache when the translation changes (#10917). */
export function localeRow(root, id, prev) {
  const abs = path.join(root, "locales", id + ".json");
  if (!fs.existsSync(abs)) return prev;
  const text = fs.readFileSync(abs, "utf8");
  let keys = prev && prev.keys;
  try { keys = Object.keys(JSON.parse(text)).filter((k) => !k.startsWith("_")).length; } catch (_) { /* lint reports it */ }
  return { ...prev, hash: sha8(text), keys };
}

export function generate(root = ROOT) {
  const keys = scanCallSites(root);
  for (const [k, v] of Object.entries(radioPools())) keys.set(k, v);
  const sorted = [...keys.keys()].sort();
  const en = {};
  for (const k of sorted) en[k] = keys.get(k);
  const enText = JSON.stringify(en, null, 2) + "\n";
  const hash = sha8(enText);
  const manifest = { en: { name: "English", dir: "ltr", status: "reviewed", hash, keys: sorted.length } };
  const manifestPath = path.join(root, MANIFEST_REL);
  if (fs.existsSync(manifestPath)) {
    try {
      const prev = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
      for (const id of Object.keys(prev)) {
        if (id === "en") continue;
        manifest[id] = localeRow(root, id, prev[id]);
      }
    } catch (_) { /* fresh */ }
  }
  const manifestText = JSON.stringify(manifest, null, 2) + "\n";
  return { [EN_REL]: enText, [MANIFEST_REL]: manifestText };
}

export function stale(root = ROOT) {
  const want = generate(root);
  const out = [];
  for (const [rel, content] of Object.entries(want)) {
    const abs = path.join(root, rel);
    const cur = fs.existsSync(abs) ? fs.readFileSync(abs, "utf8") : "";
    if (cur !== content) out.push(rel);
  }
  return out;
}

export function main(argv = process.argv.slice(2)) {
  const gated = argGate(argv, { tool: "tools/gen/gen-locales.mjs" });
  if (gated !== null) return gated;
  const check = argv.includes("--check");
  const drift = stale();
  if (check) {
    if (!drift.length) {
      process.stdout.write("gen-locales: up to date\n");
      return 0;
    }
    process.stderr.write(`gen-locales: STALE — ${drift.join(", ")}\n`);
    return 1;
  }
  for (const [rel, state] of Object.entries(write())) {
    process.stdout.write(`${rel}: ${state === "fresh" ? "unchanged" : "written"}\n`);
  }
  return 0;
}

/**
 * Write the generated locale files, touching only those whose bytes differ, so a
 * second `npm run gen` leaves their mtimes alone (#7886 m1).
 * @returns {Record<string, "fresh" | "missing" | "stale">} each file's state before the call
 */
export function write(root = ROOT) {
  const out = {};
  for (const [rel, content] of Object.entries(generate(root))) {
    out[rel] = ensureFile(path.join(root, rel), content);
  }
  return out;
}

if (isMain(import.meta.url)) {
  process.exitCode = main();
}
