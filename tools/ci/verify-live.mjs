#!/usr/bin/env node
// Verify the bytes published by Pages against the stamped runtime tree.
// @doc Post-deploy byte and SHA-256 verification for the shell, secondary pages, service worker, and eager and lazy assets.
// This runs from a fresh checkout after deploy, so it catches CDN/artifact
// publication errors that version.json and the shell meta cannot see.
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createHash } from "node:crypto";
import { strictFlags } from "../lib/cli-args.mjs";
import { STAGE_ROOT_FILES } from "../desktop/stage-files.mjs";

const timeoutMs = 15_000;
const EAGER_CONCURRENCY = 16;
const EAGER_BUDGET_MS = 120_000;
/** GitHub Pages / Fastly occasionally answers 502/503 for one lazy path while
 *  version.json and index.html are already live (pages.yml verify-live, Oct 18
 *  failures on fuji.js / spotter.js / tlx-shadow.js). Retry those, not 404. */
const TRANSIENT_HTTP = new Set([502, 503, 504, 429]);
const TRANSIENT_TRANSPORT = new Set([
  "ECONNRESET", "ETIMEDOUT", "EAI_AGAIN", "ECONNREFUSED", "ENETUNREACH", "EHOSTUNREACH",
  "UND_ERR_CONNECT_TIMEOUT", "UND_ERR_HEADERS_TIMEOUT", "UND_ERR_BODY_TIMEOUT", "UND_ERR_SOCKET",
]);
const digest = (bytes, encoding = "base64") => createHash("sha256").update(bytes).digest(encoding);
const cleanBase = (base) => base.endsWith("/") ? base : `${base}/`;
const urlFor = (base, rel) => new URL(rel.replace(/^\//, ""), cleanBase(base)).href;

function defaultSleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

// Node fetch wraps transport errors in TypeError("fetch failed"). Inspect the
// bounded cause graph, including AggregateError children, without following cycles.
function errorChain(error) {
  const found = [], seen = new Set(), pending = [{ error, depth: 0 }];
  while (pending.length && found.length < 16) {
    const { error: item, depth } = pending.shift();
    if (!item || (typeof item !== "object" && typeof item !== "function") || seen.has(item)) continue;
    seen.add(item);
    found.push(item);
    if (depth >= 4) continue;
    if (item.cause) pending.push({ error: item.cause, depth: depth + 1 });
    if (Array.isArray(item.errors)) {
      for (const child of item.errors.slice(0, 8)) pending.push({ error: child, depth: depth + 1 });
    }
  }
  return found;
}

function transientTransport(error) {
  return errorChain(error).some((item) => TRANSIENT_TRANSPORT.has(item.code)
    || item.name === "AbortError" || item.name === "TimeoutError"
    || /ECONNRESET|ETIMEDOUT|abort/i.test(item.message || ""));
}

function contextualError(url, error) {
  const details = errorChain(error).map((item) => [item.name, item.code, item.message]
    .filter(Boolean).map((value) => String(value).replace(/[\r\n]/g, " ").slice(0, 240)).join(": "));
  return new Error(`${url}: ${details.join(" <- ") || String(error).slice(0, 240)}`, { cause: error });
}

/**
 * GET with bounded retries on transient CDN status codes.
 * @param {string} url
 * @param {{retries?: number, sleep?: (ms:number)=>Promise<void>, fetchImpl?: typeof fetch, signal?: AbortSignal}} [opts]
 */
export async function fetchBytes(url, opts = {}) {
  const retries = opts.retries ?? 4;
  const sleep = opts.sleep ?? defaultSleep;
  const fetchImpl = opts.fetchImpl ?? fetch;
  let lastError;
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      opts.signal?.throwIfAborted();
      const timeout = AbortSignal.timeout(timeoutMs);
      const signal = opts.signal ? AbortSignal.any([opts.signal, timeout]) : timeout;
      const response = await fetchImpl(url, { cache: "no-store", signal });
      const bytes = Buffer.from(await response.arrayBuffer());
      if (!response.ok) {
        const err = new Error(`${url}: HTTP ${response.status}`);
        if (TRANSIENT_HTTP.has(response.status) && attempt < retries) {
          lastError = err;
          await sleep(Math.min(8_000, 400 * 2 ** attempt));
          continue;
        }
        throw err;
      }
      return bytes;
    } catch (error) {
      lastError = error;
      const status = Number(/HTTP (\d+)/.exec(error?.message || "")?.[1] || 0);
      const transient = status ? TRANSIENT_HTTP.has(status) : transientTransport(error);
      if (transient && attempt < retries && !opts.signal?.aborted) {
        await sleep(Math.min(8_000, 400 * 2 ** attempt));
        continue;
      }
      throw contextualError(url, error);
    }
  }
  throw lastError;
}

