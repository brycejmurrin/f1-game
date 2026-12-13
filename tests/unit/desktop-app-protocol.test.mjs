/* desktop-app-protocol.test.mjs — Range/MIME/path helpers for app:// handler.
 *
 * Pure Node: app-protocol.js lazy-requires electron only inside register/handle.
 * Research B1.1 (2026-09-29): net.fetch(file:) returns 200 without Content-Range
 * (Electron #38749); keep manual 206 / suffix / 416 + traversal rejection.
 *
 * Run: node --test tests/unit/desktop-app-protocol.test.mjs
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { createRequire } from "node:module";
import { ROOT } from "../helpers/root.mjs";
import { mkTmpDir } from "../helpers/tmp-dir.mjs";

// Load via a path relative to this file so docs-integrity / cross-file-paths
// resolve to desktop/app-protocol.js (not a missing tests/unit sibling).
const require = createRequire(import.meta.url);
const proto = require("../../desktop/app-protocol.js");

const {
  MIME,
  parseByteRange,
  resolveSafePath,
  mimeFor,
} = proto;

test("MIME map covers game asset extensions (js/mjs/wasm/ktx2/glb/mp3/…)", () => {
  const need = [
    ".js", ".mjs", ".json", ".wasm", ".ktx2", ".glb", ".mp3", ".ogg",
    ".woff2", ".svg", ".webmanifest", ".html", ".css", ".png",
  ];
  for (const ext of need) {
    assert.ok(MIME[ext], `MIME missing ${ext}`);
    assert.equal(mimeFor(`/x/y/file${ext}`), MIME[ext]);
  }
  assert.equal(mimeFor("/no-ext"), "application/octet-stream");
  assert.equal(mimeFor("/x.UNKNOWN"), "application/octet-stream");
  // #11565 I2: licence/arranger docs display in the window instead of downloading.
  assert.equal(mimeFor("/docs/ARRANGER.md"), "text/markdown; charset=utf-8");
  assert.equal(mimeFor("/LICENSE"), "text/plain; charset=utf-8");
  assert.equal(mimeFor("/vendor/three/LICENSE"), "text/plain; charset=utf-8");
});

test("parseByteRange handles closed, open-end, suffix, and unsatisfiable", () => {
  assert.equal(parseByteRange(null, 1000), null);
  assert.equal(parseByteRange("", 1000), null);
  assert.equal(parseByteRange("bytes=", 1000), null);

  assert.deepEqual(parseByteRange("bytes=100-199", 1000), { start: 100, end: 199 });
  assert.deepEqual(parseByteRange("bytes=100-", 1000), { start: 100, end: 999 });
  assert.deepEqual(parseByteRange("bytes=-200", 1000), { start: 800, end: 999 });

  assert.deepEqual(parseByteRange("bytes=999-999", 1000), { start: 999, end: 999 });
  assert.deepEqual(parseByteRange("bytes=1000-1001", 1000), { unsatisfiable: true });
  assert.deepEqual(parseByteRange("bytes=500-100", 1000), { unsatisfiable: true });
  assert.deepEqual(parseByteRange("bytes=0-10", 0), { unsatisfiable: true });
});

test("resolveSafePath maps / to index.html and rejects traversal", () => {
  const root = mkTmpDir("apex-proto-");
  try {
    writeFileSync(join(root, "index.html"), "<!doctype html>");
    mkdirSync(join(root, "js"));
    writeFileSync(join(root, "js", "game.js"), "// ok");

    assert.equal(resolveSafePath(root, "/"), join(root, "index.html"));
    assert.equal(resolveSafePath(root, ""), join(root, "index.html"));
    assert.equal(resolveSafePath(root, "/js/game.js"), join(root, "js", "game.js"));

    assert.equal(resolveSafePath(root, "/../etc/passwd"), null);
    assert.equal(resolveSafePath(root, "/%2e%2e/etc/passwd"), null);
    assert.equal(resolveSafePath(root, "/js/../../etc/passwd"), null);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("app-protocol exports registerScheme / handleScheme for main.js", () => {
  assert.equal(typeof proto.registerScheme, "function");
  assert.equal(typeof proto.handleScheme, "function");
  assert.equal(proto.SCHEME, "app");
  assert.equal(proto.HOST, "apex");
});

test("desktop package.json ships app-protocol.js, pins Electron to one exact version, locks the fuses", () => {
  const pkg = JSON.parse(
    require("node:fs").readFileSync(join(ROOT, "desktop/package.json"), "utf8"),
  );
  const cfg = require("../../desktop/electron-builder.config.cjs");
  // Exact pin, not a copied number: a routine bump must not red this test, a range ("^44") must.
  assert.match(pkg.devDependencies.electron, /^\d+\.\d+\.\d+$/, "electron must be pinned to one exact version");
  assert.ok(cfg.files.includes("app-protocol.js"));
  assert.equal(cfg.electronFuses.enableNodeCliInspectArguments, false);
  assert.equal(cfg.electronFuses.grantFileProtocolExtraPrivileges, false);
  assert.ok(pkg.scripts["pack:test"]);
});

// handleScheme against a fake electron: the 206 / 416 / traversal handling
// that desktop users hit was never executed (T2-14).
async function withHandler(fn) {
  const Module = require("node:module");
  let handler = null;
  const realLoad = Module._load;
  Module._load = function (request, ...rest) {
    if (request === "electron") return { protocol: { handle: (scheme, h) => { assert.equal(scheme, "app"); handler = h; } } };
    return realLoad.call(this, request, ...rest);
  };
  const root = mkTmpDir("apex-scheme-");
  try {
    writeFileSync(join(root, "index.html"), "<!doctype html>");
    writeFileSync(join(root, "data.bin"), "0123456789");
    writeFileSync(join(root, "icon.svg"), "<svg xmlns='http://www.w3.org/2000/svg'><script>alert(1)</script></svg>");
    writeFileSync(join(root, "..", `apex-scheme-secret-${process.pid}.txt`), "secret");
    proto.handleScheme(root);
    assert.equal(typeof handler, "function", "handleScheme must register a handler for the scheme");
    await fn((pathname, headers = {}, host = "apex", method = "GET") =>
      handler(new Request(`app://${host}${pathname}`, { headers, method })));
  } finally {
    Module._load = realLoad;
    rmSync(root, { recursive: true, force: true });
    rmSync(join(root, "..", `apex-scheme-secret-${process.pid}.txt`), { force: true });
  }
}

test("handleScheme: 200 full body, 206 range, suffix range, 416, 404, 403 traversal, 400 bad host", async () => {
  await withHandler(async (get) => {
    let r = await get("/");
    assert.equal(r.status, 200);
    assert.match(r.headers.get("content-type"), /text\/html/);
    assert.equal(r.headers.get("accept-ranges"), "bytes");

    r = await get("/data.bin", { range: "bytes=2-5" });
    assert.equal(r.status, 206);
    assert.equal(await r.text(), "2345");
    assert.equal(r.headers.get("content-range"), "bytes 2-5/10");
    assert.equal(r.headers.get("content-length"), "4");

    r = await get("/data.bin", { range: "bytes=-3" });
    assert.equal(r.status, 206);
    assert.equal(await r.text(), "789");
    assert.equal(r.headers.get("content-range"), "bytes 7-9/10");

    r = await get("/data.bin", { range: "bytes=50-60" });
    assert.equal(r.status, 416);
    assert.equal(r.headers.get("content-range"), "bytes */10");

    assert.equal((await get("/missing.js")).status, 404);
    assert.equal((await get("/..%2fapex-scheme-secret-" + process.pid + ".txt")).status, 403, "traversal must be refused");
    assert.equal((await get("/", {}, "evil")).status, 400);
  });
});

