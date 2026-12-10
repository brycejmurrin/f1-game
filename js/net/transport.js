/* NetTransport — the wire under multiplayer, and the seam that keeps the netcode testable. TWO CHANNELS, because the two kinds of traffic want opposite things: "s… */
"use strict";

const NetTransport = (function () {
  const STATE = "state";                 // unreliable / unordered
  const EVENT = "event";                 // reliable / ordered
  const CHANNELS = [STATE, EVENT];
  // An endpoint's lifecycle, in order. "closing" is rtc only: a local close
  // that is still draining the reliable channel (see shutdown()).
  const STATUS = Object.freeze({ CONNECTING: "connecting", OPEN: "open", CLOSING: "closing", CLOSED: "closed" });
  // Closed, or on its way there: nothing new may start on this endpoint.
  const isDead = (ep) => ep.status === STATUS.CLOSED || ep.status === STATUS.CLOSING;

  // Both implementations expose the same surface, so NetSession/NetPlay never
  // learn which one they are on.
  function makeEndpoint(name) {
    const handlers = { message: [], open: [], close: [] };
    return {
      name,
      _handlers: handlers,
      status: STATUS.CONNECTING,
      onMessage(fn) { handlers.message.push(fn); return this; },
      onOpen(fn) { handlers.open.push(fn); return this; },
      onClose(fn) { handlers.close.push(fn); return this; },
      // The removers a one-shot waiter (NetHandshake.awaitOpen) needs, so a
      // re-offer loop on one endpoint does not grow these lists (#10297 m2).
      // They REPLACE the list, never splice it: the remover usually runs inside
      // _emit's walk of that list, and a splice there skips the next handler.
      offOpen(fn) { handlers.open = handlers.open.filter((h) => h !== fn); return this; },
      offClose(fn) { handlers.close = handlers.close.filter((h) => h !== fn); return this; },
      // How long a transient "disconnected" may last before the wire closes.
      // Only rtc has one; loopback never disconnects.
      setDisconnectGrace(ms) { return ms; },
      _emit(kind, a, b, c) {
        // A throwing handler must not take down the transport or stop the
        // remaining handlers — a rendering bug upstream would otherwise read
        // as a dropped connection. (Third slot: rtc's message arrival stamp.)
        for (const fn of handlers[kind]) { try { fn(a, b, c); } catch (e) { /* handler's problem */ } }
      },
    };
  }

  // The in-memory test wire lives in transport-loopback.js (NetLoopback), so
  // the product path does not carry it inline. These two names stay here
  // because every caller (apex-net, the net unit suite) already uses them;
  // they bind NetLoopback at CALL time, so load order is not an edge, and hand
  // it this module's endpoint factory, so it reads no NetTransport global.
  const loopback = (opts) => NetLoopback.create(opts, { STATE, EVENT, STATUS, makeEndpoint });
  const seededRnd = (seed) => NetLoopback.seededRnd(seed);

  // The DataChannel configs are the whole point of having two of them:
  //   state: {ordered:false, maxRetransmits:0}  — fire and forget
  //   event: default                            — reliable, ordered
  //
  // Received messages land in a queue and are only handed to the game by
  // pump(), matching loopback exactly. Without that, RTC delivery would
  // interleave with the fixed-step loop at arbitrary points and the two
  // transports would not be substitutable.
  // The server list is NetIce. create() is per evaluation so a reload of
  // this file — the unit harness drops a memoised TURN fetch that way —
  // does not share the previous cache. Callers still use the names below.
  const { STUN, prefetchIce, iceServers, hasRelay, relayOnly, turnFromStore, dropFetched } = NetIce.create();

  // The WebRTC wire lives in transport-rtc.js (NetRtc), peeled like the
  // loopback (#7928 m9). rtc() keeps its name and binds NetRtc at CALL time,
  // so load order is not an edge; it hands over this evaluation's ICE
  // closures, so a reload of this file still drops the memoised TURN fetch.
  const rtc = (opts) => NetRtc.create(opts, {
    STATE, EVENT, CHANNELS, STATUS, isDead, makeEndpoint,
    iceServers, relayOnly, turnFromStore, dropFetched,
  });

  function supported() {
    return typeof RTCPeerConnection !== "undefined";
  }

  return {
    STATE, EVENT, STATUS, isDead, loopback, rtc, supported, seededRnd,
    STUN, prefetchIce, iceServers, hasRelay,
  };
})();
