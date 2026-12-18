/* handshake-build-guard.test.mjs — #13171 m1: the build guard, reached THROUGH acceptInvite and acceptAnswer.
 *
 * checkBuild() has direct tests (net-transport.test.mjs "a build mismatch is refused…"), but until this
 * file every acceptInvite/acceptAnswer call used a matching build, so deleting the checkBuild call from
 * either path passed the suite: a stale installed PWA could pair with a friend on another build and the
 * two would race on different splines. Each case below drives the real js/net/handshake.js (with the real
 * NetSdp, NetBytes and Hash32) on a code that would otherwise PAIR — the same code with this side's build
 * is accepted — so only the guard can refuse it, and the peer connection must be left untouched.
 *
 * Break that must fail: delete `checkBuild(...)` + its return in acceptInvite, or (separately) in acceptAnswer.
 */
import test from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import { read } from "../helpers/root.mjs";
import { absSrc } from "../helpers/abs-src.mjs";

const MINE = 1700;

function boot() {
  const ctx = vm.createContext({
    console, Object, Array, String, Promise, Number, JSON, Math, URL, Error, Map, Set,
    TextEncoder, TextDecoder, Uint8Array, Blob, Response, atob, btoa, setTimeout, clearTimeout,
    DecompressionStream, CompressionStream,
    // The shell's own build stamp: localBuild() reads it before any fetch.
    document: { querySelector: (sel) => (sel === 'meta[name="apex-build"]' ? { content: String(MINE) } : null) },
    fetch: () => { throw new Error("localBuild must come from the meta stamp"); },
    Log: { info() {}, warn() {}, error() {}, debug() {} },
  });
  for (const f of ["js/core/hash32.js", "js/net/bytes.js", "js/net/sdp.js", "js/net/handshake.js"]) {
    vm.runInContext(read(f).replace(/^const\b/gm, "var"), ctx, { filename: absSrc(f) });
  }
  return vm.runInContext("NetHandshake", ctx);
}
const H = boot();

const fp = (n) => Array.from({ length: 32 }, (_, i) => ((i * n + 1) & 255).toString(16).padStart(2, "0").toUpperCase()).join(":");
const sdp = (ufrag, f, setup) => ["v=0", "m=application 9 UDP/DTLS/SCTP webrtc-datachannel",
  "a=candidate:1 1 udp 2113937151 192.168.1.10 54321 typ host", "a=ice-ufrag:" + ufrag,
  "a=ice-pwd:abcdefghijklmnopqrstuvwx", "a=fingerprint:sha-256 " + f, "a=setup:" + setup].join("\r\n") + "\r\n";
const OFFER = sdp("aaaa", fp(3), "actpass");
const ANSWER = sdp("gggg", fp(7), "active");

// Every RTCPeerConnection call is recorded: a refused code must make none.
function guestPc() {
  const calls = [];
  const pc = { iceGatheringState: "complete", localDescription: null, calls,
    async setRemoteDescription(d) { calls.push("setRemoteDescription:" + d.type); },
    async createAnswer() { calls.push("createAnswer"); return { type: "answer", sdp: ANSWER }; },
    async setLocalDescription(d) { calls.push("setLocalDescription:" + d.type); pc.localDescription = d; } };
  return pc;
}
function hostPc() {
  const calls = [];
  const pc = { signalingState: "have-local-offer", iceGatheringState: "complete", calls,
    localDescription: { type: "offer", sdp: OFFER },
    async setRemoteDescription(d) { calls.push("setRemoteDescription:" + d.type); pc.signalingState = "stable"; } };
  return pc;
}

test("localBuild() is the shell stamp the guard compares against", async () => {
  assert.equal(await H._test.localBuild(), MINE);
});

test("acceptInvite: an invite from another build is refused as build_mismatch and touches no peer connection", async () => {
  // Control: the same invite at this side's build pairs, so a refusal below is the guard's alone.
  const same = guestPc();
  const ok = await H.acceptInvite({ pc: same }, await H.encodeCode({ b: MINE, k: "offer", p: null, s: OFFER }), { team: 1 });
  assert.equal(ok.ok, true, "a matching build is accepted");
  assert.deepEqual(same.calls, ["setRemoteDescription:offer", "createAnswer", "setLocalDescription:answer"]);

  for (const theirs of [MINE + 1, MINE - 1, String(MINE + 5)]) {
    const pc = guestPc();
    const r = await H.acceptInvite({ pc }, await H.encodeCode({ b: theirs, k: "offer", p: { team: 2 }, s: OFFER }), { team: 1 });
    assert.equal(r.ok, false, `an invite stamped ${JSON.stringify(theirs)} must not pair with build ${MINE}`);
    assert.equal(r.error, "build_mismatch");
    assert.equal(r.message, H._test.checkBuild(MINE, theirs).message, "the player is told which side is stale");
    assert.equal(r.code, undefined, "no answer code is minted");
    assert.deepEqual(pc.calls, [], "no remote description, no answer: the peer connection is untouched");
  }

  // An invite with no build at all is unknown, not a match.
  const pc = guestPc();
  const r = await H.acceptInvite({ pc }, await H.encodeCode({ k: "offer", p: null, s: OFFER }), { team: 1 });
  assert.equal(r.error, "build_unknown");
  assert.deepEqual(pc.calls, []);
});

test("acceptAnswer: an answer from another build is refused as build_mismatch and applies no remote description", async () => {
  const o = H._test.offerId(OFFER);
  assert.equal(typeof o === "string" && o.length, 8, "the real NetSdp + Hash32 compute an offer id");
  const answer = (b) => H.encodeCode({ ...(b === undefined ? {} : { b }), k: "answer", p: { team: 2 }, s: ANSWER, o });

  // Control: the right offer id at this side's build pairs.
  const same = hostPc();
  assert.equal((await H.acceptAnswer({ pc: same }, await answer(MINE))).ok, true, "a matching build is accepted");
  assert.deepEqual(same.calls, ["setRemoteDescription:answer"]);

  for (const theirs of [MINE + 1, MINE - 1]) {
    const pc = hostPc();
    const r = await H.acceptAnswer({ pc }, await answer(theirs));
    assert.equal(r.ok, false, `an answer stamped ${theirs} must not pair with build ${MINE}`);
    assert.equal(r.error, "build_mismatch");
    assert.equal(r.message, H._test.checkBuild(MINE, theirs).message, "the player is told which side is stale");
    assert.equal(r.peer, undefined, "no peer is reported");
    assert.deepEqual(pc.calls, [], "the answer is never applied");
    assert.equal(pc.signalingState, "have-local-offer", "the offer is still waiting for a matching answer");
  }

  const pc = hostPc();
  assert.equal((await H.acceptAnswer({ pc }, await answer(undefined))).error, "build_unknown");
  assert.deepEqual(pc.calls, []);
});
