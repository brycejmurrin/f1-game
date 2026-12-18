/* handshake-hardening.test.mjs — #6840: S5+r11 (decode shape), S4 (build), S6 (answer needs o), S4.5-3 (offer id fails closed), S10 (hash-only link), #13490 (inflate cap, invisible strip). */
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import zlib from "node:zlib";
import { ROOT } from "../helpers/root.mjs";
import { absSrc } from "../helpers/abs-src.mjs";

const read = (f) => fs.readFileSync(path.join(ROOT, f), "utf8").replace(/^const\b/gm, "var");

function boot(extra = {}) {
  const ctx = vm.createContext({
    console, Object, Array, String, Promise, Number, JSON, Math, URL,
    TextEncoder, TextDecoder, Uint8Array, Blob, Response, atob, btoa,
    DecompressionStream, CompressionStream,
    document: { querySelector: () => ({ content: "1700" }) },
    Log: { info() {}, warn() {}, error() {}, debug() {} },
    NetSdp: { identity: (sdp) => { const m = /ufrag:(\S+)/.exec(sdp); return m ? { ufrag: m[1], fp: "fp" } : null; },
      unpack: (x) => x, pack: (x) => x },
    Hash32: { fnv1a: (s) => [...s].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7) },
    ...extra,
  });
  for (const f of ["js/net/bytes.js", "js/net/handshake.js"]) vm.runInContext(read(f), ctx, { filename: absSrc(f) });
  return vm.runInContext("NetHandshake", ctx);
}
const H = boot();

// Mode z/p bodies are plain JSON; build them by hand so an array can be encoded.
const pCode = (body) => "APEX1.p." + Buffer.from(JSON.stringify(body)).toString("base64url");

test("S5/r11: decodeCode refuses an array, a scalar or a kind-less object in mode p", async () => {
  for (const body of [[1, 2], 5, "x", { b: 1 }, null]) {
    const r = await H.decodeCode(pCode(body));
    assert.equal(r.ok, false, JSON.stringify(body));
    assert.equal(r.error, "corrupt_code");
  }
  const ok = await H.decodeCode(pCode({ k: "offer", b: 1 }));
  assert.equal(ok.ok, true);
});

test("S4: a non-numeric build is build_unknown; a numeric string equals the number", () => {
  assert.equal(H._test.checkBuild(1695, "1695").ok, true);
  assert.equal(H._test.checkBuild(1695, 1695).ok, true);
  for (const bad of ["abc", NaN, {}, [], "", "12x"]) {
    const r = H._test.checkBuild(1695, bad);
    assert.equal(r.error, "build_unknown", String(bad));
  }
  assert.equal(H._test.checkBuild(1695, 1700).message.includes("newer"), true);
  assert.equal(H._test.checkBuild(1695, 1600).message.includes("older"), true);
});

function answerFor(o) {
  const payload = { k: "answer", b: 1, s: "v=0\r\na=ice-ufrag:abcd\r\n" };
  if (o !== undefined) payload.o = o;
  return H.encodeCode(payload);
}
function fakeTransport(calls) {
  return { pc: { signalingState: "have-local-offer",
    localDescription: { sdp: "v=0\r\na=ice-ufrag:abcd\r\n" },
    setRemoteDescription: async (d) => { calls.push(d); } } };
}

test("S6: an answer with no offer id is wrong_offer; a matching one pairs", async () => {
  const calls = [];
  const t = fakeTransport(calls);
  const b = await H._test.localBuild();
  assert.equal(b, 1700);
  const mk = (o) => H.encodeCode({ k: "answer", b, s: "v=0\r\na=ice-ufrag:abcd\r\n", ...(o === undefined ? {} : { o }) });
  const none = await H.acceptAnswer(t, await mk());
  assert.equal(none.error, "wrong_offer");
  assert.equal(calls.length, 0);
  const id = H._test.offerId(t.pc.localDescription.sdp);
  assert.ok(id);
  const good = await H.acceptAnswer(t, await mk(id));
  assert.equal(good.ok, true);
  assert.equal(calls.length, 1);
});

test("S4.5-3 (#10821): an answer is refused when this side cannot compute its own offer id", async () => {
  const b = await H._test.localBuild();
  const good = H._test.offerId("v=0\r\na=ice-ufrag:abcd\r\n");
  assert.ok(good);
  const mk = (o) => H.encodeCode({ k: "answer", b, s: "v=0\r\na=ice-ufrag:abcd\r\n", o });
  // No local description, an empty one, or an SDP with no ICE identity: the
  // check used to be skipped (`mine` null) and the answer was applied.
  for (const localDescription of [null, { sdp: "" }, { sdp: "v=0\r\n" }]) {
    const calls = [];
    const t = { pc: { signalingState: "have-local-offer", localDescription,
      setRemoteDescription: async (d) => { calls.push(d); } } };
    for (const o of [good, "00000000", "anything"]) {
      const r = await H.acceptAnswer(t, await mk(o));
      assert.equal(r.ok, false, JSON.stringify(localDescription) + " " + o);
      assert.equal(r.error, "wrong_offer");
    }
    assert.equal(calls.length, 0, "no remote description is applied");
  }
  // A mismatched id against a computable offer stays refused.
  const calls = [];
  const bad = await H.acceptAnswer(fakeTransport(calls), await mk("deadbeef"));
  assert.equal(bad.error, "wrong_offer");
  assert.equal(calls.length, 0);
});

