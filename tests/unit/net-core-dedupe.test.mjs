/* net-core-dedupe.test.mjs — #7135 (#6482 rows 8-10): one retry table, one bounded fetch, one hex codec.
 * Pins what the callers did before the dedupe: [400,1200] ms backoffs, 8000/4000 ms aborts with today's error
 * shape, and lowercase wire hex vs uppercase bytesToHex. */
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { webcrypto } from "node:crypto";
import { absSrc } from "../helpers/abs-src.mjs";
import { ROOT } from "../helpers/root.mjs";

const read = (f) => fs.readFileSync(path.join(ROOT, f), "utf8");
const run = (ctx, f, tail = "") =>
  vm.runInContext(read(f).replace(/^const\b/gm, "var") + tail, ctx, { filename: absSrc(f) });

// Fake clock: records every setTimeout ms; fire(ms) runs the timer set for that delay.
function clock() {
  const timers = [];
  return {
    timers,
    setTimeout: (fn, ms) => { timers.push({ fn, ms }); return timers.length; },
    clearTimeout: (id) => { if (timers[id - 1]) timers[id - 1].cleared = true; },
    fire: (ms) => { const t = timers.find((x) => x.ms === ms && !x.cleared); assert.ok(t, "a " + ms + " ms timer is armed"); t.fn(); },
  };
}
// A fetch that never resolves but honours abort, like a real one.
const hangingFetch = (seen) => (url, init) => new Promise((_, reject) => {
  seen.push({ url, init });
  init.signal.addEventListener("abort", () => reject(Object.assign(new Error("aborted"), { name: "AbortError" })));
});

test("the retry table is one frozen [400,1200] list (the data hub reads it as ScriptLoader.retryMs)", () => {
  const sb = vm.createContext({ console, Object, Array, Promise, Map, Set, Math, Date, JSON, String, Number, Error, URL });
  sb.window = sb; sb.document = { head: { appendChild() {} }, createElement: () => ({}) };
  sb.Log = { info() {}, warn() {}, error() {} };
  run(sb, "js/core/script-loader.js");
  const t = vm.runInContext("ScriptLoader.retryMs", sb);
  assert.deepEqual([...t], [400, 1200]);
  assert.ok(Object.isFrozen(t));
});

test("rendezvous aborts a stalled relay at 8000 ms with the timeout result", async () => {
  const c = clock(), seen = [];
  const sb = vm.createContext({
    console, Object, Array, Promise, JSON, String, Number, Error, URL, Uint8Array, Math, Date, TextEncoder, TextDecoder,
    AbortController, crypto: webcrypto, atob, btoa,
    setTimeout: c.setTimeout, clearTimeout: c.clearTimeout, fetch: hangingFetch(seen),
    localStorage: { getItem: () => "https://relay.example", setItem() {} },
  });
  run(sb, "js/net/bytes.js"); run(sb, "js/net/rendezvous.js");
  const p = vm.runInContext('(async () => { const rv = NetRendezvous; return rv.get(rv.makeCode(), "offer"); })()', sb);
  for (let i = 0; i < 300 && !seen.length; i++) await new Promise((r) => setTimeout(r, 10));   // PBKDF2 runs first
  assert.equal(seen.length, 1);
  c.fire(8000);
  const res = await p;
  assert.deepEqual({ ok: res.ok, error: res.error, message: res.message },
    { ok: false, error: "timeout", message: "The room service timed out." });
});

test("ice aborts a stalled credentials endpoint at 4000 ms and keeps the STUN-only list", async () => {
  const c = clock(), seen = [], warns = [];
  const sb = vm.createContext({
    console, Object, Array, Promise, JSON, String, Number, Error, URL, Uint8Array, Math, Date, Map, Set, AbortController,
    setTimeout: c.setTimeout, clearTimeout: c.clearTimeout, fetch: hangingFetch(seen),
    localStorage: { getItem: (k) => (k === "apex26.turnApi" ? "https://relay.example/creds" : null) },
    Log: { info() {}, warn: (...a) => warns.push(a.join(" ")), error() {} },
  });
  run(sb, "js/net/bytes.js"); run(sb, "js/net/ice.js");
  const ice = vm.runInContext("NetIce.create()", sb);
  const p = ice.prefetchIce();
  for (let i = 0; i < 50 && !seen.length; i++) await new Promise((r) => setImmediate(r));
  c.fire(4000);
  await p;
  assert.equal(ice.hasRelay(), false);
  assert.ok(warns.join("\n").includes("TURN credential fetch failed, gathering STUN-only: aborted"));
});

test("fetchBounded covers the body read and clears its timer", async () => {
  const c = clock();
  const sb = vm.createContext({ Object, Uint8Array, btoa, atob, String, AbortController, Promise,
    setTimeout: c.setTimeout, clearTimeout: c.clearTimeout, fetch: async () => ({ ok: true, v: 7 }) });
  run(sb, "js/net/bytes.js");
  const out = await vm.runInContext("NetBytes.fetchBounded('u', { cache: 'no-store' }, 123, async (r) => r.v)", sb);
  assert.equal(out, 7);
  assert.equal(c.timers.length, 1);
  assert.equal(c.timers[0].ms, 123);
  assert.ok(c.timers[0].cleared);
});