async function readExpected(root, rel) {
  return fs.readFile(path.join(root, rel));
}

function jsonBlock(html, id) {
  const match = html.match(new RegExp(`<script type="application/json" id="${id}">([\\s\\S]*?)</script>`));
  if (!match) throw new Error(`index.html: missing ${id}`);
  try { return JSON.parse(match[1]); }
  catch { throw new Error(`index.html: invalid JSON in ${id}`); }
}

// The stamp puts one SHA-256 integrity value on eager script and stylesheet tags.
// Skip comments and raw-text bodies so examples and inline scripts cannot add probes.
function addEagerAssets(assets, html, pageUrl, siteBase) {
  const tags = /<!--[\s\S]*?-->|<(script|style)\b([^>]*)>[\s\S]*?<\/\1\s*>|<link\b([^>]*)>/gi;
  for (const [, rawTag, rawAttrs, linkAttrs] of html.matchAll(tags)) {
    const tag = rawTag?.toLowerCase();
    if (tag === "style" || (rawAttrs == null && linkAttrs == null)) continue;
    const attributes = (rawAttrs ?? linkAttrs).matchAll(/\s+([\w:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/g);
    const attrs = Object.fromEntries([...attributes]
      .map(([, name, double, single, bare]) => [name.toLowerCase(), double ?? single ?? bare]));
    const rels = (attrs.rel || "").toLowerCase().split(/\s+/);
    const style = rels.includes("stylesheet") || (rels.includes("preload") && attrs.as?.toLowerCase() === "style");
    if (tag !== "script" && !style) continue;
    const href = tag === "script" ? attrs.src : attrs.href;
    if (!href || !attrs.integrity?.startsWith("sha256-")) continue;
    const url = new URL(href.replace(/&amp;/g, "&"), pageUrl);
    if (url.origin !== siteBase.origin || !url.pathname.startsWith(siteBase.pathname) || !url.searchParams.has("v")) continue;
    url.hash = "";
    const rel = decodeURIComponent(url.pathname.slice(siteBase.pathname.length));
    // A stage asset filename cannot escape the runtime root after URL decoding.
    if (!rel || rel.includes("\\") || rel.split("/").some((part) => !part || part === "." || part === "..")) continue;
    let asset = assets.get(url.href);
    if (!asset) {
      asset = { rel, hashes: new Set() };
      assets.set(url.href, asset);
    }
    asset.hashes.add(attrs.integrity);
  }
}

/** The root files verified by default, DERIVED from the stage allow-list (#5306: a hand-kept list missed
 *  overlay.html and bench.html): every staged root page, plus version.json and sw.js. */
export const DEFAULT_LIVE_FILES = Object.freeze([
  "index.html",
  ...STAGE_ROOT_FILES.filter((f) => f.endsWith(".html") && f !== "index.html"),
  "version.json",
  "sw.js",
]);

/**
 * Verify a stamped runtime tree against a live Pages base URL.
 * @param {{baseUrl:string, root:string, files?:string[]}} options
 */
export async function verifyLive({
  baseUrl,
  root,
  files = DEFAULT_LIVE_FILES,
  fetchOpts = {},
} = {}) {
  const cacheBust = `__verify=${Date.now()}`;
  const get = (rel) => fetchBytes(
    `${urlFor(baseUrl, rel)}${urlFor(baseUrl, rel).includes("?") ? "&" : "?"}${cacheBust}`,
    fetchOpts,
  );
  const errors = [];
  const checked = [];
  const siteBase = new URL(cleanBase(baseUrl));
  const eager = new Map();
  const compare = async (rel) => {
    try {
      const [actual, expected] = await Promise.all([get(rel), readExpected(root, rel)]);
      checked.push(rel);
      if (!actual.equals(expected)) {
        errors.push(`${rel}: live bytes differ (live sha256=${digest(actual, "hex")}, expected sha256=${digest(expected, "hex")})`);
      } else if (rel.endsWith(".html")) {
        addEagerAssets(eager, expected.toString("utf8"), urlFor(baseUrl, rel), siteBase);
      }
      return actual;
    } catch (error) {
      errors.push(`${rel}: ${error.message}`);
      return null;
    }
  };

  const index = await compare("index.html");
  await Promise.all(files.filter((rel) => rel !== "index.html").map(compare));
  if (index) {
    let integrity;
    try { integrity = jsonBlock(index.toString("utf8"), "apex-lazy-integrity"); }
    catch (error) { errors.push(error.message); integrity = {}; }
    const lazy = Object.entries(integrity || {});
    await Promise.all(lazy.map(async ([rel, expectedSri]) => {
      try {
        const actual = await get(rel);
        const expected = await readExpected(root, rel);
        const sri = `sha256-${digest(actual)}`;
        const expectedFileSri = `sha256-${digest(expected)}`;
        checked.push(rel);
        if (sri !== expectedSri) errors.push(`${rel}: live hash ${sri} does not match shell ${expectedSri}`);
        if (sri !== expectedFileSri) errors.push(`${rel}: live bytes differ from checked-out commit`);
      } catch (error) { errors.push(`${rel}: ${error.message}`); }
    }));
  }
  // Keep the caller-visible query byte-for-byte and cap the burst and retry window.
  const budget = AbortSignal.timeout(EAGER_BUDGET_MS);
  const eagerOpts = { ...fetchOpts, signal: fetchOpts.signal ? AbortSignal.any([fetchOpts.signal, budget]) : budget };
  const pending = eager.entries();
  await Promise.all(Array.from({ length: Math.min(EAGER_CONCURRENCY, eager.size) }, async () => {
    for (const [url, { rel, hashes }] of pending) {
      const request = new URL(url);
      const label = rel + request.search;
      try {
        const [actual, expected] = await Promise.all([fetchBytes(url, eagerOpts), readExpected(root, rel)]);
        const sri = `sha256-${digest(actual)}`;
        checked.push(label);
        for (const expectedSri of hashes) {
          if (sri !== expectedSri) errors.push(`${label}: live hash ${sri} does not match shell ${expectedSri}`);
        }
        if (!actual.equals(expected)) errors.push(`${label}: live bytes differ from checked-out commit`);
      } catch (error) { errors.push(`${label}: ${error.message}`); }
    }
  }));
  return { ok: errors.length === 0, checked, errors };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const USAGE = "usage: node tools/ci/verify-live.mjs <base-url> [runtime-root]\n"
    + "  compares published shells, service worker, eager assets, and lazy assets with [runtime-root] (default .);\n"
    + "  exit 0 all match / 1 a mismatch / 2 usage (an unknown flag included).";
  strictFlags(process.argv.slice(2), [], USAGE);
  const [baseUrl, root = "."] = process.argv.slice(2);
  if (!baseUrl) { console.error(USAGE); process.exit(2); }
  const result = await verifyLive({ baseUrl, root: path.resolve(root) });
  console.log(JSON.stringify(result, null, 2));
  if (!result.ok) process.exit(1);
}
