/* NetLoopback — the in-memory two-endpoint wire behind NetTransport.loopback(): latency, jitter and seeded loss on the unreliable channel, ordered delivery on the reliable one, per-endpoint clocks. Test and agent harness only (js/agent/apex-net.js, tests/unit): product code never builds one. NetTransport.loopback() hands it the endpoint factory, so it reads no NetTransport global and may load before or after transport.js. */
"use strict";

const NetLoopback = (function () {
  // A REPRODUCIBLE `rnd` for loopback's loss/jitter. Math.random makes a lossy
  // link a coin flip the caller cannot re-run — measured at 50% loss, one
  // second of pumping syncs the clock on 473 of 500 seeded links, so a spec
  // built on the unseeded default fails a few runs in a hundred for reasons
  // that have nothing to do with what it asserts. Same LCG the net unit suite
  // already uses, published so the BROWSER hook can reach it too.
  function seededRnd(seed) {
    let s = (seed >>> 0) || 1;
    return () => { s = (Math.imul(s, 1103515245) + 12345) >>> 0; return s / 0x100000000; };
  }

  // Cap and critical tables live on NetRtc (transport-rtc.js); loopback reads them
  // at send time so net-transport.test.mjs pins one source of truth.
  function rtcWire() {
    if (typeof NetRtc === "undefined") throw new ReferenceError("NetRtc is not defined");
    return NetRtc;
  }
  function eventType(data) {
    if (typeof data !== "string") return "";
    try {
      const o = JSON.parse(data);
      return (o && typeof o.t === "string") ? o.t : "";
    } catch (e) { return ""; }
  }
  function isCritical(data) {
    const t = eventType(data);
    return !!(t && rtcWire().EVENT_CRITICAL[t]);
  }

  // `kit` is NetTransport's own { STATE, EVENT, STATUS, makeEndpoint }, so a
  // loopback endpoint is the same object an rtc() one is.
  function create(opts, kit) {
    opts = opts || {};
    const { STATE, EVENT, STATUS, makeEndpoint } = kit;
    const latency = opts.latencyMs != null ? opts.latencyMs : 50;
    const jitter  = opts.jitterMs  != null ? opts.jitterMs  : 0;
    const loss    = opts.loss      || 0;
    const rnd     = opts.rnd       || Math.random;
    // CONGESTION, opt-in (#10297 m1). The rtc send refuses a STATE frame while
    // its channel is backed up and sheds non-critical EVENTs; without this a
    // spec on loopback never sees either. `bufferCap` is a count of one
    // endpoint's undelivered messages per channel, standing in for rtc's
    // bufferedAmount bytes. Unset (the default): no cap, today's behaviour.
    const bufferCap = opts.bufferCap > 0 ? opts.bufferCap : 0;
    const backed = (from, channel) => {
      let n = 0;
      for (const m of queue) if (m.from === from && m.channel === channel) n++;
      return n >= bufferCap;
    };
    const countCriticalEventQueued = (from) => {
      let n = 0;
      for (const m of queue) {
        if (m.from === from && m.channel === EVENT && isCritical(m.data)) n++;
      }
      return n;
    };
    const dropOldestCriticalEvent = (from) => {
      for (let i = 0; i < queue.length; i++) {
        const m = queue[i];
        if (m.from === from && m.channel === EVENT && isCritical(m.data)) {
          queue.splice(i, 1);
          return;
        }
      }
    };

    const a = makeEndpoint("a"), b = makeEndpoint("b");
    let queue = [];          // { at, to, channel, data, seq } — `at` is WIRE time
    let seq = 0;
    let dropped = 0, delivered = 0;

    // Each endpoint pumps with ITS OWN clock, because that is the situation
    // being modelled: two browsers share no clock, and the session layer exists
    // precisely to reconcile them. So the transport cannot assume one shared
    // `now`. Each endpoint's first pump establishes its epoch, and everything
    // on the queue is scheduled in the neutral wire time that follows from it —
    // otherwise a peer whose clock reads ten seconds ahead would yank a shared
    // clock forward and deliver the whole queue instantly.
    //
    // This means BOTH endpoints must start pumping at the same real moment for
    // wire time to line up — pump each one before sending anything. A live
    // session does this naturally (both sides pump every frame from the moment
    // they connect); a test has to do it explicitly.
    function wireNow(ep, localNow) {
      if (ep._epoch == null) ep._epoch = localNow;
      ep._wire = localNow - ep._epoch;
      return ep._wire;
    }

    function enqueue(from, to, channel, data) {
      if (channel === STATE) {
        if (loss > 0 && rnd() < loss) { dropped++; return; }
      }
      let at = (from._wire || 0) + latency + (jitter ? (rnd() * 2 - 1) * jitter : 0);
      // The EVENT channel is reliable AND ordered on the real wire (SCTP
      // ordered): jitter must not reorder it here, or a test passes or fails
      // on an order production never produces.
      if (channel === EVENT) { at = Math.max(at, to._lastEventAt || 0); to._lastEventAt = at; }
      queue.push({ at, from, to, channel, data, seq: seq++ });
    }

    function deliverTo(self, localNow) {
      const t = wireNow(self, localNow);
      if (!queue.length) return 0;
      queue.sort((p, q) => (p.at - q.at) || (p.seq - q.seq));
      const held = [];
      let n = 0;
      for (const m of queue) {
        // A handler may close this endpoint mid-walk (EV.BYE → stop): what is
        // left for a closed endpoint is dropped, as the real wire drops it.
        if (m.to.status === STATUS.CLOSED) continue;
        if (m.to === self && m.at <= t) { m.to._emit("message", m.channel, m.data); delivered++; n++; }
        else held.push(m);
      }
      queue = held;
      // A peer that closed with reliable messages still in flight closes
      // here, once the last one of them has been handed over (see close()).
      if (self._closing && !queue.some((m) => m.to === self)) {
        self._closing = false; self.status = STATUS.CLOSED;
        self._emit("close", "peer");
      }
      return n;
    }

    function wire(self, peer) {
      self.send = function (channel, data) {
        if (self.status !== STATUS.OPEN) return false;
        if (bufferCap && backed(self, channel)) {
          if (channel === STATE) return false;               // drop this frame, as rtc does
          if (channel === EVENT) {
            if (!isCritical(data)) return false;             // shed non-critical under pressure
            const wire = rtcWire();
            const t = eventType(data);
            if (countCriticalEventQueued(self) >= wire.EVENT_OUT_CAP) {
              if (!wire.EVENT_TERMINAL[t]) return false;     // full: refuse non-terminal criticals
              dropOldestCriticalEvent(self);                 // terminal displaces the oldest
            }
          }
        }
        enqueue(self, peer, channel, data);
        return true;
      };
      self.pump = (localNow) => deliverTo(self, localNow);
      self.close = function () {
        if (self.status === STATUS.CLOSED) return;
        self.status = STATUS.CLOSED;
        // The reliable channel delivers what was sent before a close (a
        // RESULT then BYE in the same tick, #2199): the peer receives those
        // and only then its close. Unreliable state and anything for us go.
        queue = queue.filter((m) => m.to === peer && m.channel === EVENT && peer.status !== STATUS.CLOSED);
        self._emit("close", "local");
        if (peer.status === STATUS.CLOSED) return;
        if (queue.length) { peer._closing = true; return; }
        peer.status = STATUS.CLOSED; peer._emit("close", "peer");
      };
      self.stats = () => {
        const st = { dropped, delivered, queued: queue.length, wire: self._wire || 0 };
        if (staged) { st.ice = ice; st.connection = ice === "connected" ? "connected" : ice === "failed" ? "failed" : "connecting"; }
        return st;
      };
    }
    wire(a, b); wire(b, a);

    // CONNECT TIMING, opt-in (#13170 m3). By default both ends open before
    // create() returns, so a lobby on loopback never sees "Connecting…" or an
    // ICE failure. `connectDelayMs` holds both ends CONNECTING that long;
    // `failConnect` ends that wait the way a failed ICE does (stats report
    // ice/connection "failed", both ends close with reason "failed"). A close()
    // during the wait wins. `hold` (#13170 m4) waits for the caller instead:
    // both ends stay CONNECTING until `a.release()` / `b.release()` — the
    // moment a test's signalling has really carried offer and answer across.
    // None set: the instant open below, unchanged.
    const staged = opts.connectDelayMs > 0 || !!opts.failConnect || !!opts.hold;
    let ice = staged ? "checking" : "connected";
    function settle() {
      if (a.status !== STATUS.CONNECTING || b.status !== STATUS.CONNECTING) return;
      if (opts.failConnect) {
        ice = "failed";
        a.status = b.status = STATUS.CLOSED;
        a._emit("close", "failed"); b._emit("close", "failed");
        return;
      }
      ice = "connected";
      a.status = b.status = STATUS.OPEN;
      a._emit("open"); b._emit("open");
    }
    if (opts.hold) a.release = b.release = settle;
    else if (staged) setTimeout(settle, opts.connectDelayMs > 0 ? opts.connectDelayMs : 0);
    else settle();
    Log.info("net", "loopback create");
    return [a, b];
  }

  return {
    create,
    seededRnd,
    get EVENT_CRITICAL() { return rtcWire().EVENT_CRITICAL; },
  };
})();
Object.freeze(NetLoopback);
