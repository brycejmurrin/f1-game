/* PhonePad — PHONE AS CONTROLLER: a phone on the sofa steers the game on the
   screen by tilting, over the multiplayer wire, and shows a steering-wheel
   dash fed live from the race.

   WHY NOT BLUETOOTH. A web page can only ever be the CENTRAL end of Web
   Bluetooth (Chrome, desktop): it connects to a peripheral that advertises.
   No phone browser can advertise, act as a GATT peripheral or present itself
   as an HID gamepad — that needs a native app on the phone. So the pairing
   that IS available to a static site is the one VS FRIEND already ships: a
   WebRTC DataChannel, signalled through an eight-letter room code on the public
   Nostr relays (js/net/rendezvous.js → js/net/nostr.js). On one Wi-Fi the
   channel goes phone→router→laptop with a few ms of latency; across networks
   it still connects (STUN/TURN, js/net/transport.js). Both ends need internet
   for the ten seconds the handshake takes; the game itself never sees a server.

   THREE FILES, ONE WIRE. PhonePadCodec owns the bytes. This file is the
   desktop session: host() mints the room and link() feeds Input.remoteSample()
   the same tilt pipeline the local sensor uses. PhonePadPage is the phone
   DOM (controller.html). link()/padSession() leave signalling out so
   tests/unit/phone-pad.test.mjs drives both over NetTransport.loopback(). */
"use strict";


