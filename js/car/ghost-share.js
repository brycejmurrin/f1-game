/* GhostShare: portable APXG1 ghost envelopes and one in-memory guest rival. */
"use strict";

const GhostShare = (function () {
  const MAGIC = "APXG1";
  const MAX_FRAGMENT_CHARS = 14 * 1024;
  const MAX_CODE_CHARS = 64 * 1024;
  const MAX_DECODED_BYTES = 512 * 1024;
  const MIN_SAMPLES = 8;
  const CORRUPT = Object.freeze({ ok: false, reason: "corrupt" });
  let guestSlot = null;
  const atOut = { s: 0, x: 0, done: false };

  // THE CLAIMED TIME IS THE TRACE'S OWN. validGhost checked `time > 0` and
  // nothing else, so an edited link could show any "best time" against an
  // ordinary trace. A recorded ghost ends within one sample (1/HZ) of its lap
  // time (js/car/ghost.js), and thinning keeps both ends, so the last sample
  // must sit within TIME_SLACK of the claim. The envelope also carries `h`, a
  // hash of the time AND the trace together: a link edited by hand (time or
  // samples) no longer matches it. Old links without `h` still load when
  // their time binds to the trace. Not a signature — a casual-edit guard for
  // an in-memory guest rival with no leaderboard behind it.
  const TIME_SLACK = 0.25;
  // THE SAMPLES ARE BOUNDED TOO. `h` is an unkeyed hash the sender computes, so a
  // crafted link carried any finite x or s, and the guest is drawn at
  // `smp.p + r * g.x`. The bounds are what a recorded lap can hold (ghost.js:
  // 600 s at 20 Hz). Allow 4% between declared and built circuit lengths,
  // and a generous average of 120 m/s across the lap, including thinned traces.
  const MAX_X = 60, MAX_T = 600, MAX_SAMPLES = 600 * 20, MAX_S = 60000;
  const MAX_AVG_SPEED = 120;
  function validGhost(g, def) {
    if (!g || !(g.time > 0) || !Number.isFinite(g.time)) return false;
    const { t, s, x } = g;
    if (!Array.isArray(t) || !Array.isArray(s) || !Array.isArray(x) ||
        s.length < MIN_SAMPLES || t.length !== s.length || x.length !== s.length) return false;
    if (s.length > MAX_SAMPLES || !(Math.abs(g.time - t.at(-1)) <= TIME_SLACK)) return false;
    const end = s.at(-1);
    if (end > MAX_S || end > MAX_AVG_SPEED * g.time) return false;
    const lapMeters = def?.lengthKm * 1000;
    if (lapMeters > 0 && (end - s[0] < lapMeters * 0.96 || end > lapMeters * 1.04)) return false;
    return t.every((v, i) => Number.isFinite(v) && Number.isFinite(s[i]) && Number.isFinite(x[i]) &&
      v >= 0 && v <= MAX_T && s[i] >= 0 && Math.abs(x[i]) <= MAX_X &&
      (i === 0 || (v >= t[i - 1] && s[i] >= s[i - 1])));
  }
  // Only the keys session-records writes (medal, pole, context, pace, difficulty,
  // weather) survive, and only as a short string or a finite number: the meta
  // reaches the results sheet and a stored ghost. A fresh object, so a
  // `__proto__` key in the JSON can never become this one's prototype.
  const META_KEYS = ["medal", "pole", "context", "pace", "difficulty", "weather"];
  function cleanMeta(m) {
    if (!m || typeof m !== "object" || Array.isArray(m)) return null;
    const out = {};
    for (const k of META_KEYS) {
      if (!Object.prototype.hasOwnProperty.call(m, k)) continue;
      const v = m[k];
      if ((typeof v === "string" && v.length <= 32) || (typeof v === "number" && Number.isFinite(v))) out[k] = v;
    }
    return Object.keys(out).length ? out : null;
  }
  // CONDITIONS (#6884 A3): a challenge link restages its lap's weather and time of day. Unknown values
  // drop to null (the picker's defaults), never a refusal: an older build's link stays a ghost.
  const WEATHER = ["dry", "wet", "rain", "overcast", "fog", "storm"], TOD = ["default", "dawn", "day", "dusk", "night"];
  function cleanCond(c) {
    if (!c || typeof c !== "object" || Array.isArray(c) || !WEATHER.includes(c.weather)) return null;
    return { weather: c.weather, tod: TOD.includes(c.tod) ? c.tod : "default" };
  }
  // FNV-1a (32-bit) over [track?, time, t, s, x]; legacy omits track. Hash32 is eager.
  function traceHash(g, track) {
    return Hash32.fnv1a(JSON.stringify(track ? [track, g.time, g.t, g.s, g.x] : [g.time, g.t, g.s, g.x])).toString(36);
  }

  function envelope(ghost, opts) {
    const o = opts || {};
    const track = typeof o.track === "string" && o.track ? o.track : null;
    if (!validGhost(ghost, trackDef(track))) return null;
    return {
      v: 1,
      kind: "ghost",
      track,
      context: typeof o.context === "string" && o.context ? o.context : null,
      day: typeof o.day === "string" && o.day ? o.day : null,
      cond: cleanCond(o.cond),
      time: ghost.time,
      meta: cleanMeta(ghost.meta),
      t: ghost.t,
      s: ghost.s,
      x: ghost.x,
      h: traceHash(ghost, track),
    };
  }

  const enc = () => new TextEncoder();
  const dec = () => new TextDecoder();
  function binary(bytes) {
    let out = "";
    for (let i = 0; i < bytes.length; i += 0x4000) {
      out += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x4000));
    }
    return out;
  }
  function bytesToB64url(bytes) {
    return btoa(binary(bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  }
  function b64urlToBytes(text) {
    const raw = String(text || "");
    if (!raw || !/^[A-Za-z0-9_-]+$/.test(raw)) throw new Error("bad base64url");
    const s = raw.replace(/-/g, "+").replace(/_/g, "/");
    const bin = atob(s + "=".repeat((4 - s.length % 4) % 4));
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }

  function canCompress() {
    return typeof CompressionStream === "function" && typeof DecompressionStream === "function" &&
      typeof Blob === "function" && typeof Response === "function";
  }
  async function deflate(bytes) {
    const stream = new Blob([bytes]).stream().pipeThrough(new CompressionStream("deflate-raw"));
    return new Uint8Array(await new Response(stream).arrayBuffer());
  }
  async function inflate(bytes) {
    const reader = new Blob([bytes]).stream()
      .pipeThrough(new DecompressionStream("deflate-raw")).getReader();
    const chunks = [];
    let total = 0;
    for (;;) {
      const part = await reader.read();
      if (part.done) break;
      total += part.value.byteLength;
      if (total > MAX_DECODED_BYTES) {
        await reader.cancel();
        throw new Error("inflate cap exceeded");
      }
      chunks.push(part.value);
    }
    const out = new Uint8Array(total);
    let offset = 0;
    for (const chunk of chunks) { out.set(chunk, offset); offset += chunk.byteLength; }
    return out;
  }

  function fileExport(ghost, opts) {
    const body = envelope(ghost, opts);
    if (!body) return { ok: false, reason: "invalid" };
    const track = body.track || "ghost";
    const stamp = String(body.time.toFixed(3)).replace(".", "-");
    return {
      ok: true,
      name: "apex26-" + track + "-" + stamp + ".apexghost.json",
      text: JSON.stringify(body),
      envelope: body,
    };
  }

  function shareUrl(code) {
    try { return (typeof Native !== "undefined" && Native.shareBase ? Native.shareBase() : location.origin + location.pathname) + "#ghost=" + code; }
    catch (_) { return null; }
  }

  // Every other sample, ends kept: the same thinning Ghost's store trim uses.
  function thinned(g) {
    const n = g.t.length, count = Math.max(MIN_SAMPLES, Math.ceil(n / 2));
    if (count >= n) return null;
    const idx = Array.from({ length: count }, (_, i) => Math.round(i * (n - 1) / (count - 1)));
    return { time: g.time, meta: g.meta, t: idx.map((i) => g.t[i]), s: idx.map((i) => g.s[i]), x: idx.map((i) => g.x[i]) };
  }
  const MAX_THIN = 4;   // down to 1/16 of the samples before giving up on a link
  async function encode(ghost, opts) {
    const file = fileExport(ghost, opts);   // the DOWNLOAD keeps the full trace
    if (!file.ok) return file;
    // A long lap at the recorded rate overflowed the 14 KiB link (~80-90 s of
    // lap), so Spa-length circuits could never share one. Thin the LINK's copy
    // until it fits; the replay interpolates between samples either way.
    let g = ghost;
    for (let pass = 0; pass <= MAX_THIN; pass++) {
      const text = pass === 0 ? file.text : fileExport(g, opts).text;
      const plain = enc().encode(text);
      let mode = "p", bytes = plain;
      if (canCompress()) {
        try { bytes = await deflate(plain); mode = "z"; }
        catch (_) { bytes = plain; mode = "p"; }
      }
      const body = bytesToB64url(bytes);
      if (body.length <= MAX_FRAGMENT_CHARS) {
        const code = MAGIC + "." + mode + "." + body;
        return { ok: true, code, url: shareUrl(code), bytes: bytes.byteLength, file, thinned: pass };
      }
      const next = thinned(g);
      if (!next) break;
      g = next;
    }
    return { ok: false, reason: "too-large", file };
  }

  function codeFrom(value) {
    let input = String(value || "").trim();
    if (input.startsWith(MAGIC + ".")) return input.replace(/\s+/g, "");
    const match = input.match(/(?:^|[#&])ghost=([^&]+)/);
    if (!match) return null;
    try { input = decodeURIComponent(match[1]); }
    catch (_) { return null; }
    return input.replace(/\s+/g, "");
  }

  function trackDef(id) {
    return typeof Tracks !== "undefined" && Array.isArray(Tracks.LIST) && Tracks.LIST.find(track => track?.id === id);
  }

  async function decode(value) {
    // The DOWNLOAD's own text (a pasted .apexghost.json) is a ghost too: before
    // this, the file the too-large path offered could be imported nowhere.
    const raw = String(value || "").trim();
    if (raw.startsWith("{")) {
      if (raw.length > MAX_DECODED_BYTES) return CORRUPT;
      try { return fromBody(JSON.parse(raw)); } catch (_) { return CORRUPT; }
    }
    const code = codeFrom(value);
    if (!code || code.length > MAX_CODE_CHARS) return CORRUPT;
    const parts = code.split(".");
    if (parts.length !== 3 || parts[0] !== MAGIC || (parts[1] !== "z" && parts[1] !== "p")) return CORRUPT;
    try {
      const packed = b64urlToBytes(parts[2]);
      if (parts[1] === "p" && packed.byteLength > MAX_DECODED_BYTES) return CORRUPT;
      if (parts[1] === "z" && !canCompress()) return CORRUPT;
      const bytes = parts[1] === "z" ? await inflate(packed) : packed;
      return fromBody(JSON.parse(dec().decode(bytes)));
    } catch (_) { return CORRUPT; }
  }
  function fromBody(body) {
    if (!body || body.v !== 1 || body.kind !== "ghost" || typeof body.track !== "string" || !body.track) return CORRUPT;
    const def = trackDef(body.track);
    if (!validGhost(body, def)) return CORRUPT;
    if (body.h !== undefined && body.h !== traceHash(body, body.track) &&
        body.h !== traceHash(body)) return CORRUPT;   // track-aware; legacy ok
    if (!def) return { ok: false, reason: "unknown-track" };
    const meta = cleanMeta(body.meta);
    return {
      ok: true,
      ghost: { time: body.time, t: body.t, s: body.s, x: body.x, meta: meta || undefined },
      track: body.track,
      context: typeof body.context === "string" ? body.context : null,
      day: typeof body.day === "string" ? body.day : null,
      cond: cleanCond(body.cond),
      target: body.time,   // the lap to beat
      meta,
    };
  }

  function installGuest(decoded) {
    if (!decoded || decoded.ok === false || !validGhost(decoded.ghost, trackDef(decoded.track)) ||
        typeof decoded.track !== "string") return false;
    guestSlot = {
      ghost: decoded.ghost,
      track: decoded.track,
      context: typeof decoded.context === "string" ? decoded.context : null,
      day: typeof decoded.day === "string" ? decoded.day : null,
      cond: cleanCond(decoded.cond),
      meta: cleanMeta(decoded.meta),
    };
    return true;
  }
  function clearGuest() { guestSlot = null; }
  // One-shot: RACE SETTINGS stages the link's conditions once, so a guest left over from an earlier
  // link never pins them onto later drafts on that circuit (#7063 review F1).
  function takeCond(trackId) {
    const c = hasGuest(trackId) ? guestSlot.cond : null;
    if (c) guestSlot.cond = null;
    return c;
  }
  function guest() { return guestSlot; }
  function hasGuest(trackId) {
    if (!guestSlot) return false;
    let current = trackId;
    if (current == null && typeof Ghost !== "undefined" && typeof Ghost.track === "function") current = Ghost.track();
    return current == null || current === guestSlot.track;
  }

  // Context is optional on older links. Compare only recorded values with
  // settings actually available now; the menu has no built car/layout yet.
  function contextNotice(recorded, current) {
    const unavailable = "Rival settings are unavailable to compare.";
    try {
      const parse = v => typeof v === "string" ? JSON.parse(v) : v;
      const a = parse(recorded), b = parse(current);
      if (!a || !b || typeof a !== "object" || typeof b !== "object") return unavailable;
      const stable = (v, depth = 0) => {
        if (depth > 16) throw new Error("context depth");
        return Array.isArray(v) ? v.map(x => stable(x, depth + 1)) : v && typeof v === "object"
          ? Object.fromEntries(Object.keys(v).sort().map(k => [k, stable(v[k], depth + 1)])) : v;
      };
      const groups = [
        ["weather", ["weather", "weatherPlan", "tod"]],
        ["car setup", ["car"]],
        ["driving model", ["physics", "tune", "difficulty", "tyreWear"]],
        ["controls", ["controls"]],
        ["circuit version", ["layout"]],
      ];
      const differences = [], unknown = [];
      let compared = 0;
      for (const [label, keys] of groups) {
        let missing = false, differs = false;
        for (const k of keys) {
          if (a[k] === undefined || b[k] === undefined || (k !== "weatherPlan" && (a[k] === null || b[k] === null))) {
            missing = true; continue;
          }
          compared++;
          if (JSON.stringify(stable(a[k])) !== JSON.stringify(stable(b[k]))) differs = true;
        }
        if (differs) differences.push(label);
        else if (missing) unknown.push(label);
      }
      if (!compared) return unavailable;
      const message = differences.length ? "Rival settings differ: " + differences.join(", ") + "."
        : unknown.length ? "Compared rival settings match." : "Rival settings match this session.";
      return message + (unknown.length ? " Not yet compared: " + unknown.join(", ") + "." : "");
    } catch (_) { return unavailable; }
  }

  function findFloorIndex(values, value) {
    let lo = 0, hi = values.length - 1;
    if (value <= values[0]) return 0;
    if (value >= values[hi]) return hi;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (values[mid] <= value) lo = mid; else hi = mid - 1;
    }
    return lo;
  }
  function activeGhost() { return hasGuest() ? guestSlot.ghost : null; }
  function bestTime() { const g = activeGhost(); return g ? g.time : Infinity; }
  function at(time) {
    const g = activeGhost();
    if (!g) return null;
    const n = g.t.length;
    if (time >= g.t[n - 1]) {
      atOut.s = g.s[n - 1]; atOut.x = g.x[n - 1]; atOut.done = true; return atOut;
    }
    if (time <= g.t[0]) {
      atOut.s = g.s[0]; atOut.x = g.x[0]; atOut.done = false; return atOut;
    }
    const i = findFloorIndex(g.t, time), j = Math.min(i + 1, n - 1);
    const span = g.t[j] - g.t[i];
    const f = span > 1e-6 ? Math.max(0, Math.min(1, (time - g.t[i]) / span)) : 0;
    atOut.s = g.s[i] + (g.s[j] - g.s[i]) * f;
    atOut.x = g.x[i] + (g.x[j] - g.x[i]) * f;
    atOut.done = false;
    return atOut;
  }
  function timeAt(distance) {
    const g = activeGhost();
    if (!g) return null;
    if (distance <= g.s[0]) return g.t[0];
    const n = g.s.length;
    if (distance >= g.s[n - 1]) return g.t[n - 1];
    const i = findFloorIndex(g.s, distance), j = Math.min(i + 1, n - 1);
    const span = g.s[j] - g.s[i];
    const f = span > Ghost.MIN_SAMPLE_SPAN ? Math.max(0, Math.min(1, (distance - g.s[i]) / span)) : 0;
    return g.t[i] + (g.t[j] - g.t[i]) * f;
  }

  function hashCode(hash) {
    const match = String(hash || "").match(/(?:^#|&)ghost=([^&]+)/);
    return match ? match[1] : null;
  }
  function withoutGhost(href) {
    try {
      const url = new URL(String(href));
      const kept = String(url.hash || "").replace(/^#/, "").split("&")
        .filter((part) => part && !/^ghost=/.test(part));
      url.hash = kept.join("&");
      return url.href;
    } catch (_) { return null; }
  }
  function messageFor(result) {
    if (result && result.ok) {
      const ms = Math.round((result.ghost ? result.ghost.time : 0) * 1000), m = Math.floor(ms / 60000);
      return "Rival ghost loaded — " + result.track.toUpperCase() + " · BEAT " + m + ":" + ((ms % 60000) / 1000).toFixed(3).padStart(6, "0") + ".";
    }
    if (result && result.reason === "unknown-track") return "That ghost uses a circuit this version does not know.";
    return "That ghost code is incomplete or corrupt.";
  }
  let hashGeneration = 0;
  async function consumeHash(opts) {
    const mine = ++hashGeneration;
    const raw = typeof location !== "undefined" ? hashCode(location.hash) : null;
    if (!raw) return null;
    const result = await decode(raw);
    // Decoding may outlive this link or the menu that accepted it. Preserve a
    // deferred link for the next menu visit; never clear a newer fragment.
    if (mine !== hashGeneration || hashCode(location.hash) !== raw ||
        (opts && typeof opts.valid === "function" && !opts.valid())) return null;
    if (result.ok) installGuest(result);
    try {
      const next = withoutGhost(location.href);
      if (next && typeof history !== "undefined" && history.replaceState) {
        history.replaceState(history.state, "", next);
      }
    } catch (_) { /* the guest still works if history is unavailable */ }
    const notify = opts && opts.notify;
    if (typeof notify === "function") notify(messageFor(result), result);
    return result;
  }

  return {
    encode, decode, fileExport, installGuest, clearGuest, guest, hasGuest,
    bestTime, at, timeAt, consumeHash, contextNotice, takeCond,
  };
})();
Object.freeze(GhostShare);
if (typeof module !== "undefined" && module.exports) module.exports = GhostShare;