test("hex codec: golden vectors, wire hex lowercase, bytesToHex stays uppercase", async () => {
  const NetBytes = vm.runInContext("(function(){" + read("js/net/bytes.js") + ";return NetBytes})()",
    vm.createContext({ Object, Uint8Array, btoa, atob, String, Array, parseInt }), { filename: absSrc("js/net/bytes.js") });
  const digest = new Uint8Array(await webcrypto.subtle.digest("SHA-256",
    new TextEncoder().encode("apex26-ice-restart|pwdOFFER|pwdANSWER")));
  const oldWire = [...digest].map((b) => b.toString(16).padStart(2, "0")).join("");   // the pre-dedupe expression
  assert.equal(NetBytes.bytesToHexLower(digest), oldWire);
  assert.equal(NetBytes.bytesToHexLower(digest).length, 64);
  assert.equal(NetBytes.bytesToHexLower(new Uint8Array([0, 10, 171, 255])), "000aabff");
  assert.equal(NetBytes.bytesToHex(new Uint8Array([0, 10, 171, 255])), "000AABFF");
  assert.equal(NetBytes.bytesToHex(new Uint8Array([0, 10, 171, 255]), ":"), "00:0A:AB:FF");
});

test("#7928 m7c: NetBytes.randomBytes (CSPRNG, else Math.random) is PhonePadCodec.makePeerId's source", () => {
  const load = (g) => {
    const ctx = vm.createContext({ Object, Uint8Array, btoa, atob, String, Array, parseInt, Math, JSON, Number, isFinite, URL, ...g });
    run(ctx, "js/net/bytes.js"); run(ctx, "js/input/phone-pad-codec.js");
    return { NetBytes: vm.runInContext("NetBytes", ctx), Codec: vm.runInContext("PhonePadCodec", ctx) };
  };
  let filled = 0;
  const csprng = load({ crypto: { getRandomValues: (b) => { filled++; b.fill(0xab); return b; } } });
  assert.deepEqual([...csprng.NetBytes.randomBytes(4)], [0xab, 0xab, 0xab, 0xab]);
  assert.equal(csprng.Codec.makePeerId(), "ab".repeat(16), "128 bits, lowercase hex, from NetBytes");
  assert.equal(filled, 2);
  const bare = load({});   // no crypto global: the Math.random fallback, still a valid hello id
  const id = bare.Codec.makePeerId();
  assert.equal(id.length, 32);
  assert.equal(bare.NetBytes.bytesToHexLower(bare.NetBytes.hexToBytes(id)), id, "lowercase hex, every digit kept");
  assert.equal(bare.NetBytes.randomBytes(7).length, 7);
});

// #16336: which private-relay URLs are safe is ONE rule (NetBytes.relayUrl). Driven through the public doors of both
// callers, so this table passed unchanged when each file still had its own copy. null = refused.
const RELAY_INPUTS = [
  ["https://relay.test", "https://relay.test"],
  ["https://relay.test/", "https://relay.test"],
  ["https://relay.test/base///", "https://relay.test/base"],
  ["https://relay.test:8443/a/b", "https://relay.test:8443/a/b"],
  ["HTTPS://RELAY.TEST/Base", "https://relay.test/Base"],
  ["http://localhost:8787/", "http://localhost:8787"],
  ["http://127.0.0.1:8787", "http://127.0.0.1:8787"],
  ["http://[::1]:8787/x/", "http://[::1]:8787/x"],
  ["http://2130706433/", "http://127.0.0.1"],   // URL() normalises the integer form to loopback
  ["http://relay.test", null],
  ["http://192.168.1.10:8787", null],
  ["http://localhost.evil.test", null],
  ["http://127.0.0.2", null],
  ["https://user@relay.test", null],
  ["https://user:pw@relay.test", null],
  ["https://relay.test/?q=1", null],
  ["https://relay.test/#frag", null],
  ["https://a.test/?", null],   // #16605: a bare mark parses to an empty search/hash, yet stays in the href
  ["https://a.test/#", null],
  ["https://a.test/b?#", null],
  ["https://relay.test/a%3Fb%23c", "https://relay.test/a%3Fb%23c"],   // an escaped mark is path, not a mark
  ["ws://localhost:8787", null],
  ["wss://relay.test", null],
  ["javascript:alert(1)", null],
  ["relay.test/no-scheme", null],
];
function relayDoors() {
  const saved = new Map();
  const ctx = vm.createContext({ Object, Uint8Array, btoa, atob, String, Array, Math, JSON, Number, isFinite, URL, TextEncoder, TextDecoder,
    localStorage: { getItem: (k) => saved.get(k) ?? null, setItem: (k, v) => saved.set(k, String(v)), removeItem: (k) => saved.delete(k) } });
  for (const f of ["js/net/bytes.js", "js/net/rendezvous.js", "js/input/phone-pad-codec.js"]) run(ctx, f);
  return { rdv: ctx.NetRendezvous, codec: ctx.PhonePadCodec, saved };
}
for (const [input, want] of RELAY_INPUTS) {
  test(`#16336 relay URL ${input} → ${want || "refused"} at every door`, () => {
    const { rdv, codec, saved } = relayDoors();
    const page = "https://game.test/index.html";
    const link = () => codec.padUrl("ABC234", page, input);
    if (want) assert.equal(link(), "https://game.test/controller.html#pad=ABC234&relay=" + encodeURIComponent(want), "the QR link");
    else assert.throws(link, /Invalid private pairing relay URL/, "the QR link");
    const scanned = codec.pairingFromUrl("https://game.test/controller.html#pad=ABC234&relay=" + encodeURIComponent(input));
    assert.deepEqual({ ...scanned }, { code: "ABC234", relay: want, invalid: !want }, "the scanned link");
    assert.equal(rdv._test.setUrl(input), !!want, "the saved setting");
    assert.equal(saved.get("apex26.rendezvous") ?? null, want, "the value written");
    saved.set("apex26.rendezvous", input);
    assert.equal(rdv.baseUrl(), want, "a value already in storage");
    assert.equal(rdv.setSessionUrl(input), !!want, "the relay for this page only");
    if (want) assert.equal(rdv.baseUrl(), want, "the relay this page then uses");
  });
}
