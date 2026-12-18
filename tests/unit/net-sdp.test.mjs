/* net-sdp.test.mjs — the compact invite codec.
 *
 * This is the module that makes an invite scannable instead of merely
 * pasteable, and it works by NOT sending the SDP: it extracts five facts and
 * rebuilds a complete description from a template. That is exactly the shape
 * of change that broke every real connection last time (a rejoin that dropped
 * the trailing CRLF), so the round trip is pinned line by line here, against
 * SDP captured from a real gathered RTCPeerConnection rather than invented.
 *
 * Run: node --test tests/unit/net-sdp.test.mjs   (npm run test:net-unit)
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { ROOT } from "../helpers/root.mjs";
import { seedLogGlobal } from "../helpers/seed-log.mjs";

// sdp.js reads NetBytes (hex/ascii) at call time; it loads first in LAZY_NET.
globalThis.NetBytes = eval(fs.readFileSync(path.join(ROOT, "js/net/bytes.js"), "utf8") + ";NetBytes");
const NetBytes = globalThis.NetBytes;
const NetSdp = eval(fs.readFileSync(path.join(ROOT, "js/net/sdp.js"), "utf8") + ";NetSdp");

// ---------------------------------------------------------------------------
// NetBytes — the ONE codec module (was five private copies across js/net)
// ---------------------------------------------------------------------------
test("NetBytes round-trips base64, base64url, hex and ascii", () => {
  const bytes = new Uint8Array(70000);
  for (let i = 0; i < bytes.length; i++) bytes[i] = (i * 31 + 7) & 0xff;   // past the apply() chunk size
  assert.deepEqual([...NetBytes.b64ToBytes(NetBytes.bytesToB64(bytes))], [...bytes]);
  const url = NetBytes.bytesToB64url(bytes);
  assert.doesNotMatch(url, /[+/=]/, "url-safe and unpadded");
  assert.deepEqual([...NetBytes.b64urlToBytes(url)], [...bytes]);
  assert.equal(NetBytes.bytesToB64(new Uint8Array([0xfb, 0xff])), "+/8=");
  assert.equal(NetBytes.bytesToB64url(new Uint8Array([0xfb, 0xff])), "-_8");
  assert.equal(NetBytes.bytesToHex(new Uint8Array([0xab, 1]), ":"), "AB:01");
  assert.deepEqual([...NetBytes.hexToBytes("ab:01")], [0xab, 1]);
  assert.equal(NetBytes.hexToBytes("abc"), null, "an odd digit count is refused, not truncated");
  assert.equal(NetBytes.ascii(new Uint8Array([65, 66, 67, 68]), 1, 2), "BC");
  assert.equal(NetBytes.ascii(new Uint8Array([65, 66])), "AB");
  assert.deepEqual([...NetBytes.b64urlToBytes("")], [], "empty in, empty out");
});

// Captured verbatim from Chromium after ICE gathering completed, with the two
// data channels this game actually opens. The mDNS `.local` host candidate is
// Chrome's LAN-address privacy form and is the common case, so it is the one
// that must survive.
const REAL = [
  "v=0",
  "o=- 3676103885910906122 2 IN IP4 127.0.0.1",
  "s=-",
  "t=0 0",
  "a=group:BUNDLE 0",
  "a=extmap-allow-mixed",
  "a=msid-semantic: WMS",
  "m=application 9 UDP/DTLS/SCTP webrtc-datachannel",
  "c=IN IP4 0.0.0.0",
  "a=candidate:669599788 1 udp 2113937151 50a48b8e-b13b-42b4-b448-0ae6d08aaaf0.local 48941 typ host generation 0 network-cost 999",
  "a=ice-ufrag:0BnP",
  "a=ice-pwd:cYngfNsQbABEXhLKe2Bg/q3E",
  "a=ice-options:trickle",
  "a=fingerprint:sha-256 85:93:AA:4F:69:8F:E1:43:B7:87:D4:D5:6D:24:BD:FB:4D:F5:AA:1E:CC:1A:F6:17:61:6F:41:81:38:77:97:4B",
  "a=setup:actpass",
  "a=mid:0",
  "a=sctp-port:5000",
  "a=max-message-size:262144",
].join("\r\n") + "\r\n";

const field = (sdp, re) => { const m = sdp.match(re); return m ? m[1] : null; };

test("the five facts survive a real gathered offer", () => {
  const out = NetSdp.unpack(NetSdp.pack(REAL));
  assert.ok(out, "should have packed");
  assert.equal(field(out, /^a=ice-ufrag:(\S+)/m), "0BnP");
  assert.equal(field(out, /^a=ice-pwd:(\S+)/m), "cYngfNsQbABEXhLKe2Bg/q3E");
  assert.equal(field(out, /^a=fingerprint:sha-256 (\S+)/m),
    field(REAL, /^a=fingerprint:sha-256 (\S+)/m));
  assert.equal(field(out, /^a=setup:(\S+)/m), "actpass");
  assert.match(out, /50a48b8e-b13b-42b4-b448-0ae6d08aaaf0\.local 48941 typ host/);
});

test("every line is CRLF-terminated, including the last", () => {
  // THE regression. An SDP whose final line has no terminator is refused
  // outright by Chrome with "Invalid SDP line", and it is invisible until two
  // real browsers try to connect.
  const out = NetSdp.unpack(NetSdp.pack(REAL));
  assert.ok(out.endsWith("\r\n"), "the final line MUST be terminated");
  assert.ok(!out.includes("\n\n"), "no blank lines");
  assert.ok(!/[^\r]\n/.test(out), "every LF must be preceded by CR");
});

test("the rebuild keeps the lines a data channel cannot connect without", () => {
  const out = NetSdp.unpack(NetSdp.pack(REAL));
  for (const required of [
    "v=0", "m=application 9 UDP/DTLS/SCTP webrtc-datachannel",
    "c=IN IP4 0.0.0.0", "a=group:BUNDLE 0", "a=mid:0",
    "a=sctp-port:5000", "a=max-message-size:262144",
  ]) assert.ok(out.includes(required), `missing: ${required}`);
});

test("it is dramatically smaller than the text it replaces", () => {
  // The whole reason the module exists: a QR of ~650 characters needs a
  // density phone cameras struggle with, and ~130 does not.
  const packed = NetSdp.pack(REAL);
  assert.ok(packed.length < 100, `expected under 100 bytes, got ${packed.length}`);
  const b64 = Math.ceil(packed.length / 3) * 4;
  assert.ok(b64 < REAL.length / 4, `expected 4x smaller than the raw SDP, got ${b64} vs ${REAL.length}`);
});

test("pack() allocates exactly the bytes it writes — no stray trailing 0x00", () => {
  // The regression this pins: the allocation arithmetic once carried a spare
  // `+ 1`, so every packed struct ended with one 0x00 the writer never touched.
  // Decode-harmless (unpack walks by count, not to the end) but a wire-format
  // wart, and a byte of QR density paid for nothing. The struct is
  //   ver + setup + count | fp(32) | len+ufrag | len+pwd | (kind+addr+port)*
  // and for REAL that is one mDNS candidate (16-byte uuid + 2-byte port).
  const packed = NetSdp.pack(REAL);
  const ufrag = "0BnP", pwd = "cYngfNsQbABEXhLKe2Bg/q3E";
  const expected = 3 + 32 + (1 + ufrag.length) + (1 + pwd.length) + (1 + 16 + 2);
  assert.equal(packed.length, expected,
    `packed length must equal the struct size exactly, got ${packed.length} vs ${expected}`);
  // And the last byte is the port's low byte, not padding (48941 & 0xff).
  assert.equal(packed[packed.length - 1], 48941 & 0xff, "struct must END on the port low byte");
});

test("a server-reflexive IPv4 candidate round-trips with its port", () => {
  // The candidate that actually connects two people on different networks.
  const withSrflx = REAL.replace("a=ice-ufrag:0BnP",
    "a=candidate:842163049 1 udp 1677729535 203.0.113.7 54321 typ srflx raddr 192.168.1.10 rport 54321 generation 0\r\n"
    + "a=ice-ufrag:0BnP");
  const out = NetSdp.unpack(NetSdp.pack(withSrflx));
  assert.match(out, /203\.0\.113\.7 54321 typ srflx/);
  // rel-addr is masked, not carried — diagnostic only, and ICE never connects
  // through it.
  assert.match(out, /typ srflx raddr 0\.0\.0\.0 rport 0/);
});

test("an IPv6 host candidate round-trips, including :: compression", () => {
  const withV6 = REAL.replace("a=ice-ufrag:0BnP",
    "a=candidate:1 1 udp 2113937151 2001:db8::1 9999 typ host generation 0\r\n"
    + "a=ice-ufrag:0BnP");
  const out = NetSdp.unpack(NetSdp.pack(withV6));
  assert.match(out, /2001:db8::1 9999 typ host/);
});

test("NAT64 / embedded-IPv4 v6 candidates keep the full address, not a truncated hextet", () => {
  // parseInt("192.0.2.1", 16) used to stop at the dot and pack as ::192 —
  // the peer then dialled a different address than ICE gathered.
  const nat64 = REAL.replace("a=ice-ufrag:0BnP",
    "a=candidate:1 1 udp 2113937151 64:ff9b::192.0.2.1 54321 typ host generation 0\r\n"
    + "a=ice-ufrag:0BnP");
  const out = NetSdp.unpack(NetSdp.pack(nat64));
  assert.match(out, /64:ff9b::c000:201 54321 typ host/,
    "64:ff9b::192.0.2.1 must survive as its two trailing hextets");
  assert.doesNotMatch(out, /64:ff9b::192\b/, "must not silently truncate at the first dotted octet");

  const bare = REAL.replace("a=ice-ufrag:0BnP",
    "a=candidate:1 1 udp 2113937151 ::192.0.2.1 54321 typ host generation 0\r\n"
    + "a=ice-ufrag:0BnP");
  const bareOut = NetSdp.unpack(NetSdp.pack(bare));
  assert.match(bareOut, /::c000:201 54321 typ host/);
});

test("dirty hextets and trailing-empty IPv4 octets are refused, never rewritten", () => {
  // parseInt("cafeg", 16) === 0xcafe; Number("") === 0. Both used to pack a
  // plausible-looking wrong address into the invite.
  const dirty = REAL.replace(
    /^a=candidate:.*$/m,
    "a=candidate:1 1 udp 2113937151 2001:db8::cafeg 9999 typ host generation 0");
  assert.equal(NetSdp.pack(dirty), null, "non-hex hextet must drop the candidate set");

  const trail = REAL.replace(
    /^a=candidate:.*$/m,
    "a=candidate:1 1 udp 2113937151 192.168.1. 54321 typ host generation 0");
  assert.equal(NetSdp.pack(trail), null, "trailing empty IPv4 octet must not become .0");
});

test("TCP and non-data components are dropped, not mangled", () => {
  // Dropping them is most of the remaining size, and a TCP candidate is
  // near-useless for a data channel across a NAT.
  const withTcp = REAL.replace("a=ice-ufrag:0BnP",
    "a=candidate:9 1 tcp 1518280447 192.168.1.10 9 typ host tcptype active generation 0\r\n"
    + "a=candidate:8 2 udp 2113937150 192.168.1.10 5001 typ host generation 0\r\n"
    + "a=ice-ufrag:0BnP");
  const out = NetSdp.unpack(NetSdp.pack(withTcp));
  assert.ok(!out.includes(" tcp "), "TCP candidate should be gone");
  assert.ok(!out.includes("5001"), "component 2 is RTCP, not for a data channel");
  assert.match(out, /48941 typ host/, "the usable candidate must remain");
});

test("an answer keeps its setup role, which is what makes it an answer", () => {
  const answer = REAL.replace("a=setup:actpass", "a=setup:active");
  assert.equal(field(NetSdp.unpack(NetSdp.pack(answer)), /^a=setup:(\S+)/m), "active");
});

test("anything not fully understood packs to null rather than partially", () => {
  // A partial pack is worse than a long code: it produces an invite that looks
  // perfectly fine and cannot connect.
  assert.equal(NetSdp.pack(""), null);
  assert.equal(NetSdp.pack(REAL.replace(/^a=fingerprint:.*$/m, "")), null, "no fingerprint");
  assert.equal(NetSdp.pack(REAL.replace(/^a=ice-pwd:.*$/m, "")), null, "no ice-pwd");
  assert.equal(NetSdp.pack(REAL.replace(/^a=candidate:.*$/m, "")), null, "no candidates");
  // sha-1 fingerprints are not packed — refuse rather than silently truncate.
  assert.equal(NetSdp.pack(REAL.replace(/a=fingerprint:sha-256 \S+/, "a=fingerprint:sha-1 AB:CD")), null);
});

test("a truncated struct unpacks to null rather than a plausible offer", () => {
  const packed = NetSdp.pack(REAL);
  assert.equal(NetSdp.unpack(packed.slice(0, packed.length - 3)), null);
  assert.equal(NetSdp.unpack(new Uint8Array([9, 0, 1])), null, "wrong version");
  assert.equal(NetSdp.unpack(null), null);
});

// #7311: unpack() rebuilt ufrag/pwd from any bytes, so a hand-made code with
// CR LF in the ufrag spliced extra lines into the CRLF-joined SDP.
function withUfrag(packed, ufragBytes) {
  const o = 35;                               // version, setup, count, 32-byte fingerprint
  const ufLen = packed[o];
  const tail = packed.slice(o + 1 + ufLen);
  const out = new Uint8Array(o + 1 + ufragBytes.length + tail.length);
  out.set(packed.slice(0, o)); out[o] = ufragBytes.length;
  out.set(ufragBytes, o + 1); out.set(tail, o + 1 + ufragBytes.length);
  return out;
}
test("unpack refuses a ufrag/pwd pack() would never emit (CR LF injection, empty) (#7311)", () => {
  const packed = NetSdp.pack(REAL);
  const ascii = (s) => Uint8Array.from(s, (c) => c.charCodeAt(0));
  assert.ok(NetSdp.unpack(withUfrag(packed, ascii("abcd"))), "a printable ufrag still unpacks");
  assert.equal(NetSdp.unpack(withUfrag(packed, ascii("ab\r\na=fingerprint:sha-256 00"))), null, "CR LF in ufrag");
  assert.equal(NetSdp.unpack(withUfrag(packed, ascii("a b"))), null, "space in ufrag");
  assert.equal(NetSdp.unpack(withUfrag(packed, new Uint8Array(0))), null, "ufLen 0");
});

test("the relay candidate survives the budget, because it arrives last", () => {
  // MEASURED, and unguarded until now. SDP lists candidates in GATHERING
  // order — host, then srflx once STUN answers, then relay once TURN
  // allocates — so relay is ALWAYS last. Truncating the raw sequence at
  // MAX_CANDS therefore dropped exactly the candidate that matters most, and
  // dropped it on precisely the machines that need one: a laptop with Wi-Fi,
  // Ethernet, a VPN and IPv6 fills eight slots before a relay line is emitted.
  //
  // The symptom was maddening. __apex.turnProbe() reported every Metered
  // server reachable, the connection gathered relay candidates, and the invite
  // code carried none — so the peer was handed addresses it could not reach.
  // Every wire dump read relay:0 and looked exactly like a dead relay.
  const cands = [
    "a=candidate:1 1 udp 2113937151 192.168.1.10 5001 typ host",
    "a=candidate:2 1 udp 2113937151 192.168.1.11 5002 typ host",
    "a=candidate:3 1 udp 2113937151 10.0.0.5 5003 typ host",
    "a=candidate:4 1 udp 2113937151 10.211.55.2 5004 typ host",
    "a=candidate:5 1 udp 2113937151 172.16.0.3 5005 typ host",
    "a=candidate:6 1 udp 2113937151 192.168.64.1 5006 typ host",
    "a=candidate:7 1 udp 1677729535 203.0.113.9 5007 typ srflx raddr 0.0.0.0 rport 0",
    "a=candidate:8 1 udp 1677729535 203.0.113.10 5008 typ srflx raddr 0.0.0.0 rport 0",
    "a=candidate:9 1 udp 16777215 198.51.100.7 5009 typ relay raddr 0.0.0.0 rport 0",
  ];
  const sdp = [
    "v=0", "o=- 1 2 IN IP4 127.0.0.1", "s=-", "t=0 0",
    "m=application 9 UDP/DTLS/SCTP webrtc-datachannel",
    "c=IN IP4 0.0.0.0", "a=ice-ufrag:AbCd",
    "a=ice-pwd:0123456789abcdefghijklmn",
    "a=fingerprint:sha-256 " + Array.from({ length: 32 },
      (_, i) => ((i * 7) % 256).toString(16).toUpperCase().padStart(2, "0")).join(":"),
    "a=setup:actpass", "a=sctp-port:5000",
  ].concat(cands).join("\r\n") + "\r\n";

  assert.ok(cands.length > 8, "the fixture must actually exceed the budget");

  const bytes = NetSdp.pack(sdp);
  assert.ok(bytes, "a crowded SDP must still pack");
  const out = NetSdp.unpack(bytes);
  assert.ok(out, "and unpack");

  assert.match(out, /198\.51\.100\.7 5009 typ relay/,
    "THE RELAY MUST SURVIVE — it is the one candidate that works when none of "
    + "the others can, and it is always the last one gathered");
  assert.match(out, /typ srflx/, "the public address keeps its place too");
  assert.match(out, /typ host/,
    "and the LAN keeps one, because two phones on a sofa are the case the "
    + "mDNS packing exists for");
});

test("an IPv6 relay candidate round-trips — it is the whole relay leg on a v6-only path", () => {
  const withV6Relay = REAL.replace("a=ice-ufrag:0BnP",
    "a=candidate:7 1 udp 16777215 2001:db8:5::9 3478 typ relay raddr 2001:db8::1 rport 5000 generation 0\r\n"
    + "a=ice-ufrag:0BnP");
  const out = NetSdp.unpack(NetSdp.pack(withV6Relay));
  assert.match(out, /2001:db8:5::9 3478 typ relay raddr :: rport 0/, "kind C_RELAY6 exists and masks rel-addr the v6 way");
});

test("an IPv4-mapped IPv6 address is packed as the IPv4 candidate it is", () => {
  // ::ffff:a.b.c.d parsed as hex words was garbage (parseInt("1.2.3.4", 16)).
  const withMapped = REAL.replace("a=ice-ufrag:0BnP",
    "a=candidate:8 1 udp 1677729535 ::ffff:203.0.113.9 40000 typ srflx raddr 0.0.0.0 rport 0 generation 0\r\n"
    + "a=ice-ufrag:0BnP");
  const out = NetSdp.unpack(NetSdp.pack(withMapped));
  assert.match(out, /203\.0\.113\.9 40000 typ srflx/);
});

// ── identity: what binds an answer to its offer (NetHandshake.offerId) ──────
// The host hashes its OWN verbatim SDP; the guest hashes the one it REBUILT
// from the packed bytes. Both must read the same ufrag and fingerprint, or
// every packed answer would be refused as "for an older invite".
test("identity() reads the same ufrag + fingerprint off the verbatim and the rebuilt SDP", () => {
  const verbatim = NetSdp.identity(REAL);
  const rebuilt = NetSdp.identity(NetSdp.unpack(NetSdp.pack(REAL)));
  assert.ok(verbatim && verbatim.ufrag === "0BnP", "ufrag read");
  assert.match(verbatim.fp, /^[0-9a-f]{64}$/, "lower-case hex, no colons");
  assert.deepEqual(rebuilt, verbatim, "pack/unpack does not change the identity");
  assert.equal(NetSdp.fingerprint(REAL), verbatim.fp);
  // sha-256 is preferred even when another algorithm is listed first — pack() carries only sha-256.
  const both = REAL.replace("a=fingerprint:sha-256", "a=fingerprint:sha-384 " + "11:".repeat(47) + "11\r\na=fingerprint:sha-256");
  assert.equal(NetSdp.fingerprint(both), verbatim.fp);
  assert.equal(NetSdp.identity("v=0\r\n"), null, "no ufrag/fingerprint, no identity");
});

// L8-e: candidates no other device can reach, and ports that are not ports,
// never take one of the MAX_CANDS slots (and a NaN port was packed as 0).
test("link-local IPv6, loopback and non-numeric ports are not packed", () => {
  const withCands = (lines) => REAL.replace(/^a=candidate:.*\r\n/m, lines.map((l) => "a=candidate:" + l + "\r\n").join(""));
  const sdp = withCands([
    "1 1 udp 2113937151 fe80::1%eth0 50000 typ host generation 0",
    "2 1 udp 2113937151 ::1 50001 typ host generation 0",
    "3 1 udp 2113937151 127.0.0.1 50002 typ host generation 0",
    "4 1 udp 2113937151 192.168.1.10 abc typ host generation 0",
    "5 1 udp 2113937151 192.168.1.11 0 typ host generation 0",
    "6 1 udp 2113937151 192.168.1.12 54321 typ host generation 0",
    "7 1 udp 2113937151 2001:db8::5 54322 typ host generation 0",
  ]);
  const out = NetSdp.unpack(NetSdp.pack(sdp));
  const cands = out.match(/^a=candidate:.*$/gm);
  assert.equal(cands.length, 2, "only the two reachable candidates: " + cands.join(" | "));
  assert.match(out, /192\.168\.1\.12 54321 typ host/);
  assert.match(out, /2001:db8::5 54322 typ host/);
  assert.doesNotMatch(cands.join("\n"), /fe80|::1 |127\.0\.0\.1| 0 typ /);
  // Nothing reachable at all: nothing to pack, as before.
  assert.equal(NetSdp.pack(withCands(["1 1 udp 2113937151 fe80::2 5 typ host generation 0"])), null);
});

// ---------------------------------------------------------------------------
// unpack() applies the same candidate filter as pack() (#6632 S1)
// ---------------------------------------------------------------------------
test("unpack drops loopback, link-local v6 and port-0 candidates a hostile code carries", () => {
  const hand = (cands) => {
    const b = [1, 0, cands.length, ...new Array(32).fill(0xab), 1, 0x61, 1, 0x62];
    for (const c of cands) b.push(c.kind, ...c.addr, c.port >> 8, c.port & 0xff);
    return new Uint8Array(b);
  };
  const good = { kind: 1, addr: [8, 8, 4, 4], port: 5000 };
  const bad = [
    { kind: 1, addr: [127, 0, 0, 1], port: 5000 },
    { kind: 1, addr: [8, 8, 8, 8], port: 0 },
    { kind: 4, addr: [0xfe, 0x80, ...new Array(14).fill(0)], port: 5000 },
    { kind: 4, addr: [...new Array(15).fill(0), 1], port: 5000 },
    { kind: 1, addr: [0, 0, 0, 0], port: 5000 },               // #11622: unspecified v4
    { kind: 4, addr: new Array(16).fill(0), port: 5000 },     // #11622: unspecified v6 (::)
  ];
  const sdp = NetSdp.unpack(hand([...bad, good]));
  assert.ok(sdp, "the good candidate survives");
  const lines = sdp.split(/\r?\n/).filter((l) => l.startsWith("a=candidate:"));
  assert.deepEqual(lines.map((l) => l.split(" ").slice(4, 6).join(":")), ["8.8.4.4:5000"]);
  assert.equal(NetSdp.unpack(hand(bad)), null, "nothing usable left is refused");
});

test("normaliseSdp and candidateLines (moved from NetHandshake / lobby, #7929)", () => {
  assert.equal(NetSdp.normaliseSdp("v=0\na=x\r\n\n"), "v=0\r\na=x\r\n");
  assert.equal(NetSdp.normaliseSdp(null), "");
  const c = NetSdp.candidateLines("v=0\r\na=candidate:1 1 udp 1 1.2.3.4 5 typ host\r\na=sctp-port:5000\r\n");
  assert.deepEqual(c, ["a=candidate:1 1 udp 1 1.2.3.4 5 typ host"]);
  assert.deepEqual(NetSdp.candidateLines(undefined), []);
});

// #10163 m3: pack() caps at MAX_CANDS (8); unpack must not decode a hostile
// count of 255 into 255 candidate lines.
test("a candidate count of 255 decodes at most 8 candidates", () => {
  const head = [1, 0, 255, ...new Array(32).fill(0xab), 1, 0x61, 1, 0x62];
  const body = (n) => { const b = [...head]; for (let i = 0; i < n; i++) b.push(1, 8, 8, i >> 8, i & 0xff, 0x13, 0x88); return b; };
  const sdp = NetSdp.unpack(new Uint8Array(body(8)));
  assert.ok(sdp, "the first candidates still decode");
  const lines = sdp.split(/\r?\n/).filter((l) => l.startsWith("a=candidate:"));
  assert.equal(lines.length, 8);
  // #11329 H5: the 247 bodies past the cap are bytes unpack() never reads.
  assert.equal(NetSdp.unpack(new Uint8Array(body(255))), null, "unread candidate bytes are refused");
});

// #11329 H4: pack() spent one budget slot per LINE, so a stack listing one
// address several times pushed distinct candidates out of the eight.
test("duplicate candidate lines take one slot, so distinct ones keep theirs", () => {
  const dup = "a=candidate:1 1 udp 2113937151 192.168.1.10 5001 typ host";
  const cands = [dup, dup, dup, dup, dup, dup,
    "a=candidate:2 1 udp 2113937151 192.168.1.11 5002 typ host",
    "a=candidate:3 1 udp 2113937151 192.168.1.12 5003 typ host",
    "a=candidate:4 1 udp 1677729535 203.0.113.9 5007 typ srflx raddr 0.0.0.0 rport 0"];
  const sdp = [
    "v=0", "o=- 1 2 IN IP4 127.0.0.1", "s=-", "t=0 0",
    "m=application 9 UDP/DTLS/SCTP webrtc-datachannel",
    "c=IN IP4 0.0.0.0", "a=ice-ufrag:AbCd", "a=ice-pwd:0123456789abcdefghijklmn",
    "a=fingerprint:sha-256 " + new Array(32).fill("AB").join(":"),
    "a=setup:actpass",
  ].concat(cands).join("\r\n") + "\r\n";
  const out = NetSdp.unpack(NetSdp.pack(sdp));
  assert.ok(out, "packs and unpacks");
  const addrs = NetSdp.candidateLines(out).map((l) => l.split(" ").slice(4, 6).join(":"));
  assert.deepEqual(addrs.slice().sort(),
    ["192.168.1.10:5001", "192.168.1.11:5002", "192.168.1.12:5003", "203.0.113.9:5007"],
    "each distinct candidate once, the duplicate once");
});

// #11329 H5: unpack() stopped at the last candidate and ignored the rest, so
// two different codes decoded to one SDP.
test("trailing bytes after the struct unpack to null", () => {
  const packed = NetSdp.pack(REAL);
  assert.ok(NetSdp.unpack(packed), "the exact struct still unpacks");
  assert.equal(NetSdp.unpack(new Uint8Array([...packed, 0])), null, "one trailing 0x00");
  assert.equal(NetSdp.unpack(new Uint8Array([...packed, 1, 2, 3])), null, "trailing junk");
});

// #11622 m1: 0.0.0.0 and :: passed both filters and each took a MAX_CANDS slot
// no peer could ever reach.
test("unspecified 0.0.0.0 and :: host candidates are not packed; a real one is kept", () => {
  const sdp = REAL.replace(/^a=candidate:.*\r\n/m, [
    "1 1 udp 2113937151 0.0.0.0 50000 typ host generation 0",
    "2 1 udp 2113937151 :: 50001 typ host generation 0",
    "3 1 udp 2113937151 192.168.1.12 54321 typ host generation 0",
  ].map((l) => "a=candidate:" + l + "\r\n").join(""));
  const cands = NetSdp.unpack(NetSdp.pack(sdp)).match(/^a=candidate:.*$/gm);
  assert.equal(cands.length, 1, cands.join(" | "));
  assert.match(cands[0], /192\.168\.1\.12 54321 typ host/);
});

// #11622 m2: grp() dropped the empty tokens, so ":::" packed as "::" and
// ":1:2:3:4:5:6:7:8" as "1:2:…:8" — malformed text rewritten, not refused.
test("malformed IPv6 text with a stray colon is refused, never repackaged", () => {
  const one = (addr) => REAL.replace(/^a=candidate:.*$/m,
    "a=candidate:1 1 udp 2113937151 " + addr + " 9999 typ host generation 0");
  for (const bad of [":::", ":1:2:3:4:5:6:7:8", "1:2:3:4:5:6:7:8:", "2001:db8:::5"]) {
    assert.equal(NetSdp.pack(one(bad)), null, JSON.stringify(bad) + " must be refused");
  }
  assert.ok(NetSdp.pack(one("1:2:3:4:5:6:7:8")), "the well-formed address still packs");
  assert.ok(NetSdp.pack(one("2001:db8::")), "a trailing :: is still valid");
});

// ---------------------------------------------------------------------------
// The `.s.` short invite code (#13165 m3). Node has no RTCPeerConnection, so
// packChecked's verify() refuses and every other encodeCode test lands on
// `.z.`. A stub PC stands in for the browser's acceptance of the rebuild.
// ---------------------------------------------------------------------------
// The envelope's mode letter: "APEX1.s.<body>" → "s".
const codeMode = (code) => String(code).split(".")[1];
async function withPC(PC, fn) {
  seedLogGlobal();
  globalThis.NetSdp = NetSdp;                       // handshake.js binds NetSdp at call time
  const NetHandshake = eval(fs.readFileSync(path.join(ROOT, "js/net/handshake.js"), "utf8") + ";NetHandshake");
  const prior = globalThis.RTCPeerConnection;
  globalThis.RTCPeerConnection = PC;
  try { return await fn(NetHandshake); }
  finally { if (prior === undefined) delete globalThis.RTCPeerConnection; else globalThis.RTCPeerConnection = prior; }
}

test("a browser that accepts the rebuilt SDP gets the short .s. code, and it decodes back (#13165 m3)", async () => {
  const offered = [];
  let closed = 0;
  class AcceptingPC {
    async setRemoteDescription(desc) { offered.push(desc); }
    close() { closed++; }
  }
  await withPC(AcceptingPC, async (NetHandshake) => {
    const payload = { v: NetHandshake.MAGIC, b: 817, k: "offer", p: { team: "ferrari", driver: 0 }, s: REAL };
    const code = await NetHandshake.encodeCode(payload);
    assert.equal(code.split(".")[0], NetHandshake.MAGIC);
    assert.equal(codeMode(code), "s", "the short form");
    assert.equal(offered.length, 1, "the rebuild was handed to a probe PeerConnection");
    assert.equal(offered[0].type, "offer");
    assert.equal(field(offered[0].sdp, /^a=setup:(\S+)/m), "actpass", "probed as an offer");
    assert.equal(closed, 1, "the probe is closed");
    const zcode = await withPC(class { async setRemoteDescription() { throw new Error("x"); } close() {} },
      (H) => H.encodeCode(payload));
    assert.ok(code.length < zcode.length, `.s. (${code.length}) is shorter than .z. (${zcode.length})`);

    const back = await NetHandshake.decodeCode(code);
    assert.equal(back.ok, true);
    assert.deepEqual({ ...back.payload, s: undefined }, { ...payload, s: undefined }, "every non-SDP field survives");
    assert.equal(back.payload.s, NetSdp.unpack(NetSdp.pack(REAL)), "the SDP is the packed rebuild");
    assert.deepEqual(NetSdp.identity(back.payload.s), NetSdp.identity(REAL), "same ufrag + fingerprint");
  });
});

test("a browser that refuses the rebuilt SDP falls back to the whole-text .z. code (#13165 m3)", async () => {
  let closed = 0;
  class RejectingPC {
    async setRemoteDescription() { const e = new Error("Invalid SDP line"); e.name = "OperationError"; throw e; }
    close() { closed++; }
  }
  await withPC(RejectingPC, async (NetHandshake) => {
    const payload = { v: NetHandshake.MAGIC, b: 817, k: "offer", p: null, s: REAL };
    const code = await NetHandshake.encodeCode(payload);
    assert.equal(codeMode(code), "z", "the whole-text form");
    assert.equal(closed, 1, "the refusing probe is still closed");
    const back = await NetHandshake.decodeCode(code);
    assert.equal(back.ok, true);
    assert.deepEqual(back.payload, payload, "the verbatim SDP rides the .z. code");
  });
});
