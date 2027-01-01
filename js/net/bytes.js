/* NetBytes — the byte<->text codecs every js/net module needs, in ONE place. Four files each carried their own base64url pair or a bare btoa/atob loop (handshake, rendezvous, nostr, transport) and sdp.js its own hex/ascii helpers; one drifted (chunked vs per-char) and none was tested on its own. Loads FIRST in LAZY_NET; every reader binds lazily (NetBytes.x() at call time), so load order past that is not a hard edge. */
"use strict";

const NetBytes = (function () {
  // Chunked so a large buffer never hits the argument-count ceiling of
  // Function.prototype.apply (the per-character loop it replaces was O(n²)
  // on string concatenation for a 250 KB invite).
  function binary(bytes) {
    let s = "";
    for (let i = 0; i < bytes.length; i += 0x4000) {
      s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x4000));
    }
    return s;
  }
  function fromBinary(bin) {
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }

  const view = (bytes) => (bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes));

  // Standard alphabet, padded — what a Nostr `content` and a TURN credential
  // carry.
  const bytesToB64 = (bytes) => btoa(binary(view(bytes)));
  const b64ToBytes = (text) => fromBinary(atob(String(text || "")));

  // URL-safe, unpadded — what an invite code and a worker envelope carry.
  const bytesToB64url = (bytes) =>
    bytesToB64(bytes).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  function b64urlToBytes(text) {
    const s = String(text || "").replace(/-/g, "+").replace(/_/g, "/");
    return fromBinary(atob(s + "=".repeat((4 - (s.length % 4)) % 4)));
  }

  // Hex with any separator stripped; null on an odd digit count rather than
  // a silently truncated fingerprint.
  function hexToBytes(hex) {
    const clean = String(hex || "").replace(/[^0-9a-fA-F]/g, "");
    if (clean.length % 2) return null;
    const out = new Uint8Array(clean.length / 2);
    for (let i = 0; i < out.length; i++) out[i] = parseInt(clean.substr(i * 2, 2), 16);
    return out;
  }
  const bytesToHex = (bytes, sep) =>
    Array.from(view(bytes), (v) => v.toString(16).toUpperCase().padStart(2, "0")).join(sep || "");
  // Lowercase, no separator: the rendezvous topic / room id and the ICE-restart code (wire values; never uppercase).
  const bytesToHexLower = (bytes) => bytesToHex(bytes).toLowerCase();

  // ASCII slice — ufrag/pwd are ice-char by spec, so charCode IS the byte.
  function ascii(bytes, off, len) {
    let s = "";
    const o = off || 0, n = len != null ? len : bytes.length - o;
    for (let i = 0; i < n; i++) s += String.fromCharCode(bytes[o + i]);
    return s;
  }

  // `n` random bytes: the CSPRNG where the page has one, else Math.random (an id, never a key or a nonce).
  function randomBytes(n) {
    const out = new Uint8Array(n);
    try { if (typeof crypto !== "undefined" && crypto.getRandomValues) return crypto.getRandomValues(out); } catch (_) { /* no CSPRNG */ }
    for (let i = 0; i < n; i++) out[i] = Math.floor(Math.random() * 256);
    return out;
  }

  // fetch() that is ABORTED after `ms`, the timer covering the body read too: read(res) runs inside the window and its result is returned; a stall rejects with an AbortError.
  async function fetchBounded(url, init, ms, read) {
    const ctrl = typeof AbortController !== "undefined" ? new AbortController() : null;
    const timer = setTimeout(() => { try { if (ctrl) ctrl.abort(); } catch (e) { /* already settled */ } }, ms);
    try {
      const res = await fetch(url, Object.assign({}, init, ctrl ? { signal: ctrl.signal } : null));
      return read ? await read(res) : res;
    } finally {
      clearTimeout(timer);
    }
  }

  // THE ONE CHECK for a private relay address (#16336), saved or QR-provided; null = refused. It is a security boundary:
  // the relay gets opaque room ids and encrypted handshake payloads, so credentials, a query or a hash may not change
  // the request target (read off href: a bare ? or # leaves search/hash empty), and plain HTTP is for local development only.
  function relayUrl(raw) {
    try {
      const u = new URL(String(raw));
      const loopback = ["localhost", "127.0.0.1", "[::1]"].includes(u.hostname);
      if (u.username || u.password || /[?#]/.test(u.href) ||
          !(u.protocol === "https:" || (u.protocol === "http:" && loopback))) return null;
      return u.href.replace(/\/+$/, "");
    } catch (e) { return null; }
  }

  // Response bodies from third-party relays: cap before allocating (worker/rendezvous.js MAX_BODY).
  async function readResponseTextBounded(res, maxBytes) {
    const rawLength = res && res.headers && res.headers.get("content-length");
    if (rawLength != null && /^\d+$/.test(rawLength) && Number(rawLength) > maxBytes) {
      return { tooBig: true, text: null };
    }
    if (res && typeof res.body === "object" && res.body && typeof res.body.getReader === "function") {
      const reader = res.body.getReader();
      const chunks = [];
      let total = 0;
      try {
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          const bytes = value instanceof Uint8Array ? value : new Uint8Array(value);
          if (total + bytes.byteLength > maxBytes) {
            const room = maxBytes - total;
            if (room > 0) chunks.push(bytes.subarray(0, room));
            total = maxBytes;
            try { await reader.cancel("body too large"); } catch (_) { /* already settled */ }
            return { tooBig: true, text: null };
          }
          total += bytes.byteLength;
          chunks.push(bytes);
        }
      } finally {
        try { reader.releaseLock(); } catch (_) { /* no lock */ }
      }
      const joined = new Uint8Array(total);
      let off = 0;
      for (const c of chunks) { joined.set(c, off); off += c.byteLength; }
      return { tooBig: false, text: new TextDecoder().decode(joined) };
    }
    const text = await res.text();
    if (text.length > maxBytes) return { tooBig: true, text: null };
    return { tooBig: false, text };
  }

  // THE TYPED FAILURE every js/net call returns instead of throwing: { ok:false, error, message } plus any extra fields
  // (advisory, detail). `error` is a CODE value, so a misspelt code is an undefined property at the producer, not a
  // silent miss at a caller's `r.error === "cancelled"`.
  const CODE = Object.freeze({
    CANCELLED: "cancelled", STOPPED: "stopped", EXPIRED: "expired", UNSUPPORTED: "unsupported", NOT_SUPPORTED: "not_supported",
    NO_MODULE: "no_module", CRYPTO: "crypto", REPLY_FAILED: "reply_failed", ALL_REJECTED: "all_rejected",
    CLOCK_SKEW: "clock_skew", NO_RELAY: "no_relay", NO_DECODER: "no_decoder", DENIED: "denied", NO_CAMERA: "no_camera",
    NO_CANVAS: "no_canvas", BAD_CODE: "bad_code", RELAY_VERSION: "relay_version", NOT_CONFIGURED: "not_configured",
    NOT_FOUND: "not_found", TAKEN: "taken", RATE_LIMITED: "rate_limited", RELAY: "relay", TIMEOUT: "timeout",
    OFFLINE: "offline", CORRUPT: "corrupt", CORRUPT_CODE: "corrupt_code", NO_TRANSPORT: "no_transport",
    WRONG_OFFER: "wrong_offer", WRONG_CODE_KIND: "wrong_code_kind", ALREADY_ANSWERED: "already_answered",
    BUILD_UNKNOWN: "build_unknown", BUILD_MISMATCH: "build_mismatch", CLOSED: "closed", NO_UI: "no_ui", EMPTY: "empty",
    INVITE_FAILED: "invite_failed", ANSWER_FAILED: "answer_failed", ALREADY_ACCEPTING: "already_accepting",
    NOT_HOST: "not_host", ROOM_FULL: "room_full", ALREADY_ACTIVE: "already_active", NO_TRACK: "no_track", NO_SLOT: "no_slot",
  });
  // A failure with no message has no `message` key, as the hand-built literals it replaced (#7929 m4).
  const ERR = (error, message, extra) => Object.assign(message === undefined ? { ok: false, error } : { ok: false, error, message }, extra);

  return { bytesToB64, b64ToBytes, bytesToB64url, b64urlToBytes, hexToBytes, bytesToHex, bytesToHexLower, ascii, randomBytes, relayUrl, fetchBounded, readResponseTextBounded, CODE, ERR };
})();
Object.freeze(NetBytes);
