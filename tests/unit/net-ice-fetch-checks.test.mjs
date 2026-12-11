/* net-ice-fetch-checks.test.mjs — #6836 (#6632 S9): the TURN credentials fetch
 * checks r.ok and refuses a non-https endpoint. js/net/ice.js in a VM. */
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { absSrc } from "../helpers/abs-src.mjs";
import { ROOT } from "../helpers/root.mjs";


function boot(turnApi, respond) {
  const fetched = [];
  const sb = {
    console, Object, Array, String, Number, Promise, JSON, Math, Date, Map, Set, Error, URL,
    setTimeout, clearTimeout, AbortController, Uint8Array, btoa, atob,
    localStorage: { getItem: (k) => (k === "apex26.turnApi" ? turnApi : null) },
    Log: { info() {}, warn() {}, error() {} },
    fetch: (url) => { fetched.push(url); return Promise.resolve(respond()); },
  };
  const ctx = vm.createContext(sb);
  for (const f of ["js/net/bytes.js", "js/net/ice.js"]) {   // ice binds NetBytes.fetchBounded at call time
    const code = fs.readFileSync(path.join(ROOT, f), "utf8").replace(/^const\b/gm, "var");
    vm.runInContext(code, ctx, { filename: absSrc(f) });
  }
  return { ice: vm.runInContext("NetIce.create()", ctx), fetched };
}
const list = [{ urls: "turn:relay.example:3478", username: "u", credential: "c" }];
const hasTurn = (ice) => ice.iceServers({}).some((e) => String(e.urls).startsWith("turn:"));

test("a normal https credentials endpoint still lands", async () => {
  const h = boot("https://relay.example/creds", () => ({ ok: true, status: 200, json: async () => list }));
  await h.ice.prefetchIce();
  assert.equal(h.fetched.length, 1);
  assert.ok(hasTurn(h.ice));
});

test("an HTTP error response is not parsed into the ICE list", async () => {
  const h = boot("https://relay.example/creds", () => ({ ok: false, status: 500, json: async () => list }));
  await h.ice.prefetchIce();
  assert.equal(hasTurn(h.ice), false, "a 500 body must not become TURN servers");
});

test("a non-https credentials URL is never fetched", async () => {
  const h = boot("http://relay.example/creds", () => ({ ok: true, status: 200, json: async () => list }));
  await h.ice.prefetchIce();
  assert.equal(h.fetched.length, 0);
  assert.equal(hasTurn(h.ice), false);
});

test("an http loopback credentials endpoint (local dev) is still fetched", async () => {
  const h = boot("http://localhost:8787/creds", () => ({ ok: true, status: 200, json: async () => list }));
  await h.ice.prefetchIce();
  assert.equal(h.fetched.length, 1);
  assert.ok(hasTurn(h.ice));
});

// #10163 m1: rtc() drops a fetched list that made the constructor throw. A
// fetch already in flight must not reinstall it when it lands.
test("dropFetched during an in-flight fetch keeps the list empty", async () => {
  let release;
  const gate = new Promise((r) => { release = r; });
  const h = boot("https://relay.example/creds", () => gate);
  const pending = h.ice.prefetchIce();
  h.ice.dropFetched();
  release({ ok: true, status: 200, json: async () => list });
  await pending;
  assert.equal(hasTurn(h.ice), false, "the dropped list must not come back from the old fetch");
});

// #10163 m2: `urls` must be a string or an array of strings.
test("a malformed fetched entry is dropped and reports no relay", async () => {
  const bad = [{ urls: [["turn:nested.example:3478"]], username: "u", credential: "c" },
    { urls: 42 }, { urls: [] }, null];
  const h = boot("https://relay.example/creds", () => ({ ok: true, status: 200, json: async () => [...bad, ...list] }));
  await h.ice.prefetchIce();
  const servers = h.ice.iceServers({});
  assert.equal(servers.length, 2, "STUN plus the one well-formed entry");
  assert.equal(servers[1].urls, "turn:relay.example:3478");
  const h2 = boot("https://relay.example/creds", () => ({ ok: true, status: 200, json: async () => bad }));
  await h2.ice.prefetchIce();
  assert.equal(h2.ice.hasRelay(), false, "a nested urls array is not a relay");
});

test("#11016: a 402-entry credentials response merges at most eight turn entries", async () => {
  const huge = Array.from({ length: 402 }, (_, i) => ({ urls: `turn:t${i}.example:3478`, username: "u", credential: "c" }));
  const h = boot("https://relay.example/creds", () => ({ ok: true, status: 200, json: async () => huge }));
  await h.ice.prefetchIce();
  const turnEntries = h.ice.iceServers({}).filter((e) => {
    const urls = Array.isArray(e.urls) ? e.urls : [e.urls];
    return urls.some((u) => /^turn:/i.test(u));
  });
  assert.equal(turnEntries.length, 8, "fetched TURN entries are capped");
});

test("#11016: overlong and non-ice-scheme urls are dropped from the fetched list", async () => {
  const mixed = [
    { urls: "turn:" + "x".repeat(600), username: "u", credential: "c" },
    { urls: "https://not-ice.example:3478", username: "u", credential: "c" },
    { urls: "turn:good.example:3478", username: "u", credential: "c" },
  ];
  const h = boot("https://relay.example/creds", () => ({ ok: true, status: 200, json: async () => mixed }));
  await h.ice.prefetchIce();
  const servers = h.ice.iceServers({});
  const turns = servers.filter((e) => String(e.urls).startsWith("turn:"));
  assert.equal(turns.length, 1);
  assert.equal(turns[0].urls, "turn:good.example:3478");
});
