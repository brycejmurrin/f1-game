"use strict";
/**
 * Privileged app:// protocol handler for the desktop shell.
 *
 * Why not net.fetch(file:)? Electron issue #38749 — Range requests via
 * net.fetch return 200 without Content-Range, so large audio/video seeks can
 * break. This module serves real files from the staged site root with:
 *   - path-traversal rejection
 *   - MIME map covering game assets (js/mjs/wasm/ktx2/glb/mp3/…)
 *   - Accept-Ranges + 206 partial content (incl. suffix ranges) and 416
 *
 * Research: Electron 44.4.5 probe (2026-09-29), docs/api/protocol.md.
 * Origin must use a fixed host (we use app://apex/) so localStorage stays stable.
 */
const fs = require("node:fs");
const path = require("node:path");
const { Readable } = require("node:stream");

// Lazy-require electron so unit tests can load MIME / Range / path helpers
// under plain Node without the Electron binary.
function electronProtocol() {
  return require("electron").protocol;
}

const SCHEME = "app";
const HOST = "apex";

const MIME = Object.freeze({
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".webmanifest": "application/manifest+json",
  ".wasm": "application/wasm",
  ".mp3": "audio/mpeg",
  ".ogg": "audio/ogg",
  ".wav": "audio/wav",
  ".m4a": "audio/mp4",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".svg": "image/svg+xml",
  ".ico": "image/x-icon",
  ".ktx2": "image/ktx2",
  ".glb": "model/gltf-binary",
  ".woff2": "font/woff2",
  ".map": "application/json",
  ".txt": "text/plain; charset=utf-8",
  ".md": "text/markdown; charset=utf-8",
});
// Extensionless licence files shown, not downloaded (#11565 I2).
const TEXT_NAMES = new Set(["LICENSE", "NOTICE", "COPYING"]);

/*
 * Response headers (#10826). index.html's <meta> CSP keeps governing the page
 * (script hashes, wasm-unsafe-eval, workers) and policies intersect, so the
 * header adds only what a <meta> policy cannot carry (frame-ancestors), plus the
 * lockdown directives copied verbatim from that meta policy. It goes on HTML
 * documents only: a CSP header on a worker script would become that worker's
 * whole policy. nosniff is safe because every served script is .js/.mjs.
 */
const DOC_CSP = "frame-ancestors 'self'; object-src 'none'; base-uri 'self'; form-action 'self'";
/** An SVG is a document with scripts: served on its own, it gets no script, no fetch, no frame. */
const SVG_CSP = "default-src 'none'; sandbox";
const BASE_HEADERS = Object.freeze({
  "x-content-type-options": "nosniff",
  "referrer-policy": "strict-origin-when-cross-origin",
});

/** Security headers merged under the per-response ones. */
function securityHeaders(type, extra) {
  const h = { ...BASE_HEADERS };
  if (type && type.startsWith("text/html")) h["content-security-policy"] = DOC_CSP;
  else if (type && type.startsWith("image/svg+xml")) h["content-security-policy"] = SVG_CSP;
  return { ...h, ...extra };
}

function textResponse(status, body) {
  return new Response(body, { status, headers: securityHeaders(null, { "content-type": "text/plain" }) });
}

/** Register before app ready (once). */
function registerScheme() {
  electronProtocol().registerSchemesAsPrivileged([
    {
      scheme: SCHEME,
      privileges: {
        standard: true,
        secure: true,
        supportFetchAPI: true,
        stream: true,
        // allowServiceWorkers: SW can register under app:// but cache.addAll
        // fails ("Request scheme 'app' is unsupported"). The game skips SW
        // when __APEX_NATIVE__.desktop — leave the privilege off to match.
        allowServiceWorkers: false,
        codeCache: true,
      },
    },
  ]);
}

/**
 * Resolve a request pathname to an absolute file under root, or null if unsafe/missing.
 * @param {string} root
 * @param {string} pathname
 * @returns {string|null}
 */