const PhonePad = (function () {
  const {
    PROTO, EVENTS, NAV_REPEAT, hudOf, encodeAck, ackOf,
    encodeSample, decodeSample, encodeHud, encodeEvent, encodeHaptic, encodeHello, encodeSuspend, decodeEvent,
    teamHex, padUrl, EDGE_MAX_AGE_MS, NAV_MAX_AGE_MS, pairFailReason,
  } = PhonePadCodec;
  const { HELD, DASH, paintHud, pad } = PhonePadPage;
  const HEARTBEAT_MS = 100;        // a sample at least this often, moving or not
  const MIN_SAMPLE_GAP_MS = 15;    // and at most ~66 Hz — the sensor's own rate
  const HUD_MS = 66;               // the dash refreshes ~15 Hz, like the game's own HUD tick
  const FRESH_PAIR_MS = 5 * 60000; // a code this screen minted admits its first phone without ALLOW this long
  const ASK_MS = 20000;            // an unanswered ALLOW card is a REJECT after this long (#6621)
  const RELINK_STRIKES = 3;        // REJECTs a re-link absorbs before the code is given up (#6621)
  // The host ages a menu move against one-way delay, which Wi-Fi power save jitters
  // by a few hundred ms: double the phone's own queue limit, so a single press is not lost.
  const HOST_NAV_MAX_AGE_MS = 2 * NAV_MAX_AGE_MS;
  const CLOCK_DRIFT = 2e-4;        // the base delay creeps up this much per ms: 10x a phone crystal's drift
  // An answered pairing whose channel has not opened by now is given up and the SAME code
  // offered again (#7509 D1 A). Between the page's own 15 s and the lobby's 60 s (NetHandshake.awaitOpen).
  const HOST_OPEN_MS = 20000;
  const GAP_MS = [100, 300];       // sample gaps counted in stats(): one heartbeat missed, three missed

  // ── desktop: the focus ring the phone moves ──────────────────────────────
  // The D-pad reaches MenuNav as SYNTHETIC arrow keys, and whether the browser
  // DRAWS the focus it moves is its own heuristic: Safari shows no
  // :focus-visible for a scripted focus after a touch or a click, and no
  // browser paints :focus while its window is not the focused one — which is
  // exactly the sofa case, the player's hands on the phone and not on the
  // game's screen. Focus moved, SELECT clicked the right thing, and nothing on
  // screen said where it was. So the phone's focus wears a class of its own
  // (.pad-ring, css/responsive.css) from the first phone nav until a real
  // pointer or key on the desktop takes over. A focusout that leaves focus
  // where it was is the WINDOW blurring, not focus moving, and keeps the ring.
  function ringer(doc) {
    if (!doc || typeof doc.addEventListener !== "function") return null;
    let el = null, phone = false;
    const set = (n) => {
      if (el === n) return;
      if (el && el.classList) el.classList.remove("pad-ring");
      el = n && n !== doc.body && n !== doc.documentElement && n.classList ? n : null;
      if (el) el.classList.add("pad-ring");
    };
    const onIn = (e) => { if (phone) set(e.target); };
    const onOut = (e) => {
      if (e.target !== el) return;
      setTimeout(() => { if (el && doc.activeElement !== el) set(null); }, 0);
    };
    const local = (e) => { if (e.isTrusted === false) return; phone = false; set(null); };
    doc.addEventListener("focusin", onIn, true);
    doc.addEventListener("focusout", onOut, true);
    doc.addEventListener("pointerdown", local, true);
    doc.addEventListener("keydown", local, true);
    return {
      arm() { phone = true; },
      sync() { if (phone) set(doc.activeElement); },
      stop() {
        set(null);
        doc.removeEventListener("focusin", onIn, true);
        doc.removeEventListener("focusout", onOut, true);
        doc.removeEventListener("pointerdown", local, true);
        doc.removeEventListener("keydown", local, true);
      },
    };
  }

  // ── desktop: the transport-level half ────────────────────────────────────
  // Wires an OPEN (or opening) transport to Input and streams the dash back.
  // `opts.input`, `opts.now` and `opts.pump: false` are the test seams;
  // `opts.hud` is a sampler returning the dash fields (null = nothing to show).
  function link(transport, opts) {
    opts = opts || {};
    const input = opts.input || (typeof Input !== "undefined" ? Input : null);
    if (!transport || !input) return null;
    const T = NetTransport;
    // A clock on every pump: the rtc transport ignores it, loopback (the test
    // wire) schedules by it, and an undefined `now` there delivers nothing.
    const now = opts.now || (() => (typeof performance !== "undefined" ? performance.now() : Date.now()));
    let lastSeq = -1, ackAt = -1e9, peerAck = false, peerGrip = false, peerCamera = false, helloPending = false;
    let peerHudOrder = false, hudSeq = 0;
    // RESUME FENCE (#6330). A drive sample still in flight across Resume must
    // not drive: driveFromSeq is the first drive dash sent for the current
    // Input drive generation (null = none yet), and a sample echoing an older
    // dash is handed to Input as driveFenced. Peers without the echo keep the
    // old behaviour (an in-flight legacy sample can still land after Resume).
    // Armed by the first dash that names a surface: no dash, no Resume to fence.
    let fenceSeq, fenceGen, fenced = 0;   // fenceSeq: undefined = unarmed, null = no drive dash yet
    const hostHello = encodeHello("host", false, true, undefined, true, false, true);
    let samples = 0, events = 0, stale = 0, junk = 0, huds = 0, expired = 0;
    // SAMPLE GAPS (#7509 Ph5): host-arrival spacing of accepted samples, the measurement
    // a softer silence release would need before anyone tunes REMOTE_STALE_MS.
    let lastSampleAt = -1, gapMaxMs = 0, gapsOver100 = 0, gapsOver300 = 0;
    let closed = false, protoWarned = false;
    // One sample object per link, refilled by decodeSample (#7709): Input.remoteSample
    // reads it and keeps none of it but a camera sample's fresh `camera`.
    const sampleIn = { source: "phone", driveFenced: false };
    // STALE EDGES (#7709): the smallest arrival-minus-`at` seen is the base delay;
    // an edge's age is how far it arrived behind that (PhonePadCodec EDGE_MAX_AGE_MS).
    let baseDelay = Infinity, baseAt = 0;
    function edgeAge(at) {
      const t = now(), gap = t - at;
      if (baseDelay !== Infinity) baseDelay += (t - baseAt) * CLOCK_DRIFT;
      baseAt = t;
      if (gap < baseDelay) baseDelay = gap;
      return gap - baseDelay;
    }
    let raf = 0;
    let hudAt = -1e9;
    const ring = ringer(opts.doc !== undefined ? opts.doc : (typeof document !== "undefined" ? document : null));
    input.setRemoteHaptics(null);  // clear the previous peer before any hello can arrive

    // ADMISSION. With `opts.admit(peer, whenId)` the link is open but DEAF until
    // the game says yes: samples, edges, acks, haptics and the dash all wait.
    // `peer` is { fp, id }: fp = the DTLS fingerprint of the answer we applied
    // (fresh per RTCPeerConnection, so it names this connection only), id =
    // the phone page's peer id from its hello, which survives a re-dial.
    // whenId(ms) resolves with the id once the hello lands, or null after ms.
    let admitted = typeof opts.admit !== "function", gated = 0, rejectWhy = null;
    // `suspended` is never cleared: the page sends "sus" from pagehide and closes the link
    // right after (PhonePadPage pageHide), so a suspended link carries no more samples.
    let helloSeen = false, peerId = null, hapticsOn = false, suspended = false;
    const idWaiters = [];
    const peer = { fp: remoteFingerprint(transport), get id() { return peerId; } };
    const whenId = (ms) => (helloSeen || closed ? Promise.resolve(peerId) : new Promise((res) => {
      const t = setTimeout(() => res(peerId), ms);
      idWaiters.push((v) => { clearTimeout(t); res(v); });
    }));
    const applyHaptics = () => input.setRemoteHaptics(hapticsOn ? (ms) => transport.send(T.EVENT, encodeHaptic(ms)) : null);
    let deciding = false;
    function decide() {
      if (admitted || deciding || closed) return;
      deciding = true;
      let verdict;
      try { verdict = opts.admit(peer, whenId); } catch (e) { verdict = false; }
      Promise.resolve(verdict).then((ok) => ok === true, () => false).then((ok) => {
        deciding = false;
        if (closed) return;
        if (!ok) { rejectWhy = "rejected"; try { transport.close(); } catch (e) { /* already closed */ } onClose("rejected"); return; }
        admitted = true;
        applyHaptics();
        if (opts.onAdmitted) { try { opts.onAdmitted(peer); } catch (e) { /* caller's problem */ } }
      });
    }

    transport.onMessage((channel, data) => {
      if (closed) return;
      if (channel === T.STATE) {
        const s = decodeSample(data, sampleIn);
        if (!s || (s.camera && !peerCamera)) { junk++; return; }
        s.driveFenced = false;
        if (!admitted) { gated++; return; }
        // Unordered channel: an older sample after a newer one is thrown away,
        // never applied — it would steer the car back where the phone was.
        if (s.seq <= lastSeq && lastSeq - s.seq < 30000) { stale++; return; }
        // A sample still in flight on the unordered channel when the page said it is going
        // away must not re-press the pedals the "sus" below released.
        if (suspended) { stale++; return; }
        lastSeq = s.seq;
        samples++;
        const at = now();
        if (lastSampleAt >= 0) {
          const gap = at - lastSampleAt;
          if (gap > gapMaxMs) gapMaxMs = gap;
          if (gap > GAP_MS[0]) gapsOver100++;
          if (gap > GAP_MS[1]) gapsOver300++;
        }
        lastSampleAt = at;
        if (fenceSeq !== undefined && !s.camera && s.driveEcho !== undefined &&
            (fenceSeq === null || fenceGen !== input.remoteDriveGeneration?.() || s.driveEcho < fenceSeq)) { s.driveFenced = true; fenced++; }
        const accepted = input.remoteSample(s);
        if (accepted !== false && peerAck && now() - ackAt >= HEARTBEAT_MS) { ackAt = now(); transport.send(T.STATE, encodeAck(s.seq)); }
        return;
      }
      const ev = decodeEvent(data);
      if (!ev) { junk++; return; }
      // A stamped hello seeds the base delay before any edge, and RE-seeds it: a page
      // that reloaded restarts its clock, and the old base would age every edge.
      if (ev.at !== undefined && ev.t === "hi") { baseDelay = Infinity; edgeAge(ev.at); }
      if (ev.t === "hi" && ev.side === "pad" && ev.p === PROTO) {
        peerAck = !!ev.ack; peerGrip = !!ev.grip; peerCamera = !!ev.camera;
        peerHudOrder = !!ev.hudOrder;
        helloPending = !transport.send(T.EVENT, hostHello);
        hapticsOn = !!ev.haptics;
        if (admitted) applyHaptics();
        // The FIRST hello names the peer; a later one cannot rename it mid-link.
        if (!helloSeen) { helloSeen = true; peerId = ev.id || null; for (const w of idWaiters.splice(0)) w(peerId); }
      }
      if (ev.t === "hi" && ev.side === "pad" && ev.p !== PROTO && !protoWarned) {
        protoWarned = true;   // one line per link, however often the page repeats its hello
        Log.warn("input", "phone pad: the phone speaks pad protocol " + ev.p + ", this game " + PROTO + " — reload both pages");
      }
      // The page is going away: its close is not a goodbye, and the controls are released on
      // THIS tick (#7509 D2 A), not after REMOTE_STALE_MS of silence. The link stays open.
      if (ev.t === "sus") { suspended = true; if (admitted) input.remoteLost("phone"); return; }
      if (ev.t === "ev" && !admitted) { gated++; return; }
      if (ev.t === "ev") {
        if (ev.at !== undefined && edgeAge(ev.at) > (NAV_REPEAT[ev.k] ? HOST_NAV_MAX_AGE_MS : EDGE_MAX_AGE_MS)) { expired++; return; }
        events++;
        const nav = ev.k.startsWith("nav") && ring;
        if (nav) ring.arm();
        input.remoteEvent(ev.k);
        if (nav) ring.sync();
      }
    });
    const onClose = (why) => {
      if (closed) return;
      closed = true;
      if (rejectWhy) why = rejectWhy;
      else if (suspended && why === "peer") why = "suspend";   // host() re-links on any reason but "peer"
      for (const w of idWaiters.splice(0)) w(peerId);
      if (ring) ring.stop();
      if (raf) { try { cancelAnimationFrame(raf); } catch (e) { /* no rAF here */ } raf = 0; }
      input.remoteLost("phone");
      input.setRemoteHaptics(null);
      if (opts.onClose) { try { opts.onClose(why); } catch (e) { /* caller's problem */ } }
    };
    transport.onClose(onClose);
    // An endpoint that closed before link() saw it emits no close any more: report it now,
    // so the caller's onClose still runs (#7509 Ph2) instead of waiting on a dead wire.
    if (transport.status === "closed") onClose("closed");

    const armed = () => {
      if (closed) return;
      helloPending = !transport.send(T.EVENT, hostHello);
      if (!peer.fp) peer.fp = remoteFingerprint(transport);
      if (opts.onOpen) { try { opts.onOpen(); } catch (e) { /* caller's problem */ } }
      decide();
    };
    if (transport.status === "open") armed(); else transport.onOpen(armed);

    // The dash: sampled and sent from the same pump, ~15 Hz, unreliable — a
    // dropped frame is replaced 66 ms later, so nothing is worth a retransmit.
    function sendHud(t) {
      if (!opts.hud || !admitted || transport.status !== "open" || t - hudAt < HUD_MS) return;
      hudAt = t;
      let h = null;
      try { h = opts.hud(); } catch (e) { h = null; }
      // A non-drive dash (Pause, a menu, camera) closes the fence; the first
      // drive dash of a new Input drive generation opens it at its own sequence.
      const gen = input.remoteDriveGeneration?.();
      if (peerHudOrder && h?.surface) {
        if (h.surface !== "drive") fenceSeq = null;
        else if (fenceSeq == null || fenceGen !== gen) { fenceSeq = hudSeq; fenceGen = gen; }
      }
      const text = encodeHud(h, peerGrip, peerCamera, peerHudOrder ? hudSeq++ : undefined);
      if (text && transport.send(T.STATE, text)) huds++;
    }
    // Samples land in the transport's inbox and reach Input only on pump(): once
    // a frame, ahead of the game loop's own Input.poll(). The frame loop is not
    // this module's to edit (js/game.js is ratcheted), so an rAF of its own
    // does the pumping; a test pumps by hand with pump: false.
    const pump = () => { const t = now(); const n = transport.pump(t); if (helloPending) helloPending = !transport.send(T.EVENT, hostHello); sendHud(t); return n; };
    if (opts.pump !== false && typeof requestAnimationFrame === "function") {
      const tick = () => { if (closed) return; pump(); raf = requestAnimationFrame(tick); };
      raf = requestAnimationFrame(tick);
      // window rAF is not delivered inside an immersive XR session (xr-boot.js)
      // nor in a hidden tab: a slow timer keeps the inbox draining there.
      // pump() is idempotent, so the extra call beside a live rAF is cheap.
      if (typeof setInterval === "function") {
        const iv = setInterval(() => { if (closed) { clearInterval(iv); return; } pump(); }, 50);
      }
    }
    return {
      pump,
      close() { try { transport.close(); } catch (e) { /* already closed */ } onClose(); },
      stats: () => ({ samples, events, stale, junk, huds, lastSeq, gated, admitted, fenced, expired, suspended,
        gapMaxMs, gapsOver100, gapsOver300, open: !closed && transport.status === "open" }),
    };
  }

  // The DTLS fingerprint of the description the far end made (NetSdp.fingerprint:
  // lower-case hex), or null for a transport with no RTCPeerConnection (loopback).
  function remoteFingerprint(transport) {
    try {
      const pc = transport && transport.pc;
      const d = pc && (pc.currentRemoteDescription || pc.remoteDescription);
      return d && d.sdp && typeof NetSdp !== "undefined" && NetSdp.fingerprint ? NetSdp.fingerprint(d.sdp) : null;
    } catch (e) { return null; }
  }

  // ── desktop: ALLOW / REJECT on the game's own screen ─────────────────────
  // Built here (js/input), not in the shell: it exists only while a phone is
  // waiting. Touch-sized (48 px buttons) and short enough for 844×390. Only a
  // TRUSTED click counts — the phone's own SELECT is a synthetic click, and
  // the link is deaf while this is up anyway. Returns { result, dismiss }.
  // IN THE TOP LAYER: Settings and the pause menu are modal <dialog>s (js/ui/modal.js
  // showModal()), so a card appended to <body> sat UNDER them, inert, until they
  // closed: a phone paired from Settings › CONTROLS stayed dead until the player went
  // back to the title. The card is its own <dialog>, shown modal, so it opens over
  // whatever screen is up. Escape does not answer it (only the two buttons do).
  function askOnScreen(doc, text) {
    if (!doc || !doc.body || typeof doc.createElement !== "function") return { result: Promise.resolve(false), dismiss() {} };
    let settle = null, done = false;
    const result = new Promise((r) => { settle = r; });
    const mk = (tag, style, txt) => {
      const n = doc.createElement(tag);
      if (n.style) Object.assign(n.style, style || {});
      if (txt != null) n.textContent = txt;
      return n;
    };
    const box = mk("dialog", { position: "fixed", left: "0", top: "0", right: "0", bottom: "0", zIndex: "2147483000",
      display: "flex", alignItems: "center", justifyContent: "center", padding: "12px", boxSizing: "border-box",
      background: "rgba(0,0,0,0.6)", margin: "0", border: "0", width: "100%", height: "100%", maxWidth: "none", maxHeight: "none", color: "inherit" });
    box.id = "phonepad-confirm";
    box.setAttribute("role", "alertdialog");
    box.setAttribute("aria-modal", "true");
    box.setAttribute("aria-labelledby", "phonepad-confirm-h");
    const card = mk("div", { background: "#15171c", color: "#fff", border: "2px solid #fff", borderRadius: "12px",
      padding: "14px 18px", maxWidth: "440px", maxHeight: "100%", overflow: "auto", boxSizing: "border-box",
      textAlign: "center", font: "600 16px/1.35 system-ui, sans-serif" });
    const h = mk("div", { font: "800 20px/1.2 system-ui, sans-serif", margin: "0 0 6px" }, "Phone connected");
    h.id = "phonepad-confirm-h";
    const p = mk("div", { margin: "0 0 12px" }, text);
    const row = mk("div", { display: "flex", gap: "12px", justifyContent: "center", flexWrap: "wrap" });
    const finish = (ok) => {
      if (done) return;
      done = true;
      try { if (typeof box.close === "function" && box.open) box.close(); } catch (e) { /* not in the top layer */ }
      try { if (box.parentNode) box.parentNode.removeChild(box); } catch (e) { /* already gone */ }
      settle(ok === true);
    };
    const button = (label, ok, bg) => {
      const b = mk("button", { minWidth: "132px", minHeight: "48px", padding: "10px 18px", borderRadius: "10px",
        border: "2px solid #fff", background: bg, color: "#fff", font: "800 18px system-ui, sans-serif",
        touchAction: "manipulation", cursor: "pointer" }, label);
      b.type = "button";
      b.setAttribute("data-phonepad", ok ? "allow" : "reject");
      b.addEventListener("click", (e) => { if (e && e.isTrusted === false) return; finish(ok); });
      return b;
    };
    row.appendChild(button("ALLOW", true, "#1d7a3a"));
    row.appendChild(button("REJECT", false, "#8a1c1c"));
    card.appendChild(h); card.appendChild(p); card.appendChild(row);
    box.appendChild(card);
    box.addEventListener("cancel", (e) => { if (e && e.preventDefault) e.preventDefault(); });
    doc.body.appendChild(box);
    // RAISED AGAIN after a tick: asking() pauses a solo race first, and js/ui/modal.js shows the
    // pause menu modal from a MutationObserver, i.e. AFTER this call, over the card. Re-opening a
    // modal dialog puts it back on top (the clean-room audit's fix 62 found the same order).
    const raise = () => {
      if (done || typeof box.showModal !== "function") return;
      try { if (box.open) box.close(); box.showModal(); } catch (e) { /* not connected: the fixed card still covers */ }
    };
    raise();
    if (typeof setTimeout === "function") setTimeout(raise, 0);
    return { result, dismiss: () => finish(false) };
  }

  // ── desktop: the whole pairing flow, with signalling ─────────────────────
  // ui: { say(text, isError), qr(url, code) — null hides it, linked(), lost(),
  //       asking() — the ALLOW / REJECT card is about to cover the screen,
  //       relinking() — a linked phone dropped and the room is open again for it,
  //       hud() — the dash sampler handed to link() }.
  // Returns the controller: cancel(), state().
  function host(ui, deps) {
    ui = ui || {};
    deps = Object.assign({
      rtc: (o) => NetTransport.rtc(o),
      prefetchIce: () => NetTransport.prefetchIce(),
      createInvite: (t, p) => NetHandshake.createInvite(t, p),
      acceptAnswer: (t, c) => NetHandshake.acceptAnswer(t, c),
      hostRoom: (o) => NetRendezvous.hostRoom(o),
      usingPrivateRelay: () => typeof NetRendezvous !== "undefined" && NetRendezvous.usingPrivateRelay(),
      relayUrl: () => NetRendezvous.baseUrl(),
      swap: (o) => NetRendezvous.swap(o),
      makeCode: () => NetRendezvous.makeCode(),
      // ALLOW / REJECT on the game screen: { result: Promise<boolean>, dismiss() }.
      confirm: (text) => askOnScreen(typeof document !== "undefined" ? document : null, text),
      // Resolves when the answered transport opens, closes or misses openMs (NetHandshake.awaitOpen).
      awaitOpen: (t, o) => NetHandshake.awaitOpen(t, o),
      now: () => Date.now(),
      freshMs: FRESH_PAIR_MS,
      askMs: ASK_MS,
      openMs: HOST_OPEN_MS,
    }, deps || {});
    const say = (t, bad) => { if (ui.say) { try { ui.say(t, !!bad); } catch (e) { /* ui's problem */ } } };
    const qr = (url, code) => { if (ui.qr) { try { ui.qr(url, code); } catch (e) { /* ui's problem */ } } };
    let phase = "idle";          // idle | preparing | waiting | connecting | linked | lost | cancelled | failed
    let transport = null, room = null, active = null;
    let token = { cancelled: false };
    let code = null;
    // RE-LINK (R3-PHONE-3): a linked phone whose WIRE died (a lock, a call, a dead
    // signal, the phone's page going away: "suspend" — any close but the phone's own "peer" goodbye) gets the SAME code
    // hosted again for the room's own lifetime (nostr HOST_TIMEOUT_MS), and the
    // phone dials it again by itself. A private relay's one mailbox is not reusable.
    let relink = false, roomTiming = null;
    // RE-OFFER (#7509 D1 A): an answered phone whose channel never opened (a slow or
    // blocked network) is given up after openMs and the SAME code is hosted again on a
    // fresh transport, so the phone's next try is accepted with no new code to scan.
    let reoffer = false, reoffers = 0;
    // WHO MAY STEER. Anyone holding the room code can answer it (and the code is
    // hosted again after a drop), so a phone is admitted only once the player
    // taps ALLOW on THIS screen, bar the fresh-code case below. `trusted` is the admitted peer ({ fp, id }, id
    // read live: the hello may land after ALLOW); a re-link is let straight back
    // in only when it is that same peer, anything else asks again.
    // A PAIRING THIS SCREEN STARTED (Bryce's decision B on #5959, 2026-11-20): the FIRST phone to
    // answer a code this desktop minted, within freshMs of minting it, steers with no ALLOW: the
    // player just pressed the button and is holding the phone. Everything else still asks: a
    // re-hosted code (a re-link) answered by another peer, or a code older than the window.
    let trusted = null, asking = null, mintedAt = 0;
    let strikes = 0;              // REJECTs (or ALLOW timeouts) since the trusted phone last linked
    const HELLO_WAIT_MS = 1500;   // how long a re-link waits for the phone to name itself
    const samePeer = (p) => !!trusted && ((!!trusted.id && p.id === trusted.id) || (!!trusted.fp && p.fp === trusted.fp));
    async function admit(p, whenId) {
      if (trusted) {
        if (trusted.id && !p.id) await whenId(HELLO_WAIT_MS);
        if (samePeer(p)) { Log.info("input", "phone pad re-link: same phone"); return true; }
      }
      if (phase !== "connecting") return false;
      if (!trusted && !relink && mintedAt && deps.now() - mintedAt <= deps.freshMs) {
        Log.info("input", "phone pad: first phone on a fresh code, admitted without ALLOW");
        return true;
      }
      phase = "confirming";
      say("A phone connected — tap ALLOW on this screen to let it steer, or REJECT.");
      let c = null;
      // The card is full-screen and sits over the HUD pedals: the shell pauses a running solo race
      // first (ui.asking), so the field cannot drive away while the player reads it.
      if (ui.asking) { try { ui.asking(); } catch (e) { /* ui's problem */ } }
      try { c = deps.confirm("A phone joined with this game's room code. Let it steer this game?"); } catch (e) { c = null; }
      asking = c && typeof c.dismiss === "function" ? c : null;
      // #6621: the card times out as a REJECT, so a stranger cannot hold the one slot (and a paused race) forever.
      let timer = null;
      const timedOut = new Promise((r) => {
        if (!(deps.askMs > 0) || typeof setTimeout !== "function") return;
        timer = setTimeout(() => r("timeout"), deps.askMs);
        if (timer && typeof timer.unref === "function") timer.unref();
      });
      let ok = false;
      try {
        const v = await Promise.race([c && c.result !== undefined ? c.result : c, timedOut]);
        if (v === "timeout") { Log.info("input", "phone pad: ALLOW card timed out — treated as REJECT"); dismissAsk(); }
        else ok = v === true;
      } catch (e) { ok = false; }
      if (timer !== null) clearTimeout(timer);
      asking = null;
      return ok && phase === "confirming";
    }
    function dismissAsk() { const a = asking; asking = null; if (a) { try { a.dismiss(); } catch (e) { /* ui's problem */ } } }
    const recoveryState = () => ({ phase, reconnecting: relink && ["preparing", "waiting", "connecting"].includes(phase), publicRelay: !deps.usingPrivateRelay(),
      startedAt: roomTiming ? roomTiming.startedAt : null, deadlineAt: roomTiming ? roomTiming.deadlineAt : null });
    function recoveryChanged() { if (ui.recovery) { try { ui.recovery(recoveryState()); } catch (e) { /* ui's problem */ } } }
    // A failed pairing takes its dead QR down and releases the pending
    // transport; the page's button stops reading STOP PAIRING (#2198).
    function failed(msg) {
      phase = "failed"; roomTiming = null; recoveryChanged(); say(msg, true);
      dropRoom();
      if (!active && transport) { try { transport.close(); } catch (e) { /* never opened */ } }
      transport = null;
      qr(null, null);
      if (relink) { relink = false; Log.info("input", "phone pad re-link gave up"); if (ui.lost) { try { ui.lost(); } catch (e) { /* ui's problem */ } } }
      else if (ui.failed) { try { ui.failed(); } catch (e) { /* ui's problem */ } }
    }

    function dropRoom() {
      token.cancelled = true;
      if (room && room.stop) { try { room.stop(); } catch (e) { /* already stopped */ } }
      room = null; roomTiming = null; recoveryChanged();
    }
    function cancel() {
      if (phase === "cancelled") return;
      phase = "cancelled";
      dismissAsk();
      dropRoom();
      if (active) { active.close(); active = null; }
      else if (transport) { try { transport.close(); } catch (e) { /* already closed */ } }
      transport = null;
      qr(null, null);
      Log.info("input", "phone pad cancelled");
    }

    const open = async () => {
      try {
        phase = "preparing";
        token = { cancelled: false };
        say(relink ? "Phone link lost — waiting for it to reconnect…" : reoffer ? "The phone did not connect — offering the same code again…" : "Preparing… (this can take a few seconds)");
        await deps.prefetchIce();
        if (phase !== "preparing") return;
        transport = deps.rtc({ role: "host", name: "pad" });
        if (!transport) { failed("WebRTC is unavailable in this browser."); return; }
        const invite = await deps.createInvite(transport, { pad: PROTO });
        if (phase !== "preparing") return;
        if (!invite.ok) { failed(invite.message || "Could not prepare the pairing."); return; }
        if (!relink && !reoffer) { code = deps.makeCode(); mintedAt = deps.now(); }
        reoffer = false;
        const url = padUrl(code, null, deps.usingPrivateRelay() ? deps.relayUrl() : null);
        phase = "waiting";
        qr(url, code);
        say("Scan the code with your phone's camera, or open the link and type the room code.");
        let accepted = false;
        const roomOptions = {
          code, mine: invite.code, token,
          onTick: () => { recoveryChanged(); if (phase === "waiting") say(relink ? "Phone link lost — reconnecting. Use MAKE NEW CODE if needed." : "Waiting for your phone… (room code " + code + ")"); },
          onFail: (r) => {
            if (!r || r.error === "cancelled" || r.error === "stopped" || !["waiting", "connecting"].includes(phase)) return;
            if (r.advisory) { say(r.message, true); return; }
            // nostr's expiry copy is VS FRIEND's ("Check the letters…").
            failed(r.error === "expired" ? "The code expired — press STEER THIS GAME WITH A PHONE for a new one."
              : r.message || "The room service went away — try again.");
          },
          mintOffer: async () => null,     // one phone; a second scan gets nothing
          onJoiner: async (_who, answer) => {
            if (accepted || phase !== "waiting") return;
            accepted = true;
            phase = "connecting";
            say("Phone found — connecting…");
            const acc = await deps.acceptAnswer(transport, answer);
            if (phase !== "connecting") return;
            if (!acc.ok) {
              // A re-link's stale answer is not the player's error (as in lobby.js).
              if (acc.error === "wrong_offer" || acc.error === "already_answered") { accepted = false; phase = "waiting"; return; }
              const msg = acc.message || "That answer could not be read.";
              if (deps.usingPrivateRelay()) failed(msg);
              else { accepted = false; phase = "waiting"; say(msg, true); }
              return;
            }
            // Set once this link is given up (re-offer) or closed: its late callbacks are not news.
            let gaveUp = false, linkClosed = false;
            const answered = transport;
            const lk = link(transport, {
              hud: ui.hud || null,
              admit,
              // The channel is up: one phone per room, so the room closes now;
              // the phone steers only once admit() says yes (onAdmitted).
              onOpen: () => {
                dropRoom();
                qr(null, null);
              },
              onAdmitted: (p) => {
                phase = "linked"; relink = false; trusted = p; strikes = 0; reoffers = 0;
                say("Phone connected — tilt to steer. RECALIBRATE TILT levels it.");
                Log.info("input", "phone pad linked");
                if (ui.linked) { try { ui.linked(); } catch (e) { /* ui's problem */ } }
              },
              onClose: (why) => {
                linkClosed = true;
                if (phase === "cancelled" || gaveUp) return;
                dismissAsk();
                // #6621: during a RE-LINK, a phone that is REJECTed (or times out) or hangs up before it
                // links frees the slot: the SAME code is hosted again so the trusted phone can still
                // answer it, up to RELINK_STRIKES times.
                if (phase !== "linked" && relink && trusted && !deps.usingPrivateRelay() && ++strikes < RELINK_STRIKES) {
                  active = null; transport = null;
                  dropRoom();
                  Log.info("input", "phone pad re-link: another phone " + (why === "rejected" ? "rejected" : "left") + " (" + strikes + "/" + RELINK_STRIKES + ") — hosting again");
                  open();
                  return;
                }
                if (why === "rejected") {
                  phase = "lost"; relink = false; active = null; transport = null;
                  dropRoom();
                  say("Phone rejected — press STEER THIS GAME WITH A PHONE for a new code.", true);
                  Log.info("input", "phone pad rejected");
                  if (ui.lost) { try { ui.lost(); } catch (e) { /* ui's problem */ } }
                  return;
                }
                const wasLinked = phase === "linked";
                // A link that died before it opened (ICE failed) still holds
                // the room's relay sockets; nothing will use them now.
                dropRoom();
                if (wasLinked && why !== "peer" && !deps.usingPrivateRelay()) {
                  relink = true; active = null; transport = null;
                  Log.info("input", "phone pad dropped (" + why + ") — hosting again");
                  if (ui.relinking) { try { ui.relinking(); } catch (e) { /* ui's problem */ } }
                  open();
                  return;
                }
                phase = "lost"; active = transport = null;
                say("Phone disconnected — press STEER THIS GAME WITH A PHONE for a new code.", true);
                Log.info("input", "phone pad lost");
                if (ui.lost) { try { ui.lost(); } catch (e) { /* ui's problem */ } }
              },
            });
            if (linkClosed) return;   // the endpoint was already dead: onClose has run
            active = lk;
            // Not awaited: the room's joiner callback returns as soon as the link is wired.
            Promise.resolve(deps.awaitOpen(answered, { deadlineMs: deps.openMs, clock: deps.clock })).then((opened) => {
              if (!opened || opened.error !== "timeout" || active !== lk || phase !== "connecting") return;
              // Answered, never opened: say why in the log (never the code), drop this attempt
              // quietly and host the same code again; a private relay's one mailbox is spent.
              const st = answered.stats ? answered.stats() : null;
              const why = pairFailReason({ answered: true, ice: st && st.ice, candidates: st && st.candidates });
              Log.warn("input", "phone pad: the answered phone did not connect in " + Math.round(deps.openMs / 1000) + " s (" + why.why + ", ice " + ((st && st.ice) || "?") + ")");
              gaveUp = true; active = null; transport = null;
              lk.close();
              dropRoom();
              // RELINK_STRIKES bounds it too: each re-offer is a fresh room with its own lifetime.
              if (deps.usingPrivateRelay() || ++reoffers >= RELINK_STRIKES) {
                reoffers = 0;
                failed(why.why === "same_wifi" ? "The phone could not reach this game — put both on the same Wi-Fi, then press STEER THIS GAME WITH A PHONE."
                  : "The phone could not connect — press STEER THIS GAME WITH A PHONE for a new code.");
                return;
              }
              reoffer = true;
              open();
            }, () => { /* the wait itself failed: the link's own close handles the rest */ });
          },
        };
        // A private relay has one offer/answer mailbox, exactly what one phone
        // needs. hostRoom is the public relay's multi-guest subscription only.
        if (deps.usingPrivateRelay()) {
          const got = await deps.swap({ code, mine: invite.code, slot: "offer", want: "answer", token, onTick: roomOptions.onTick });
          if (phase !== "waiting") return;
          if (got.ok) await roomOptions.onJoiner(null, got.payload);
          if (phase === "waiting") {
            if (!got.ok) roomOptions.onFail(got);
            else failed("Could not connect that phone — try a new code.");
          }
          return;
        }
        const sub = await deps.hostRoom(roomOptions);
        if (!["waiting", "connecting"].includes(phase)) {
          if (sub && sub.stop) { try { sub.stop(); } catch (e) { /* already stopped */ } }
          return;
        }
        if (!sub || !sub.ok) {
          if (phase === "waiting") failed((sub && sub.message) || "Could not open a room — check the connection.");
          return;
        }
        room = sub;
        roomTiming = Number.isFinite(sub.startedAt) && Number.isFinite(sub.deadlineAt) && sub.deadlineAt >= sub.startedAt
          ? { startedAt: sub.startedAt, deadlineAt: sub.deadlineAt } : null;
        recoveryChanged();
      } catch (e) {
        Log.warn("input", "phone pad host failed: " + ((e && e.message) || e));
        if (phase !== "cancelled") {
          dropRoom();
          if (transport) { try { transport.close(); } catch (_) { /* failed startup */ } transport = null; }
          failed("Pairing failed — try again.");
        }
      }
    };
    open();

    return { cancel, state: () => ({ phase, code, recovery: recoveryState(), stats: active ? active.stats() : null }) };
  }

  // ── phone: the transport-level half ──────────────────────────────────────
  // Streams samples and edges over an open transport. `src` is the sensor and
  // button state the page keeps: { roll(), thr(), brk(), held() }. Returns
  // { sample(), event(k), pump(), close(), stats() }; the page calls sample()
  // from deviceorientation and on every pedal change, and pump() each frame.
  // `opts.onHud(h)` receives fresh dash packets; `opts.peerId` (hex) rides the
  // hello so the game can recognise this page when it re-dials (host() admit).
  function padSession(transport, src, opts) {
    opts = opts || {};
    const T = NetTransport;
    const now = opts.now || (() => (typeof performance !== "undefined" ? performance.now() : Date.now()));
    let seq = 0, lastSent = -1e9, sent = 0, haptics = 0, huds = 0, closed = false;
    let beat = 0, helloPending = false, peerSteer = false, peerAck = false, peerCamera = false, ackAt = -1, openedAt = now();
    let peerCalibratedPedals = false, peerDriveFence = false;
    let lastHudSeq = -1, protoWarned = false;
    let dirty = false;   // a coalesced move awaiting the 15 ms gap
    const pending = [], sentTimes = new Map();
    const EDGE_CAP = 24;
    let expired = 0, rejected = 0, healthState = "unavailable";
    const canVibrate = () => typeof opts.vibrate === "function" || (typeof navigator !== "undefined" && typeof navigator.vibrate === "function" && navigator.maxTouchPoints > 0);
    function flush() {
      if (closed || transport.status !== "open") return;
      if (helloPending) helloPending = !transport.send(T.EVENT, encodeHello("pad", canVibrate(), true, opts.peerId, true, true, undefined, now()));
      while (pending.length) {
        const edge = pending[0];
        if (now() - edge.at > (NAV_REPEAT[edge.k] ? NAV_MAX_AGE_MS : EDGE_MAX_AGE_MS)) { pending.shift(); expired++; continue; }
        if (!transport.send(T.EVENT, encodeEvent(edge.k, edge.at))) break;
        pending.shift();
      }
    }
    // Sender-clock age of a sample the desktop acknowledged accepting. HUD
    // receipt alone says nothing about whether the upstream input arrived.
    function health() {
      const age = ackAt < 0 ? now() - openedAt : now() - ackAt;
      healthState = !peerAck ? "unavailable" : age > 1500 ? "reconnecting" : ackAt < 0 ? "waiting" : age > 400 ? "degraded" : age < 250 ? "good" : healthState === "good" ? "good" : "degraded";
      return { state: healthState, ageMs: ackAt < 0 ? null : Math.max(0, age), touchSupported: peerSteer };
    }
    const vibrate = opts.vibrate || ((ms) => {
      try { if (typeof navigator !== "undefined" && navigator.vibrate) navigator.vibrate(ms); } catch (e) { /* advisory */ }
    });
    const wireSample = { seq: 0, roll: null, thr: 0, brk: 0, held: 0 };

    function send(force) {
      if (closed || transport.status !== "open") return false;
      const t = now();
      // A rate-limited move is COALESCED, not dropped: the next pump() (each rAF)
      // sends the latest values once the 15 ms gap has passed (audit4 UB4).
      if (!force && t - lastSent < MIN_SAMPLE_GAP_MS) { dirty = true; return false; }
      lastSent = t; dirty = false;
      const cam = peerCamera ? src.camera?.() : null;
      wireSample.seq = seq++;
      wireSample.thr = src.thr();
      wireSample.brk = src.brk();
      wireSample.held = src.held();
      if (cam) {
        wireSample.camera = cam;
        delete wireSample.roll;
        delete wireSample.steer;
        delete wireSample.calibratedPedals;
        delete wireSample.driveEcho;
      } else {
        wireSample.roll = src.roll();
        if (peerCalibratedPedals) wireSample.calibratedPedals = true;
        else delete wireSample.calibratedPedals;
        if (peerSteer && src.steer && src.steer() != null) wireSample.steer = src.steer();
        else delete wireSample.steer;
        if (peerDriveFence) wireSample.driveEcho = lastHudSeq;
        else delete wireSample.driveEcho;
        delete wireSample.camera;
      }
      const ok = transport.send(T.STATE, encodeSample(wireSample));
      if (ok) { sent++; sentTimes.set(seq - 1, t); while (sentTimes.size > 128) sentTimes.delete(sentTimes.keys().next().value); }
      return ok;
    }
    function event(k) {
      if (closed || !EVENTS.includes(k) || transport.status !== "open") return false;
      flush();
      if (NAV_REPEAT[k] && pending.some((e) => e.k === k)) return true;
      if (pending.length >= EDGE_CAP) { rejected++; return false; }
      pending.push({ k, at: now() }); flush();
      return true;
    }
    transport.onMessage((channel, data) => {
      if (closed) return;
      if (channel === T.STATE) {
        let ack; try { ack = JSON.parse(data); } catch (_) { ack = null; }
        const acked = ackOf(ack);
        if (peerAck && acked !== null && sentTimes.has(acked)) { ackAt = sentTimes.get(acked); for (const key of sentTimes.keys()) if (key <= acked) sentTimes.delete(key); }
        const h = hudOf(ack);
        if (!h) return;
        // The dash shares the unordered state channel. After the first ordered
        // frame, also discard any legacy frame still in flight from negotiation.
        const sequence = h.hudSeq ?? -1;
        if (lastHudSeq !== -1 && sequence <= lastHudSeq) return;
        lastHudSeq = sequence;
        if (opts.onHud) { huds++; try { opts.onHud(h); } catch (e) { /* page's problem */ } }
        return;
      }
      const ev = decodeEvent(data);
      if (ev && ev.t === "hi" && ev.side === "host" && ev.p !== PROTO && !protoWarned) {
        protoWarned = true;   // one line per link (#7509 Ph4)
        Log.warn("input", "phone pad: the game speaks pad protocol " + ev.p + ", this page " + PROTO + " — reload both pages");
      }
      if (ev && ev.t === "hi" && ev.side === "host" && ev.p === PROTO) {
        peerSteer = !!ev.steer; peerAck = !!ev.ack; peerCamera = !!ev.camera;
        peerCalibratedPedals = !!ev.calibratedPedals; peerDriveFence = !!ev.driveFence;
        if (opts.onCapabilities) opts.onCapabilities({ touchSupported: peerSteer });
      }
      if (ev && ev.t === "hap" && ev.ms > 0) { haptics++; vibrate(ev.ms); }
    });
    const close = (why) => {
      if (closed) return;
      closed = true; pending.length = 0; sentTimes.clear();
      if (beat) { clearInterval(beat); beat = 0; }
      if (opts.onClose) { try { opts.onClose(why); } catch (e) { /* page's problem */ } }
    };
    transport.onClose(close);
    const armed = () => {
      if (closed) return;
      openedAt = now();
      helloPending = true; flush();
      if (opts.heartbeat !== false) {
        beat = setInterval(() => { flush(); send(true); if (opts.onHealth) opts.onHealth(health()); }, HEARTBEAT_MS);
        if (beat && typeof beat.unref === "function") beat.unref();   // node harness: never the thing keeping the process alive
      }
      if (opts.onOpen) { try { opts.onOpen(); } catch (e) { /* page's problem */ } }
    };
    if (transport.status === "open") armed(); else transport.onOpen(armed);
    return {
      // A press/release EDGE is sent at once (force); the sensor stream and a
      // pedal slide or steer drag keep the 15 ms gap, coalesced into the next pump.
      sample: (force) => send(!!force),
      event,
      // With a heartbeat running, onHealth comes from it at 100 ms, not from every
      // rAF pump as well (audit4 UB5: one allocated object per frame).
      pump: () => {
        const n = transport.pump(now()); flush();
        if (dirty) send(false);
        if (opts.onHealth && !beat) opts.onHealth(health());
        return n;
      },
      health,
      // The page is going away (pagehide): say so on the reliable channel, so the
      // close that follows reads as a wire loss on the game, which hosts the code again.
      sendSuspend() { if (!closed && transport.status === "open") { try { transport.send(T.EVENT, encodeSuspend()); } catch (e) { /* closing */ } } },
      close() { try { transport.close(); } catch (e) { /* already closed */ } close("local"); },
      stats: () => ({ sent, haptics, huds, seq, queued: pending.length, expired, rejected, health: health(), open: !closed && transport.status === "open" }),
    };
  }

  // The wire (encode*/decode*, EVENTS, HELD, DASH, the ack, fmtLap, codeFromUrl) is
  // PhonePadCodec's: read it there. HEARTBEAT_MS and askOnScreen are this file's own test seams.
  return {
    DASH, HEARTBEAT_MS, teamHex, paintHud, padUrl,
    link, host, padSession, pad, askOnScreen,
  };
})();
Object.freeze(PhonePad);