// #10826: security headers on every response, CSP on documents only, and a
// malformed %-escape refused with a generic body (was a 500 echoing URIError).
test("handleScheme: nosniff + referrer-policy everywhere, CSP frame-ancestors on HTML only", async () => {
  await withHandler(async (get) => {
    const html = await get("/");
    const csp = html.headers.get("content-security-policy") || "";
    const directives = csp.split(";").map((s) => s.trim());
    assert.deepEqual(
      directives.map((d) => d.split(" ")[0]),
      ["frame-ancestors", "object-src", "base-uri", "form-action"],
      "script/worker policy stays with index.html's meta CSP",
    );
    assert.equal(directives[0], "frame-ancestors 'self'");
    // Each lockdown directive in the header is the one index.html ships, verbatim.
    const meta = /http-equiv="Content-Security-Policy" content="([^"]+)"/.exec(
      require("node:fs").readFileSync(join(ROOT, "index.html"), "utf8"),
    );
    assert.notEqual(meta, null, "index.html meta CSP");
    const metaSet = new Set(meta[1].split(";").map((s) => s.trim()));
    assert.deepEqual(directives.slice(1).filter((d) => !metaSet.has(d)), [], "header directives must match index.html's CSP");
    const bin = await get("/data.bin", { range: "bytes=0-1" });
    for (const r of [html, bin, await get("/data.bin"), await get("/missing.js"), await get("/", {}, "evil")]) {
      assert.equal(r.headers.get("x-content-type-options"), "nosniff");
      assert.equal(r.headers.get("referrer-policy"), "strict-origin-when-cross-origin");
    }
    assert.equal(bin.headers.get("content-security-policy"), null, "no CSP header on non-documents (workers)");
  });
});