function resolveSafePath(root, pathname) {
  let rootReal;
  try {
    rootReal = fs.realpathSync(root);
  } catch {
    return null;
  }
  let rel;
  try {
    rel = decodeURIComponent(pathname || "/");
  } catch {
    return null; // malformed %-escape: refuse, never surface the URIError
  }
  if (rel === "/" || rel === "") rel = "/index.html";
  const cleaned = rel.replace(/^\/+/, "");
  const target = path.resolve(rootReal, cleaned);
  const rootPrefix = rootReal.endsWith(path.sep) ? rootReal : rootReal + path.sep;
  if (target !== rootReal && !target.startsWith(rootPrefix)) return null;
  try {
    if (!fs.existsSync(target)) return target;
    const real = fs.realpathSync(target);
    if (real !== rootReal && !real.startsWith(rootPrefix)) return null;
    return real;
  } catch {
    return null;
  }
}

/**
 * Parse a Range header into inclusive byte bounds, or null if absent/invalid-shape.
 * @param {string|null} rangeHeader
 * @param {number} size
 * @returns {{ start: number, end: number } | { unsatisfiable: true } | null}
 */
function parseByteRange(rangeHeader, size) {
  if (!rangeHeader) return null;
  const m = /^bytes=(\d*)-(\d*)$/.exec(rangeHeader.trim());
  if (!m || (!m[1] && !m[2])) return null;
  let start;
  let end;
  if (m[1] === "") {
    // suffix: bytes=-N
    start = Math.max(0, size - Number(m[2]));
    end = size - 1;
  } else {
    start = Number(m[1]);
    end = m[2] ? Math.min(Number(m[2]), size - 1) : size - 1;
  }
  if (start > end || start >= size || size === 0) return { unsatisfiable: true };
  return { start, end };
}

function mimeFor(filePath) {
  const ext = path.extname(filePath).toLowerCase();
  if (MIME[ext]) return MIME[ext];
  if (!ext && TEXT_NAMES.has(path.basename(filePath).toUpperCase())) return MIME[".txt"];
  return "application/octet-stream";
}

/**
 * Install protocol.handle for app://apex/ serving files from root.
 * @param {string} root absolute staged-site directory
 */
function handleScheme(root) {
  electronProtocol().handle(SCHEME, async (req) => {
    try {
      // Read-only static site: GET and HEAD only; HEAD gets headers, never a body.
      const method = String(req.method || "GET").toUpperCase();
      if (method !== "GET" && method !== "HEAD") {
        return new Response("Method not allowed", {
          status: 405,
          headers: securityHeaders(null, { "content-type": "text/plain", allow: "GET, HEAD" }),
        });
      }
      const head = method === "HEAD";
      const url = new URL(req.url);
      if (url.hostname !== HOST) {
        return textResponse(400, "Bad host");
      }
      const target = resolveSafePath(root, url.pathname);
      if (!target) {
        return textResponse(403, "Forbidden");
      }
      let st;
      try {
        st = await fs.promises.stat(target);
        if (!st.isFile()) throw new Error("not a file");
      } catch {
        return textResponse(404, "Not found");
      }
      const type = mimeFor(target);
      const range = parseByteRange(req.headers.get("range"), st.size);
      if (range && range.unsatisfiable) {
        return new Response(null, {
          status: 416,
          headers: securityHeaders(null, { "content-range": `bytes */${st.size}`, "accept-ranges": "bytes" }),
        });
      }
      if (range && !range.unsatisfiable) {
        const { start, end } = range;
        return new Response(head ? null : Readable.toWeb(fs.createReadStream(target, { start, end })), {
          status: 206,
          headers: securityHeaders(type, {
            "content-type": type,
            "content-length": String(end - start + 1),
            "content-range": `bytes ${start}-${end}/${st.size}`,
            "accept-ranges": "bytes",
          }),
        });
      }
      return new Response(head ? null : Readable.toWeb(fs.createReadStream(target)), {
        status: 200,
        headers: securityHeaders(type, {
          "content-type": type,
          "content-length": String(st.size),
          "accept-ranges": "bytes",
        }),
      });
    } catch {
      // Generic body: an error message can carry absolute filesystem paths.
      return textResponse(500, "Internal error");
    }
  });
}

module.exports = {
  SCHEME,
  HOST,
  MIME,
  DOC_CSP,
  registerScheme,
  handleScheme,
  resolveSafePath,
  parseByteRange,
  mimeFor,
};
