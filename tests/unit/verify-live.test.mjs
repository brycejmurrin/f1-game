import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import http from "node:http";
import { createHash } from "node:crypto";
import { DEFAULT_LIVE_FILES, fetchBytes, verifyLive } from "../../tools/ci/verify-live.mjs";
import { STAGE_ROOT_FILES } from "../../tools/desktop/stage-files.mjs";
import { mkTmpDir } from "../helpers/tmp-dir.mjs";

const sri = (bytes) => `sha256-${createHash("sha256").update(bytes).digest("base64")}`;

async function fixtureServer(files) {
  const server = http.createServer((req, res) => {
    const name = decodeURIComponent(new URL(req.url, "http://localhost").pathname).replace(/^\//, "");
    const body = files.get(name);
    if (!body) { res.writeHead(404); res.end("missing"); return; }
    res.writeHead(200, { "content-type": name.endsWith(".html") ? "text/html" : "application/octet-stream" });
    res.end(body);
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  return { server, base: `http://127.0.0.1:${server.address().port}/` };
}

test("verifyLive checks secondary HTML, service worker, and every lazy integrity byte", async () => {
  const root = mkTmpDir("verify-live-");
  const lazy = Buffer.from("lazy bytes");
  const index = Buffer.from(`<html><head><script type="application/json" id="apex-lazy-integrity">${JSON.stringify({ "js/core/lazy-bundles.js": sri(lazy) })}</script></head></html>`);
  const files = new Map([
    ["index.html", index], ["version.json", Buffer.from('{"build":42}\n')],
    ["sw.js", Buffer.from("service worker")], ["controller.html", Buffer.from("controller")],
    ["js/core/lazy-bundles.js", lazy],
  ]);
  for (const [name, body] of files) await fs.mkdir(path.dirname(path.join(root, name)), { recursive: true }).then(() => fs.writeFile(path.join(root, name), body));
  const { server, base } = await fixtureServer(files);
  try {
    const result = await verifyLive({ baseUrl: base, root, files: ["index.html", "version.json", "sw.js", "controller.html"] });
    assert.equal(result.ok, true, result.errors.join("\n"));
    assert.deepEqual(result.errors, []);
    assert.deepEqual(result.checked.filter((f) => f === "js/core/lazy-bundles.js"), ["js/core/lazy-bundles.js"]);
  } finally { server.close(); }
});

test("#5306: the default list is every staged root page plus version.json and sw.js, and a stale overlay.html is a mismatch", async () => {
  assert.deepEqual(STAGE_ROOT_FILES.filter((f) => f.endsWith(".html") && !DEFAULT_LIVE_FILES.includes(f)), [], "every staged .html is verified");
  assert.deepEqual(["version.json", "sw.js", "overlay.html", "bench.html"].filter((f) => !DEFAULT_LIVE_FILES.includes(f)), []);
  assert.equal(DEFAULT_LIVE_FILES[0], "index.html");
  const root = mkTmpDir("verify-live-");
  const local = new Map(DEFAULT_LIVE_FILES.map((f) => [f, Buffer.from(f === "index.html" ? '<html><head><script type="application/json" id="apex-lazy-integrity">{}</script></head></html>' : `local ${f}`)]));
  for (const [name, body] of local) await fs.writeFile(path.join(root, name), body);
  const live = new Map(local);
  live.set("overlay.html", Buffer.from("stale overlay"));
  const { server, base } = await fixtureServer(live);
  try {
    const result = await verifyLive({ baseUrl: base, root });
    assert.equal(result.ok, false);
    assert.deepEqual(result.errors.filter((e) => !/overlay\.html/.test(e)), [], result.errors.join("\n"));
    assert.equal(result.errors.length, 1);
    assert.deepEqual(["bench.html", "overlay.html"].filter((f) => !result.checked.includes(f)), [], "both new pages were fetched");
  } finally { server.close(); }
});

test("verifyLive reports a stale lazy response with exact hashes", async () => {
  const root = mkTmpDir("verify-live-");
  const expected = Buffer.from("expected");
  const stale = Buffer.from("stale");
  const index = Buffer.from(`<script type="application/json" id="apex-lazy-integrity">${JSON.stringify({ "js/core/lazy-bundles.js": sri(expected) })}</script>`);
  const files = new Map([["index.html", index], ["js/core/lazy-bundles.js", stale]]);
  for (const [name, body] of files) await fs.mkdir(path.dirname(path.join(root, name)), { recursive: true }).then(() => fs.writeFile(path.join(root, name), body));
  const { server, base } = await fixtureServer(files);
  try {
    const result = await verifyLive({ baseUrl: base, root, files: ["index.html"] });
    assert.equal(result.ok, false);
    const msg = result.errors.find((error) => error.includes("does not match shell")) || "";
    assert.deepEqual([sri(stale), sri(expected)].filter((hash) => !msg.includes(hash)), [], `live and shell hash named: ${msg}`);
  } finally { server.close(); }
});

test("verifyLive checks eager scripts and styles at their exact stamped URLs", async (t) => {
  const root = mkTmpDir("verify-live-eager-");
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const js = "eager-fixture.js?v=abcdefgh1234", css = "eager-fixture.css?v=1234abcdefgh&theme=light";
  const jsBytes = Buffer.from("fresh js"), cssBytes = Buffer.from("fresh css"), lazy = Buffer.from("lazy");
  const script = `<script src="${js}" integrity="${sri(jsBytes)}"></script>`;
  const cssAttrs = `href="${css.replace("&", "&amp;")}" integrity="${sri(cssBytes)}"`;
  const index = `${script}<!-- <script src="ignored.js?v=test" integrity="${sri(jsBytes)}"></script> -->
<script src="https://elsewhere.invalid/file.js?v=test" integrity="${sri(jsBytes)}"></script>
<script src="unstamped.js"></script>
<script type="application/json" id="apex-lazy-integrity">{"lazy-fixture.js":"${sri(lazy)}"}</script>`;
  const overlay = `${script}<link rel="stylesheet" ${cssAttrs}><link rel="preload" as="style" ${cssAttrs}>`;
  const staged = { "index.html": index, "overlay.html": overlay, "eager-fixture.js": jsBytes, "eager-fixture.css": cssBytes, "lazy-fixture.js": lazy };
  await Promise.all(Object.entries(staged).map(([rel, bytes]) => fs.writeFile(path.join(root, rel), bytes)));

  for (const stale of [null, js, css]) {
    const asked = [];
    const result = await verifyLive({
      baseUrl: "https://example.invalid/f1-game/", root, files: ["index.html", "overlay.html"],
      fetchOpts: { fetchImpl: async (url) => {
        const parsed = new URL(url);
        const rel = parsed.pathname.slice("/f1-game/".length);
        assert.equal(parsed.origin, "https://example.invalid");
        if (["index.html", "overlay.html", "lazy-fixture.js"].includes(rel)) return new Response(staged[rel]);
        const request = rel + parsed.search;
        asked.push(request);
        return new Response(request === stale ? "stale" : staged[rel]);
      } },
    });
    assert.deepEqual(asked.sort(), [js, css].sort(), "CSS preload and repeated script are each fetched once");
    assert.equal(result.ok, stale === null);
    assert.deepEqual(result.checked.sort(), ["index.html", "overlay.html", "lazy-fixture.js", js, css].sort());
    if (stale) {
      assert.equal(result.errors.length, 2);
      assert.ok(result.errors.every((error) => error.startsWith(stale)));
    }
  }
});

test("verifyLive bounds concurrent eager requests", async (t) => {
  const root = mkTmpDir("verify-live-eager-pool-");
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const bytes = Buffer.from("eager");
  const files = Array.from({ length: 34 }, (_, i) => `eager-${i}.js`);
  const index = files.map((rel) => `<script integrity="${sri(bytes)}" src="${rel}?v=1234abcd5678"></script>`).join("\n")
    + '<script type="application/json" id="apex-lazy-integrity">{}</script>';
  await fs.writeFile(path.join(root, "index.html"), index);
  await Promise.all(files.map((rel) => fs.writeFile(path.join(root, rel), bytes)));
  let active = 0, peak = 0;
  const result = await verifyLive({
    baseUrl: "https://example.invalid/", root, files: ["index.html"],
    fetchOpts: { fetchImpl: async (url) => {
      if (new URL(url).pathname === "/index.html") return new Response(index);
      peak = Math.max(peak, ++active);
      await new Promise((resolve) => setImmediate(resolve));
      active--;
      return new Response(bytes);
    } },
  });
  assert.equal(result.ok, true, result.errors.join("\n"));
  assert.equal(result.checked.length, files.length + 1);
  assert.ok(peak > 1 && peak < files.length, `expected bounded parallel fetches, got ${peak}`);
});

test("fetchBytes does not start a request after the verification budget aborts", async () => {
  let hits = 0;
  await assert.rejects(fetchBytes("https://example.invalid/test", {
    signal: AbortSignal.abort(new Error("verification budget ended")),
    fetchImpl: async () => { hits++; return new Response("unexpected"); },
  }), /verification budget ended/);
  assert.equal(hits, 0);
});

test("verifyLive flags live bytes that match the shell but differ from the checked-out commit", async () => {
  const root = mkTmpDir("verify-live-");
  const checkedOut = Buffer.from("checked-out bytes");
  const live = Buffer.from("live bytes");
  const index = Buffer.from(`<script type="application/json" id="apex-lazy-integrity">${JSON.stringify({ "lazy.js": sri(live) })}</script>`);
  await fs.writeFile(path.join(root, "index.html"), index);
  await fs.writeFile(path.join(root, "lazy.js"), checkedOut);
  const { server, base } = await fixtureServer(new Map([["index.html", index], ["lazy.js", live]]));
  try {
    const result = await verifyLive({ baseUrl: base, root, files: ["index.html"] });
    assert.equal(result.ok, false);
    assert.deepEqual(result.errors, ["lazy.js: live bytes differ from checked-out commit"]);
  } finally { server.close(); }
});

test("verifyLive reports live index.html bytes that differ from the checkout", async () => {
  const root = mkTmpDir("verify-live-");
  await fs.writeFile(path.join(root, "index.html"), "<html>checked out</html>");
  const { server, base } = await fixtureServer(new Map([["index.html", Buffer.from("<html>live</html>")]]));
  try {
    const result = await verifyLive({ baseUrl: base, root, files: ["index.html"] });
    assert.equal(result.ok, false);
    assert.ok(result.errors.some((e) => e.startsWith("index.html: live bytes differ")), result.errors.join("\n"));
    assert.ok(result.errors.includes("index.html: missing apex-lazy-integrity"), "a shell without the lazy block is an error");
  } finally { server.close(); }
});

test("verifyLive retries transient HTTP 503 then accepts the body", async () => {
  const root = mkTmpDir("verify-live-");
  const lazy = Buffer.from("lazy-ok");
  const index = Buffer.from(`<script type="application/json" id="apex-lazy-integrity">${JSON.stringify({ "js/circuits/fuji.js": sri(lazy) })}</script>`);
  await fs.mkdir(path.join(root, "js/circuits"), { recursive: true });
  await fs.writeFile(path.join(root, "index.html"), index);
  await fs.writeFile(path.join(root, "js/circuits/fuji.js"), lazy);

  let hits = 0;
  const server = http.createServer((req, res) => {
    const name = decodeURIComponent(new URL(req.url, "http://localhost").pathname).replace(/^\//, "");
    if (name === "js/circuits/fuji.js") {
      hits += 1;
      if (hits < 3) { res.writeHead(503); res.end("unavailable"); return; }
      res.writeHead(200); res.end(lazy); return;
    }
    if (name === "index.html") { res.writeHead(200, { "content-type": "text/html" }); res.end(index); return; }
    res.writeHead(404); res.end("missing");
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const base = `http://127.0.0.1:${server.address().port}/`;
  try {
    const result = await verifyLive({
      baseUrl: base,
      root,
      files: ["index.html"],
      fetchOpts: { sleep: async () => {} },
    });
    assert.equal(result.ok, true, result.errors.join("\n"));
    assert.ok(hits >= 3, `expected retries, got ${hits} hits`);
  } finally { server.close(); }
});

test("verifyLive fails a persistent HTTP 503 after retries run out", async () => {
  const root = mkTmpDir("verify-live-");
  const lazy = Buffer.from("lazy-503");
  const lazyRel = "fixture-lazy-503.bin";
  const index = Buffer.from(`<script type="application/json" id="apex-lazy-integrity">${JSON.stringify({ [lazyRel]: sri(lazy) })}</script>`);
  await fs.writeFile(path.join(root, "index.html"), index);
  await fs.writeFile(path.join(root, lazyRel), lazy);

  let hits = 0;
  const retries = 3;
  const server = http.createServer((req, res) => {
    const name = decodeURIComponent(new URL(req.url, "http://localhost").pathname).replace(/^\//, "");
    if (name === lazyRel) { hits += 1; res.writeHead(503); res.end("unavailable"); return; }
    if (name === "index.html") { res.writeHead(200); res.end(index); return; }
    res.writeHead(404); res.end("missing");
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const base = `http://127.0.0.1:${server.address().port}/`;
  try {
    const result = await verifyLive({
      baseUrl: base,
      root,
      files: ["index.html"],
      fetchOpts: { sleep: async () => {}, retries },
    });
    assert.equal(result.ok, false);
    assert.ok(result.errors.some((error) => /HTTP 503/.test(error)), result.errors.join("\n"));
    assert.equal(hits, retries + 1, `initial try + ${retries} retries, got ${hits} hits`);
  } finally { server.close(); }
});

test("verifyLive still fails a persistent HTTP 404 without endless retry", async () => {
  const root = mkTmpDir("verify-live-");
  const lazy = Buffer.from("missing-live");
  // Use a fixture-only relative name (not a repo path) so docs-integrity does not
  // treat the integrity key as a source comment pointing at a missing file.
  const lazyRel = "fixture-lazy-missing.bin";
  const index = Buffer.from(`<script type="application/json" id="apex-lazy-integrity">${JSON.stringify({ [lazyRel]: sri(lazy) })}</script>`);
  await fs.writeFile(path.join(root, "index.html"), index);
  await fs.writeFile(path.join(root, lazyRel), lazy);

  let hits = 0;
  const server = http.createServer((req, res) => {
    const name = decodeURIComponent(new URL(req.url, "http://localhost").pathname).replace(/^\//, "");
    if (name === lazyRel) { hits += 1; res.writeHead(404); res.end("no"); return; }
    if (name === "index.html") { res.writeHead(200); res.end(index); return; }
    res.writeHead(404); res.end("missing");
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const base = `http://127.0.0.1:${server.address().port}/`;
  try {
    const result = await verifyLive({
      baseUrl: base,
      root,
      files: ["index.html"],
      fetchOpts: { sleep: async () => {}, retries: 2 },
    });
    assert.equal(result.ok, false);
    assert.ok(result.errors.some((error) => /HTTP 404/.test(error)));
    assert.equal(hits, 1, "404 must not retry like a CDN 503");
  } finally { server.close(); }
});

const transportFailure = (code) => new TypeError("fetch failed", {
  cause: Object.assign(new Error("connection interrupted"), { code }),
});

test("fetchBytes recovers from wrapped transport and aggregate timeouts within its retry budget", async () => {
  const failures = [
    transportFailure("ECONNRESET"),
    new TypeError("fetch failed", { cause: new AggregateError([
      Object.assign(new Error("connection timed out"), { code: "UND_ERR_CONNECT_TIMEOUT" }),
    ], "address attempts failed") }),
    new TypeError("fetch failed", { cause: Object.assign(new Error("deadline expired"), { name: "TimeoutError" }) }),
    Object.assign(new Error("request interrupted"), { name: "AbortError" }),
  ];
  for (const failure of failures) {
    let calls = 0;
    const sleeps = [];
    const actual = await fetchBytes("https://example.invalid/fixture.bin", {
      retries: 1,
      sleep: async (ms) => sleeps.push(ms),
      fetchImpl: async () => {
        if (++calls === 1) throw failure;
        return new Response("recovered");
      },
    });
    assert.equal(actual.toString(), "recovered");
    assert.equal(calls, 2);
    assert.deepEqual(sleeps, [400]);
  }
});

test("fetchBytes exhausts its finite budget and retains URL plus aggregate cause diagnostics", async () => {
  const url = "https://example.invalid/fixture-exhausted.bin";
  const cause = Object.assign(new Error("socket closed"), { code: "UND_ERR_SOCKET" });
  const failure = new TypeError("fetch failed", { cause: new AggregateError([cause], "all addresses failed") });
  let calls = 0;
  const sleeps = [];
  await assert.rejects(fetchBytes(url, {
    retries: 2,
    sleep: async (ms) => sleeps.push(ms),
    fetchImpl: async () => { calls++; throw failure; },
  }), (error) => {
    assert.ok(error.message.includes(url));
    assert.match(error.message, /fetch failed.*AggregateError.*all addresses failed.*UND_ERR_SOCKET.*socket closed/);
    assert.equal(error.cause, failure);
    return true;
  });
  assert.equal(calls, 3);
  assert.deepEqual(sleeps, [400, 800]);
});

test("fetchBytes fails unknown, permanent and cyclic causes without treating generic fetch failures as transient", async () => {
  const cyclic = new TypeError("fetch failed");
  cyclic.cause = cyclic;
  const deep = new TypeError("fetch failed");
  let cursor = deep;
  for (let i = 0; i < 10; i++) cursor = cursor.cause = new Error("nested".repeat(100));
  cursor.cause = transportFailure("ECONNRESET");
  for (const failure of [new TypeError("fetch failed"), transportFailure("CERT_HAS_EXPIRED"), cyclic, deep]) {
    let calls = 0;
    await assert.rejects(fetchBytes("https://example.invalid/fixture-permanent.bin", {
      sleep: async () => assert.fail("permanent errors must not retry"),
      fetchImpl: async () => { calls++; throw failure; },
    }), (error) => {
      assert.match(error.message, /fixture-permanent\.bin/);
      assert.ok(error.message.length < 5000, "diagnostics must bound deep/cyclic error graphs");
      if (failure.cause?.code) assert.ok(error.message.includes(failure.cause.code));
      return true;
    });
    assert.equal(calls, 1);
  }
});

test("verifyLive identifies the failing lazy asset and wrapped network cause while preserving byte checks", async (t) => {
  const root = mkTmpDir("verify-live-transport-");
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const rel = "fixture-network-lazy.bin", expected = Buffer.from("expected bytes");
  const index = Buffer.from(`<script type="application/json" id="apex-lazy-integrity">${JSON.stringify({ [rel]: sri(expected) })}</script>`);
  await fs.writeFile(path.join(root, "index.html"), index);
  await fs.writeFile(path.join(root, rel), expected);
  for (const mode of ["network", "404", "hash"]) {
    let hits = 0;
    const result = await verifyLive({
      baseUrl: "https://example.invalid/", root, files: ["index.html"],
      fetchOpts: {
        retries: 1, sleep: async () => {},
        fetchImpl: async (url) => {
          if (new URL(url).pathname === "/index.html") return new Response(index);
          hits++;
          if (mode === "network") throw transportFailure("ETIMEDOUT");
          return new Response(mode === "hash" ? "stale bytes" : "missing", { status: mode === "404" ? 404 : 200 });
        },
      },
    });
    assert.equal(result.ok, false, mode);
    assert.equal(hits, mode === "network" ? 2 : 1, `${mode} retries`);
    assert.ok(result.errors.every((error) => error.includes(rel)), result.errors.join("\n"));
    if (mode === "network") {
      assert.match(result.errors[0], /https:\/\/example\.invalid\/fixture-network-lazy\.bin.*ETIMEDOUT.*connection interrupted/);
    } else if (mode === "404") assert.match(result.errors[0], /HTTP 404/);
    else {
      assert.ok(result.errors.some((error) => error.includes("does not match shell")));
      assert.ok(result.errors.some((error) => error.includes("live bytes differ from checked-out commit")));
    }
  }
});
