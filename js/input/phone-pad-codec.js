/* PhonePadCodec — the PHONE AS CONTROLLER wire format, one home.
   Samples, dash packets, edges and the pairing URL. phone-pad.js (the desktop
   session) and phone-pad-page.js (the phone DOM) both call this; neither
   copies a field. Bytes on the wire stay the arrays and objects this file
   builds. */
"use strict";

const PhonePadCodec = (function () {
  const PROTO = 1;
  const CAMERA_SAMPLE = 4;
  // CAM hold before the picker opens. input.js and mode-switch.js keep this same
  // literal: input.js is eager and this file is lazy, and the phone page does not
  // load mode-switch.js. phone-pad-codec.test.mjs asserts the three are equal.
  const CAM_MENU_HOLD_MS = 340;

  // The edges the phone may send; each is a name Input.remoteEvent knows, and
  // the two lists are one set (input.js REMOTE_EDGES; phone-pad-codec.test.mjs).
  const EVENTS = Object.freeze(["shiftUp", "shiftDown", "overtake", "boost", "aero",
    "camera", "cameraMenu", "recover", "radio", "mirror", "tearOff", "calib", "pause",
    // The menu pad (desktop: input.js REMOTE_EDGES → the gamepad's nav seam).
    "navUp", "navDown", "navLeft", "navRight", "navSelect", "navBack"]);
  // A held direction repeats like a keyboard's (OS-style delay, then rate) so a
  // long list is walked with a thumb held down, not tapped twenty times.
  const NAV_REPEAT = Object.freeze({ navUp: 1, navDown: 1, navLeft: 1, navRight: 1 });
  // A sample's `held` bits (phone → desktop): buttons that are held, not edged.
  // input.js REMOTE_HELD is evaluated before this lazy file loads; a test keeps it equal.
  const HELD = Object.freeze({ lookBack: 1 });
  // Dash flag bits (desktop → phone, the HUD packet's `flags` field).
  const DASH = Object.freeze({ boost: 1, otArmed: 2, otActive: 4, xArmed: 8, xOpen: 16,
    retired: 32, timeTrial: 64, paused: 128, redline: 256,
    // The desktop's CONTROL MODES: what the wheel should not offer. Gears on
    // AUTO have no paddles, throttle on AUTO has no GAS zone, aero on AUTO (or
    // a circuit with no zones) has no AERO button. Sent with every dash so a
    // setting changed mid-session reaches the phone within a frame.
    gearsAuto: 512, throttleAuto: 1024, aeroAuto: 2048, aeroNone: 4096,
    // The SESSION, so the LCD does not paint a race position where there is none: qualifying's
    // field is the player alone ("P1/1") and practice's rank is road order (hud.js: Q / PRAC).
    quali: 8192, practice: 16384,
    // OT switched on (#6365). otActive is only "deploying now" and drops under braking; a host
    // without this bit leaves the phone on otActive.
    otOn: 32768,
    // TEAR-OFF (#16174): the helmet view is live with a visor, and its films are spent. Only to a
    // page whose hello said `tear`: hudOf on an older page clamps flags to 16 bits, all set.
    tear: 65536, tearEmpty: 131072 });
  const FLAGS_MAX = 262143;

  const round2 = (v) => Math.round((+v || 0) * 100) / 100;
  const round3 = (v) => Math.round(v * 1000) / 1000;
  const num = (v, lo, hi) => (typeof v === "number" && isFinite(v)) ? Math.min(hi, Math.max(lo, v)) : 0;
  const CAMERA_AXES = ["moveX", "moveY", "lookX", "lookY", "lift"];
  const SURFACES = ["drive", "menu", "camera"];
  const driveFields = [PROTO, 0, null, 0, 0, 0];
  const cameraFields = [CAMERA_SAMPLE, 0, 0, 0, 0, 0, 0];

  // ── wire ──────────────────────────────────────────────────────────────────
  // STATE channel, phone → desktop: one JSON array per sample,
  // [1, seq, roll|null, thr, brk, held]. After the respective capability
  // handshake, touch steering uses [2, seq, null, thr, brk, held, steer].
  // Version 3 carries already-shaped pedals with either kind of steering.
  // Version 4 carries camera input: [4, seq, moveX, moveY, lookX, lookY, lift].
  // RESUME FENCE (#6330): to a host that advertised driveFence, a drive sample
  // also echoes the last dash hudSeq the phone painted, as an 8th field (a v1
  // sample pads its steer slot with null). The host neutralises a sample whose
  // echo predates the first drive dash it sent after Resume.
  function encodeSample(s) {
    if (s.camera) {
      cameraFields[1] = s.seq | 0;
      for (let i = 0; i < CAMERA_AXES.length; i++) cameraFields[i + 2] = round2(num(s.camera[CAMERA_AXES[i]], -1, 1));
      return JSON.stringify(cameraFields);
    }
    const roll = (typeof s.roll === "number" && isFinite(s.roll)) ? round2(s.roll) : null;
    const touch = typeof s.steer === "number" && isFinite(s.steer);
    const version = s.calibratedPedals === true ? 3 : touch ? 2 : PROTO;
    const echo = Number.isSafeInteger(s.driveEcho);
    driveFields[0] = version;
    driveFields[1] = s.seq | 0;
    driveFields[2] = touch ? null : roll;
    driveFields[3] = round2(s.thr);
    driveFields[4] = round2(s.brk);
    driveFields[5] = s.held | 0;
    let len = 6;
    // Touch steer is quantised to 3 decimals (#11840 I1), not round2: 0.001 of the full
    // strip stays finer than one strip pixel, so steering resolution is unchanged while the
    // slot drops from ~18 characters of raw double to at most 6.
    if (version !== PROTO || echo) { driveFields[6] = touch ? round3(num(s.steer, -1, 1)) : null; len = 7; }
    if (echo) { driveFields[7] = Math.max(-1, s.driveEcho); len = 8; }
    driveFields.length = len;
    return JSON.stringify(driveFields);
  }
  // `out` (optional): the object to fill, so the host's 66 Hz STATE handler
  // allocates no result per sample (#7709). Every field this decoder can write
  // is rewritten — an absent optional one to undefined — and any other field
  // the caller keeps on it (link()'s `source`) is left alone. A camera sample's
  // `camera` is a fresh object each time: Input.remoteSample keeps it.
  function decodeSample(text, out) {
    let a;
    try { a = JSON.parse(typeof text === "string" ? text : ""); } catch (e) { return null; }
    if (!Array.isArray(a)) return null;
    if (a[0] === CAMERA_SAMPLE) {
      if (a.length !== 7) return null;
      for (let i = 2; i < 7; i++) if (!Number.isFinite(a[i])) return null;
      const camera = {};
      for (let i = 0; i < CAMERA_AXES.length; i++) camera[CAMERA_AXES[i]] = num(a[i + 2], -1, 1);
      const o = out || {};
      o.seq = a[1] | 0; o.roll = null; o.thr = 0; o.brk = 0; o.held = 0; o.camera = camera;
      if (out) o.calibratedPedals = o.steer = o.driveEcho = undefined;
      return o;
    }
    // The RESUME FENCE echo is an 8th field; a v1 sample pads its steer slot with null.
    let len = a.length;
    const echo = len === 8 ? a[7] : undefined;
    if (len === 8) {
      if (!(Number.isSafeInteger(echo) && echo >= -1)) return null;
      len = a[0] === PROTO && a[6] === null ? 6 : 7;
    }
    const touch = len === 7 && Number.isFinite(a[6]), calibrated = a[0] === 3;
    const validSteering = touch ? a[2] === null : a[6] === null;
    if (!((len === 6 && a[0] === PROTO) || (len === 7 &&
        ((a[0] === 2 && touch) || (calibrated && validSteering))))) return null;
    const o = out || {};
    if (calibrated) o.calibratedPedals = true; else if (out) o.calibratedPedals = undefined;
    if (touch) o.steer = num(a[6], -1, 1); else if (out) o.steer = undefined;
    o.seq = a[1] | 0;
    o.roll = (typeof a[2] === "number" && isFinite(a[2])) ? num(a[2], -180, 180) : null;
    o.thr = num(a[3], 0, 1); o.brk = num(a[4], 0, 1); o.held = a[5] | 0;
    if (echo !== undefined) o.driveEcho = echo; else if (out) o.driveEcho = undefined;
    if (out) o.camera = undefined;
    return o;
  }
  // STATE channel, desktop → phone: the dash, ["H", gear, kmh, rpmFrac, lap,
  // laps, pos, cars, ers, flags, caution, lastLapMs, state, teamHex].
  // Negotiated extensions append grip, surface and the host's HUD sequence.
  // MPH rides in the kmh slot's thousandths as (mph + 1) / 1000 (#16099): 241 km/h shown as
  // 150 mph is 241.151. Every older page reads the slot `| 0`, so it still shows km/h; a whole
  // number means km/h. A flags bit or an 18th field would break those pages.
  function speedSlot(h) {
    const kmh = Math.round(+h.kmh || 0);
    return Number.isFinite(h.mph) ? +(Math.max(0, kmh) + (Math.round(num(h.mph, 0, 998)) + 1) / 1000).toFixed(3) : kmh;
  }
  function mphOf(slot) {
    const n = Number.isFinite(slot) && slot > 0 ? Math.round((slot % 1) * 1000) : 0;
    return n > 0 ? { mph: n - 1 } : null;
  }
  function encodeHud(h, gripFeedback, surfaces, hudSeq) {
    if (!h) return null;
    const fields = ["H", h.gear | 0, speedSlot(h), round2(h.rpm), h.lap | 0, h.laps | 0,
      h.pos | 0, h.cars | 0, round2(h.ers), h.flags | 0, h.caution | 0, Math.round(+h.lastLapMs || 0),
      String(h.state || "").slice(0, 8), /^#[0-9a-f]{6}$/i.test(h.team || "") ? h.team : ""];
    const grip = gripFeedback ? h.grip : "";
    const surface = surfaces && SURFACES.includes(h.surface) ? h.surface : "";
    if (hudSeq !== undefined) fields.push(grip || "", surface, hudSeq);
    else if (surface) fields.push(grip || "", surface);
    else if (grip) fields.push(grip);
    return JSON.stringify(fields);
  }
  // The parsed half, so the session's STATE handler parses each packet once (audit4 UB5).
  function hudOf(a) {
    if (!Array.isArray(a) || a.length < 14 || a.length > 17 || a[0] !== "H") return null;
    if (a.length === 17 && (!Number.isSafeInteger(a[16]) || a[16] < 0)) return null;
    return {
      gear: num(a[1], -1, 9) | 0, kmh: num(a[2], 0, 999) | 0, ...mphOf(a[2]), rpm: num(a[3], 0, 1),
      lap: num(a[4], 0, 999) | 0, laps: num(a[5], 0, 999) | 0, pos: num(a[6], 0, 99) | 0, cars: num(a[7], 0, 99) | 0,
      ers: num(a[8], 0, 1), flags: num(a[9], 0, FLAGS_MAX) | 0, caution: num(a[10], 0, 4) | 0,
      lastLapMs: num(a[11], 0, 3.6e6) | 0, state: String(a[12] || "").slice(0, 8),
      team: typeof a[13] === "string" && /^#[0-9a-f]{6}$/i.test(a[13]) ? a[13] : "",   // test() coerces: ["#aabbcc"] is not a colour (#7322 B4)
      ...(["spin", "slip", "lock"].includes(a[14]) ? { grip: a[14] } : {}),
      ...(SURFACES.includes(a[15]) ? { surface: a[15] } : {}),
      ...(a.length === 17 ? { hudSeq: a[16] } : {}),
    };
  }
  // EVENT channel: {t:"ev", k} phone→desktop; {t:"hap", ms} desktop→phone;
  // {t:"hi", side, haptics, steer?, ack?, id?} advertises additive capabilities.
  // `id` is the phone page's random PEER ID (hex): it rides only inside the
  // DTLS channel, so a host that saw it from the phone the player ALLOWed can
  // tell that phone's re-link from a stranger's answer to the same code.
  // Accepted sample acknowledgements use STATE ["A", seq]; older peers ignore them.
  function encodeAck(seq) { return JSON.stringify(["A", seq]); }
  // The parsed half (the STATE handler parses each packet once): the acked seq, or null.
  function ackOf(a) { return Array.isArray(a) && a[0] === "A" && Number.isInteger(a[1]) ? a[1] : null; }
  const PEER_ID_RE = /^[0-9a-f]{16,64}$/;
  // STALE EDGES (#7709). An edge carries `at`, the phone's own clock (ms) when it
  // was pressed, and the pad's hello carries `at` too. The clocks are not shared:
  // the host compares arrival minus `at` against the smallest such gap it has
  // seen (the link's base delay), so a burst a Wi-Fi stall held back on the
  // reliable channel arrives OLD and is dropped, like the phone's own queue
  // drops an edge that waited too long (padSession flush). A peer without
  // `at` is never aged.
  const EDGE_MAX_AGE_MS = 1200, NAV_MAX_AGE_MS = 250;
  const stamp = (at) => (typeof at === "number" && isFinite(at) ? { at: Math.round(at) } : null);
  function encodeEvent(k, at) { return JSON.stringify({ t: "ev", k, ...stamp(at) }); }
  // SUSPEND: the phone page is going away (pagehide: navigate, switch-away, Safari
  // unloading it), not unpairing. The next close is a wire loss the game re-hosts for.
  function encodeSuspend() { return JSON.stringify({ t: "sus" }); }
  function encodeHaptic(ms) { return JSON.stringify({ t: "hap", ms: Math.max(0, Math.min(1000, ms | 0)) }); }
  function encodeHello(side, haptics, extended, id, camera, hudOrder, driveFence, at, hidden) {
    return JSON.stringify({ t: "hi", side, p: PROTO, haptics: haptics === true, ...(extended ? { steer: true, ack: true } : {}),
      ...(camera ? { camera: CAMERA_SAMPLE } : {}),
      ...(hudOrder ? { hudOrder: true } : {}),
      ...(driveFence && { driveFence }),
      ...(extended && side === "pad" ? { grip: true, tear: true } : {}),
      ...(extended && side === "host" ? { calibratedPedals: true } : {}),
      ...(typeof id === "string" && PEER_ID_RE.test(id) ? { id } : {}),
      ...(hidden === true ? { hidden: true } : {}),
      ...stamp(at) });
  }
  // A fresh peer id: 128 random bits as lowercase hex (NetBytes binds at call time; both pages load it first).
  const makePeerId = () => NetBytes.bytesToHexLower(NetBytes.randomBytes(16));
  function decodeEvent(text) {
    let o;
    try { o = JSON.parse(typeof text === "string" ? text : ""); } catch (e) { return null; }
    if (!o || typeof o !== "object") return null;
    const at = Number.isSafeInteger(o.at) ? o.at : undefined;
    if (o.t === "ev") return EVENTS.includes(o.k) ? (at === undefined ? { t: "ev", k: o.k } : { t: "ev", k: o.k, at }) : null;
    if (o.t === "sus") return { t: "sus" };
    if (o.t === "hap") return { t: "hap", ms: Math.max(0, Math.min(1000, o.ms | 0)) };
    if (o.t === "hi") return { t: "hi", side: String(o.side || ""), p: o.p | 0, haptics: o.haptics === true, ...(o.steer === true ? { steer: true } : {}), ...(o.ack === true ? { ack: true } : {}),
      ...(o.camera === CAMERA_SAMPLE ? { camera: true } : {}),
      ...(o.hudOrder === true ? { hudOrder: true } : {}),
      ...(o.driveFence === true && { driveFence: true }),
      ...(o.grip === true ? { grip: true } : {}),
      ...(o.tear === true ? { tear: true } : {}),
      ...(o.calibratedPedals === true ? { calibratedPedals: true } : {}),
      ...(typeof o.id === "string" && PEER_ID_RE.test(o.id) ? { id: o.id } : {}),
      ...(o.hidden === true ? { hidden: true } : {}),
      ...(at !== undefined && { at }) };
    return null;
  }
  // A TeamDef colour (three 0..1 floats) as the CSS hex the phone's LCD tints with.
  function teamHex(c) {
    if (!Array.isArray(c) || c.length < 3) return "";
    const h = (v) => Math.round(num(v, 0, 1) * 255).toString(16).padStart(2, "0");
    return "#" + h(c[0]) + h(c[1]) + h(c[2]);
  }
  // mm:ss.mmm for the LAST lap readout; "" for no lap yet.
  function fmtLap(ms) {
    if (!(ms > 0)) return "";
    if (typeof Dom !== "undefined" && typeof Dom.fmtLap === "function") return Dom.fmtLap(ms / 1000, "", 3, true);
    const m = Math.floor(ms / 60000), s = (ms - m * 60000) / 1000;
    return m + ":" + (s < 10 ? "0" : "") + s.toFixed(3);
  }

  // The URL the QR carries. The code is a FRAGMENT: it never reaches a server log.
  function relayUrl(value) {
    try {
      const u = new URL(value), local = ["localhost", "127.0.0.1", "[::1]"].includes(u.hostname);
      if (u.username || u.password || u.search || u.hash || !(u.protocol === "https:" || (u.protocol === "http:" && local))) return null;
      return u.href.replace(/\/+$/, "");
    } catch (_) { return null; }
  }
  function padUrl(code, base, relay) {
    let root = base;
    if (!root) {
      try { root = location.origin + location.pathname; } catch (e) { root = ""; }
    }
    root = String(root).replace(/[^/]*$/, "");      // …/index.html → …/
    const endpoint = relay ? relayUrl(relay) : null;
    if (relay && !endpoint) throw new Error("Invalid private pairing relay URL");
    return root + "controller.html#pad=" + encodeURIComponent(code) + (endpoint ? "&relay=" + encodeURIComponent(endpoint) : "");
  }
  // Code and relay come from one part: the fragment when there is one (#12883).
  function frag(href) {
    const h = (href != null ? String(href) : location.hash) || "";
    return h.slice(Math.max(0, h.indexOf("#")));
  }
  function codeFromUrl(href) {
    try {
      const m = frag(href).match(/[#&]pad=([^&\s]+)/);
      return m ? decodeURIComponent(m[1]) : null;
    } catch (e) { return null; }
  }
  function pairingFromUrl(href) {
    const code = codeFromUrl(href);
    if (!code) return null;
    try {
      const m = frag(href).match(/(?:^#|&)relay=([^&]*)/);
      const relay = m ? relayUrl(decodeURIComponent(m[1])) : null;
      return { code, relay, invalid: !!m && !relay };
    } catch (_) { return { code, relay: null, invalid: true }; }
  }

  // WHY A PAIRING DID NOT OPEN (#7509 Ph4), pure so a table test pins it. `answered`:
  // this side applied an answer/offer pair; `ice`: the RTCPeerConnection's
  // iceConnectionState; `candidates`: NetTransport stats' { host, srflx, relay } counts
  // (no relay candidate = no TURN path, so only a shared network can carry it). Both
  // ends of the phone pad name the same cause in the same words; the reason, never
  // the room code, goes to the log.
  const PAIR_FAIL = Object.freeze({
    expired: "The game is not offering that code any more — choose MAKE NEW CODE in its phone-controller settings.",
    not_offered: "The game is not offering that code — check it, or choose MAKE NEW CODE in its phone-controller settings.",
    same_wifi: "Connected to the room but not to the game — put the phone on the same Wi-Fi as the game, then CONNECT again.",
    no_open: "Found the game but the link did not open — wait a few seconds, then tap CONNECT to try the same code again.",
  });
  function pairFailReason(s) {
    s = s || {};
    const why = s.expired ? "expired" : !s.answered ? "not_offered"
      : ["new", "checking", "disconnected", "failed"].includes(s.ice) && !((s.candidates && s.candidates.relay) > 0) ? "same_wifi"
      : "no_open";
    return { why, text: PAIR_FAIL[why] };
  }

  return {
    pairFailReason,
    PROTO, EVENTS, NAV_REPEAT, HELD, DASH, CAM_MENU_HOLD_MS, num, round2, hudOf, encodeAck, ackOf,
    encodeSample, decodeSample, encodeHud, encodeEvent, encodeHaptic, encodeHello, encodeSuspend, decodeEvent, makePeerId,
    EDGE_MAX_AGE_MS, NAV_MAX_AGE_MS,
    teamHex, fmtLap, padUrl, pairingFromUrl,
  };
})();
Object.freeze(PhonePadCodec);