test("S10: inviteFromUrl reads the fragment only", () => {
  assert.equal(H.inviteFromUrl("https://x.test/p#vs=ABC_-1"), "ABC_-1");
  assert.equal(H.inviteFromUrl("https://x.test/p?vs=ABC"), null);
  assert.equal(H.inviteFromUrl("https://x.test/p?vs=ABC#other=1"), null);
  assert.equal(H.inviteFromUrl("https://x.test/p?a=1&vs=ABC"), null);
  assert.equal(H.inviteFromUrl("https://x.test/p?a=1#x=2&vs=ABC."), "ABC");
  assert.equal(H.inviteFromUrl("Race me: https://x.test/#vs=CODE\nSent from my iPhone"), "CODE");
});

test("#11875 m1: createInvite refuses build_unknown, with no code, when the build cannot be read", async () => {
  let fetches = 0;
  const HU = boot({ document: { querySelector: () => null },
    fetch: async () => { fetches++; throw new Error("offline"); } });
  const calls = [];
  const t = { pc: { createOffer: async () => { calls.push("offer"); return {}; },
    setLocalDescription: async () => { calls.push("local"); } } };
  const r = await HU.createInvite(t, null, {});
  assert.equal(r.ok, false);
  assert.equal(r.error, "build_unknown");
  assert.equal(r.code, undefined);
  assert.equal(r.url, undefined);
  assert.equal(r.message, H._test.checkBuild(null, 1).message, "the checkBuild wording");
  assert.equal(fetches, 1);
  assert.deepEqual(calls, [], "no offer is created for an invite that cannot be used");
});

// #13490 R1: the inflate cap (MAX_DECODED_BYTES, 256 KiB) refuses a body that
// inflates past it. Each over-cap body is otherwise VALID, so only the cap can
// refuse it: delete the `total > MAX_DECODED_BYTES` throw and these decode ok.
const CAP = 256 * 1024;
const zCode = (obj) => "APEX1.z." + zlib.deflateRawSync(Buffer.from(JSON.stringify(obj))).toString("base64url");
function sCode(obj) {
  const sdp = Buffer.from("v=0\r\n");
  const rest = Buffer.from(JSON.stringify(obj));
  const raw = Buffer.concat([Buffer.from([sdp.length >> 8, sdp.length & 0xff]), sdp, rest]);
  return "APEX1.s." + zlib.deflateRawSync(raw).toString("base64url");
}
const padded = (n) => ({ k: "offer", b: 1, pad: "0".repeat(n) });

test("#13490 R1: a .z./.s. body that inflates past 256 KiB is corrupt_code; just under still decodes", async () => {
  for (const [mode, mk] of [["z", zCode], ["s", sCode]]) {
    const big = mk(padded(1024 * 1024));
    assert.ok(big.length < 512 * 1024, mode + ": the code itself is under the input cap");
    const r = await H.decodeCode(big);
    assert.equal(r.ok, false, mode + ": ~1 MB inflated is refused");
    assert.equal(r.error, "corrupt_code");
    const over = await H.decodeCode(mk(padded(CAP)));
    assert.equal(over.error, "corrupt_code", mode + ": just over the cap is refused");
    const under = await H.decodeCode(mk(padded(CAP - 1024)));
    assert.equal(under.ok, true, mode + ": just under the cap decodes");
    assert.equal(under.payload.pad.length, CAP - 1024);
  }
});

// #13490 R2: peekCode strips the invisible characters mail and chat clients
// slip into a long code (`\s` matches none but U+FEFF).
test("#13490 R2: peekCode strips U+200B, U+200D, U+2060, U+FEFF and U+00AD mid-code", async () => {
  const clean = await H.encodeCode({ k: "offer", b: 1 });
  const base = H.peekCode(clean);
  assert.equal(base.ok, true);
  const mid = clean.length >> 1;
  const chars = ["\u200B", "\u200D", "\u2060", "\uFEFF", "\u00AD"];
  for (const ch of [...chars, chars.join("")]) {
    const dirty = clean.slice(0, 3) + ch + clean.slice(3, mid) + ch + clean.slice(mid) + ch;
    const r = H.peekCode(dirty);
    const tag = [...ch].map((c) => c.charCodeAt(0).toString(16)).join("+");
    assert.equal(r.ok, true, "U+" + tag);
    assert.deepEqual({ mode: r.mode, body: r.body }, { mode: base.mode, body: base.body }, "U+" + tag);
    assert.equal((await H.decodeCode(dirty)).ok, true, "U+" + tag + " decodes");
  }
});