test("handleScheme: malformed %-escape is a 403 with a generic body", async () => {
  const root = mkTmpDir("apex-esc-");
  try {
    assert.equal(resolveSafePath(root, "/%E0%A4%A"), null);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
  await withHandler(async (get) => {
    for (const p of ["/%E0%A4%A", "/%zz.js", "/js/%"]) {
      const r = await get(p);
      assert.equal(r.status, 403, p);
      assert.equal(await r.text(), "Forbidden", "generic body, never the URIError message");
      assert.equal(r.headers.get("x-content-type-options"), "nosniff");
    }
  });
});

// G224 (#10994): a read-only scheme. Other methods are a 405 naming GET/HEAD,
// HEAD carries the headers with no body, and a top-level SVG is sandboxed.
test("handleScheme: POST/PUT/DELETE → 405, HEAD → headers and no body, SVG → sandbox CSP", async () => {
  await withHandler(async (get) => {
    for (const method of ["POST", "PUT", "DELETE", "PATCH"]) {
      const r = await get("/index.html", {}, "apex", method);
      assert.equal(r.status, 405, method);
      assert.equal(r.headers.get("allow"), "GET, HEAD");
      assert.equal(r.headers.get("x-content-type-options"), "nosniff");
      assert.equal(await r.text(), "Method not allowed", `${method} never streams the file`);
    }
    const head = await get("/data.bin", {}, "apex", "HEAD");
    assert.equal(head.status, 200);
    assert.equal(head.headers.get("content-length"), "10");
    assert.equal(head.body, null, "HEAD opens no stream");
    const headRange = await get("/data.bin", { range: "bytes=2-5" }, "apex", "HEAD");
    assert.equal(headRange.status, 206);
    assert.equal(headRange.headers.get("content-range"), "bytes 2-5/10");
    assert.equal(headRange.body, null);

    const svg = await get("/icon.svg");
    assert.equal(svg.status, 200);
    assert.equal(svg.headers.get("content-type"), "image/svg+xml");
    assert.equal(svg.headers.get("content-security-policy"), "default-src 'none'; sandbox");
  });
});
