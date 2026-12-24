/* NetSession — the layer between a transport and the game. It answers three questions that neither the wire nor the game can answer alone: 1. WHAT TIME IS IT OVER… */
"use strict";

const NetSession = (function () {
  const PING = 3, PONG = 4;           // 1 belongs to NetSnapshot (TYPE_SNAPSHOT)
  const PING_BYTES = 13;              // type u8 + id u32 + t0 f64
  const PONG_MIN_BYTES = 21;          // + t1 f64 (the PING's arrival)
  const PONG_BYTES = 29;              // + t2 f64 (the PONG's departure — the hold between them is not path)

  const DEFAULTS = {
    pingEveryMs: 500,
    // UNTIL THE CLOCK LANDS, PING HARDER. Ping/pong ride the same unreliable
    // channel as snapshots, and a snapshot is not handed to the game until
    // synced() — so on a lossy link the rival simply does not appear, with no
    // error and nothing on screen, for as long as the handshake keeps failing.
    // At 500 ms and 50% loss each round trip needs both legs to survive (25%),
    // so a full second is a coin flip: measured over 500 seeded links, 1 s of
    // pumping synced 221 of them. At 100 ms it is ~10 attempts in that second
    // instead of ~2. A ping is 13 bytes; the cost of the faster cadence is
    // nothing, and it stops the moment the first PONG lands.
    syncPingEveryMs: 100,
    timeoutMs: 6000,
    stallForgiveMs: 400,
    // Lowest RTT over this many samples (pingEveryMs apart) is the offset. At
    // 8 the window was 4 s: every jitter burst re-picked a best and the
    // offset STEPPED by up to ~15 ms, a metre of rival at speed, ~20 times a
    // minute on a jittery link. 40 is only a memory bound: clockMaxAgeMs (10 s)
    // retires samples first, so ~20 compete at 500 ms (#9473).
    clockSamples: 40,
    // A sample older than this stops competing: a lowest-RTT pick on COUNT alone
    // kept a stale offset for the whole 20 s window after the peer's monotonic
    // clock stepped (OS suspend), measured 19.65 s to follow a 3 s step.
    clockMaxAgeMs: 10000,
    // This many consecutive fresh samples all disagreeing with the best by more
    // than their combined RTT is a clock STEP, not jitter: restart from them.
    clockStepRun: 3,
  };

  // One decoder for every binary event frame (QLIVE, STRATEGY, LAP): built on
  // first use, so a page without TextDecoder still throws inside the caller's
  // try and counts the frame as malformed.
  let _utf8 = null;
  const utf8 = () => _utf8 || (_utf8 = new TextDecoder());
  // A text frame's caps are BYTES on the wire, not UTF-16 units: "€" is one
  // unit and three bytes, so `data.length` let a 3x-oversize frame through
  // (#9474). A unit is never less than a byte, so a length already past the
  // largest cap is refused without encoding.
  let _enc = null;
  const utf8Bytes = (s) => s.length > NetWire.MAX_FRAME_BYTES ? s.length
    : (_enc || (_enc = new TextEncoder())).encode(s).byteLength;

  function encodePing(id, t0) {
    const dv = new DataView(new ArrayBuffer(PING_BYTES));
    dv.setUint8(0, PING); dv.setUint32(1, id >>> 0); dv.setFloat64(5, t0);
    return new Uint8Array(dv.buffer);
  }
  function encodePong(id, t0, t1, t2) {
    const dv = new DataView(new ArrayBuffer(PONG_BYTES));
    dv.setUint8(0, PONG); dv.setUint32(1, id >>> 0);
    dv.setFloat64(5, t0); dv.setFloat64(13, t1); dv.setFloat64(21, Number.isFinite(t2) ? t2 : t1);
    return new Uint8Array(dv.buffer);
  }
  function create(opts) {
    opts = opts || {};
    const transport = opts.transport;
    if (!transport) throw new Error("NetSession needs a transport");
    Log.info("net", "session create");
    const cfg = Object.assign({}, DEFAULTS, opts);
    const CH_STATE = NetTransport.STATE;
    const CH_EVENT = NetTransport.EVENT;

    const eventHandlers = new Map();   // type -> [fn]
    const snapshotHandlers = [];       // fn(decodedSnapshot, arrivalMs), validated once here
    const closeHandlers = [];
    const stepHandlers = [];

    let pingId = 0;
    let lastPingAt = -Infinity;
    let lastPongAt = -Infinity;
    // THE LAST FEW PINGS WE SENT. A PONG carries the id and t0 the peer
    // ECHOES, and neither is taken on trust: a peer (or anything that could
    // inject on the state channel) choosing t0 would choose our RTT and clock
    // offset — the number every one of its timestamps is converted through.
    // A PONG counts only if it names an outstanding ping AND carries that
    // ping's original t0; each is answered once. A ping is HELD FOR AS LONG AS
    // A REPLY COULD PLAUSIBLY ARRIVE (MAX_PLAUSIBLE_RTT_MS, the same ceiling
    // addSample accepts) — an eight-deep window is only 8 × syncPingEveryMs =
    // 800 ms wide during the pre-sync burst, so on any slower link every PONG
    // would name an evicted ping, no sample is taken and the session never
    // syncs: "connected, no rival", with lastHeardAt kept fresh so the timeout
    // never fires either. The count is only a memory bound, well past
    // 4000 / 100 pings in flight.
    const SENT_PINGS_MAX = 64;
    const sentPings = [];                // [{ id, t0 }], oldest first
    function takePing(id, t0) {
      for (let i = 0; i < sentPings.length; i++) {
        const p = sentPings[i];
        if (p.id === id && p.t0 === t0) { sentPings.splice(i, 1); return true; }
      }
      return false;
    }
    let lastHeardAt = null;            // null until the first packet ever
    let firstPumpAt = null;            // open-but-silent transports need a deadline too
    let best = null;                   // { rtt, offset } — lowest-RTT sample
    let samples = [];
    let alive = true;
    let lastNow = 0;
    // Last unreliable game STATE seen before the first PONG. Dropping those
    // bytes left the rival at the default pose until sync, then it warped
    // onto the held timeline in one frame. Replay the newest once offset
    // exists; ping/pong still never reach the game.
    let heldState = null;
    // Game tick on the wire, not arrival time: keep the newest tick, except a
    // far-future outlier must not block a later honest pose (#14660).
    const HELD_FAR_TICK_MS = 60000;
    const shouldReplaceHeldState = (prev, snap) => {
      if (!prev) return true;
      const oldTick = prev.snapshot.tick >>> 0;
      const newTick = snap.tick >>> 0;
      if (oldTick > newTick && oldTick - newTick > HELD_FAR_TICK_MS) return true;
      return newTick > oldTick;
    };

    const MAX_PLAUSIBLE_RTT_MS = 4000;
    let stepRun = [];                  // fresh samples that disagree with `best`
    function addSample(rtt, offset, now) {
      // Both halves are wire-derived. rtt was guarded from the start; offset
      // was not, and it is the one that converts every peer timestamp into
      // local time — a single NaN-bearing PONG becomes `best.offset` and
      // poisons the conversion for the whole session.
      if (!(rtt >= 0) || rtt > MAX_PLAUSIBLE_RTT_MS) return;
      if (!Number.isFinite(offset)) return;
      const sample = { rtt, offset, at: now };
      // Age out BEFORE the disagreement test (#9473). Filtering after it emptied
      // `samples` after a PONG-silent spell: `best` went null with the first
      // disagreeing reply parked in stepRun, and the next reply seeded a fresh
      // clock with no onClockStep, so netplay spliced old-offset packets in.
      if (Number.isFinite(now)) {
        const fresh = (x) => !(now - x.at > cfg.clockMaxAgeMs);
        samples = samples.filter(fresh);
        stepRun = stepRun.filter(fresh);
      }
      // An offset error is bounded by half of each exchange's round trip, so a
      // disagreement past both RTTs (+ slack) cannot be queuing noise.
      let stepped = false;
      if (best && Math.abs(offset - best.offset) > rtt + best.rtt + 50) {
        if (stepRun.length && Math.abs(offset - stepRun[0].offset) > rtt + stepRun[0].rtt + 50) stepRun = [];
        stepRun.push(sample);
        if (stepRun.length >= cfg.clockStepRun) {
          samples = [];
          stepRun.forEach((x) => samples.push(x));
          stepRun = [];
          // Packets already buffered carry t from the OLD offset: tell netplay
          // so it can drop them instead of splicing them into the new timeline.
          // Fired below, once `best` holds the NEW offset (#11168).
          stepped = true;
        }
        // Hold the outlier OUT of `samples` until the run confirms a step.
        // Otherwise a single lower-RTT disagreeing PONG becomes `best` at once
        // (lowest-RTT wins) and the step-run gate never mattered.
      } else {
        stepRun = [];
        samples.push(sample);
      }
      if (samples.length > cfg.clockSamples) samples.shift();
      // Lowest RTT wins: it is the exchange least distorted by queuing. With
      // nothing fresh left (the reply is held in stepRun) the offset in use
      // stays: the run, not a silence, decides a step.
      if (samples.length) best = samples.reduce((a, b) => (a && a.rtt <= b.rtt ? a : b), null);
      if (stepped) fire(stepHandlers);
    }
    const offset = () => (best ? best.offset : 0);
    const rtt = () => (best ? best.rtt : 0);
    const synced = () => best != null;
    const peerToLocal = (tPeer) => tPeer - offset();
    const localToPeer = (tLocal) => tLocal + offset();

    function onStateBytes(data, now) {
      const dv = NetSnapshot.toView(data);
      if (!dv || !dv.byteLength) return false;
      const type = dv.getUint8(0);

      if (type === PING) {
        if (dv.byteLength >= PING_BYTES) {
          // t1 = when the PING arrived (the transport's stamp), t2 = now, as
          // this reply leaves — pump time. A reply held for a frame used to
          // count as path, biasing the offset by half the hold.
          // A PING is not liveness. Only a real payload, or a PONG to a ping
          // WE sent, refreshes lastHeardAt — otherwise a peer that never
          // answers keeps alive() true by pinging. Replies are capped near
          // one per half the live cadence so that flood cannot fill the channel.
          const replyEvery = (synced() ? cfg.pingEveryMs : cfg.syncPingEveryMs) / 2;
          if (!(now - lastPongAt < replyEvery)) {
            lastPongAt = now;
            transport.send(CH_STATE, encodePong(dv.getUint32(1), dv.getFloat64(5), now, lastNow));
          }
        }
        return false;
      }
      if (type === PONG) {
        // A short type=4 used to fall through to `return synced()` and keep
        // lastHeardAt fresh after the clock landed — a silent peer flooding
        // truncated PONGs never hit the 6 s timeout (frozen rival, no AI hand-back).
        // Match PING: refuse short frames; a matched PONG is heard even when
        // addSample rejects the RTT (synced() alone is not "this packet counted").
        if (dv.byteLength < PONG_MIN_BYTES) return false;
        const id = dv.getUint32(1), t0 = dv.getFloat64(5), t1 = dv.getFloat64(13);
        const t2raw = dv.byteLength >= PONG_BYTES ? dv.getFloat64(21) : t1;
        if (!takePing(id, t0)) return false;   // not a ping of ours, or already answered
        // NTP's four stamps: the peer's hold (t2 − t1) is not path, so it
        // leaves the round trip; the offset is the mean of the two legs.
        const hold = Number.isFinite(t2raw) && t2raw >= t1 ? Math.min(t2raw - t1, MAX_PLAUSIBLE_RTT_MS) : 0;
        const t2 = t1 + hold;
        const roundTrip = now - t0 - hold;
        addSample(roundTrip, ((t1 - t0) + (t2 - now)) / 2, now);   // hold 0: t1 − (t0 + rtt/2), as before
        if (synced() && heldState) {
          const held = heldState;
          heldState = null;
          deliverState(held.now, held.snapshot);
        }
        return true;
      }
      const snapshot = NetSnapshot.decodeSnapshot(dv);
      const valid = !!snapshot;
      if (!synced()) {
        // Only a real snapshot is worth replaying when the clock lands: a
        // truncated or unknown-type frame used to overwrite heldState and then
        // flush into the game on the first PONG (one garbage pose, or the loss
        // of a good snapshot that arrived earlier in the same pre-sync window).
        if (valid && shouldReplaceHeldState(heldState, snapshot)) heldState = { now: now, snapshot };
        return valid;
      }
      deliverState(now, snapshot);
      return valid;
    }

    function deliverState(now, snapshot) {
      if (!snapshot) return;
      for (const fn of snapshotHandlers) {
        try { fn(snapshot, now); } catch (e) { /* a consumer bug is not a disconnect */ }
      }
    }

    // THE ONE INGRESS (#6859). Every reliable frame goes through its NetWire
    // row — size, parse, declared type, decode, sender role — before any
    // handler runs, and a handler is handed only the decoded value. A refused
    // frame is dropped and counted (wireDrops), never thrown, and never counts
    // as "heard": a peer flooding junk must not keep a dead link alive.
    const wireRole = typeof opts.role === "string" ? opts.role : null;
    const drops = Object.create(null);
    // HOST INGRESS RATE (#12492 N2): each row's RATES bucket, per session, before
    // the decode — the ONE host gate (#12890: netplay's buckets run only for a
    // role-less session). QUALI + QLIVE share "quali", each roster type
    // its own. A guest's one link is the host relaying the room, which the
    // lobby coalesces per sender: a per-link cap here would drop the latest roster.
    const rateBuckets = new Map();
    const admit = wireRole !== "host" ? null : (t, r) => {
      if (!r.rate) return true;
      const key = r.rate === "roster" ? t : r.rate;
      if (!rateBuckets.has(key)) rateBuckets.set(key, NetWire.gate(r.rate, "host"));
      const b = rateBuckets.get(key);
      return !b || b.take();
    };
    function onEventJson(data) {
      let raw, bytes;
      try {
        if (typeof data === "string") { raw = data; bytes = utf8Bytes(data); }
        else {
          const view = NetSnapshot.toView(data);
          bytes = view.byteLength;
          // Never decode a frame no row could hold.
          raw = bytes <= NetWire.MAX_FRAME_BYTES ? utf8().decode(view) : "";
        }
      } catch (e) { drops.malformed = (drops.malformed || 0) + 1; return false; }
      const got = NetWire.accept(raw, bytes, wireRole, admit);
      if (got.drop) { drops[got.drop] = (drops[got.drop] || 0) + 1; return false; }
      const list = eventHandlers.get(got.t);
      if (!list) return false;
      for (const fn of list) {
        try { fn(got.d, got.t); } catch (e) { /* as above */ }
      }
      return true;
    }

    // One session binder per endpoint. onMessage only pushes, so a second
    // create on the same transport used to stack decode handlers (double fire).
    // autoPong and probes still push; only the marked session handler is replaced.
    if (transport._handlers && Array.isArray(transport._handlers.message)) {
      const list = transport._handlers.message;
      for (let i = list.length - 1; i >= 0; i--) {
        if (list[i] && list[i]._netSessionMsg) list.splice(i, 1);
      }
    }
    const onSessionMessage = (channel, data, at) => {
      // Prefer the transport's ARRIVAL stamp (rtc supplies it; loopback does
      // not — its wire time is epoch-relative, a different clock domain).
      // Pump-time stamping put up to a frame of scheduling into every RTT
      // sample and PONG t1 (the C-12 skew).
      const t = at != null ? at : lastNow;
      const valid = channel === CH_STATE ? onStateBytes(data, t)
        : channel === CH_EVENT ? onEventJson(data) : false;
      if (valid) lastHeardAt = t;
    };
    onSessionMessage._netSessionMsg = true;
    transport.onMessage(onSessionMessage);
    // `released` latches "the transport is closed" SEPARATELY from `alive`
    // ("this session's bookkeeping is over"). Conflating them was the leak
    // class this file keeps re-finding: any path that flipped `alive` first
    // made close() a no-op and the transport could never be torn down.
    let released = false;
    function release() {
      if (released) return;
      released = true;
      try { transport.close(); } catch (e) { /* already gone */ }
    }
    transport.onClose(() => {
      released = true;                 // it closed itself — nothing to release
      if (alive) {
        alive = false;
        Log.info("net", "session close transport");
        fire(closeHandlers, "transport");
      }
    });

    function fire(list, arg) {
      for (const fn of list) { try { fn(arg); } catch (e) { /* a listener bug must not stop the rest */ } }
    }

    function pump(now) {
      const gap = lastNow ? now - lastNow : 0;   // 0 = never pumped, not a stall
      // A STALL is THIS page not running (a GC, a compile, a frozen tab): the
      // peer was not silent, we were not listening, so the gap is forgiven.
      // A HIDDEN tab is different: it pumps on purpose at the platform's slow
      // timer cadence (platform-session.js's 500 ms interval, ~1 s in Chrome;
      // the lobby's 25 ms one throttled to 1 Hz), and every such pump read as a
      // stall — so `now - lastHeardAt` froze and a peer who had quit was only
      // noticed 6 s after the tab came back. Hidden, the transport still stamps
      // each arrival as it lands, so silence is real silence: no forgiveness.
      const hidden = typeof document !== "undefined" && !!document.hidden;
      if (!hidden && gap > cfg.stallForgiveMs && lastHeardAt != null) lastHeardAt += gap;
      if (!hidden && gap > cfg.stallForgiveMs && firstPumpAt != null) firstPumpAt += gap;
      // Our OWN clock went backwards (a suspend that stopped it): re-base the
      // stamps taken on it, or the next ping waits out the lost time and the
      // peer is not heard to be silent for that much longer.
      if (gap < 0) {
        lastPingAt = -Infinity;
        lastPongAt = -Infinity;
        if (lastHeardAt != null) lastHeardAt += gap;
        if (firstPumpAt != null) firstPumpAt += gap;
      }
      lastNow = now;
      if (firstPumpAt == null && transport.status !== NetTransport.STATUS.CONNECTING) firstPumpAt = now;
      if (transport.pump) transport.pump(now);

      const pingGap = synced() ? cfg.pingEveryMs : cfg.syncPingEveryMs;
      if (alive && now - lastPingAt >= pingGap) {
        lastPingAt = now;
        const id = (++pingId) >>> 0;
        sentPings.push({ id, t0: now });
        while (sentPings.length > SENT_PINGS_MAX ||
               (sentPings.length > 1 && now - sentPings[0].t0 > MAX_PLAUSIBLE_RTT_MS)) sentPings.shift();
        transport.send(CH_STATE, encodePing(id, now));
      }
      // A connecting transport gets its own ICE window. Once open, a silent
      // peer is bounded even if no first protocol frame ever arrives.
      const heardOrOpen = lastHeardAt == null ? firstPumpAt : lastHeardAt;
      if (alive && heardOrOpen != null && now - heardOrOpen > cfg.timeoutMs) {
        alive = false;
        release();   // idempotent — a transport that throws is already gone,
                     // and this path exists precisely because the peer
                     // stopped answering. Nothing left to report to.
        Log.info("net", "session close timeout");
        fire(closeHandlers, "timeout");
      }
      return alive;
    }

    return {
      pump,
      sendState: (bytes) => transport.send(CH_STATE, bytes),
      // dataJson: `data` already serialised by a caller that fans one payload out to many sessions.
      sendEvent(type, data, dataJson) {
        if (typeof dataJson === "string") return transport.send(CH_EVENT, '{"t":' + JSON.stringify(type) + ',"d":' + dataJson + "}");
        return transport.send(CH_EVENT, JSON.stringify({ t: type, d: data === undefined ? null : data }));
      },
      onSnapshot(fn) { snapshotHandlers.push(fn); return this; },
      // Handlers registered here receive NetWire-decoded values (NetWire.on reads this).
      wireDecoded: true,
      // "host" means admit() already applies every row's host RATES bucket at
      // ingress; NetPlay reads it to skip its role-less fallback gate (#12890).
      wireRole,
      onEvent(type, fn) {
        if (!eventHandlers.has(type)) eventHandlers.set(type, []);
        eventHandlers.get(type).push(fn);
        return this;
      },
      onClose(fn) { closeHandlers.push(fn); return this; },
      onClockStep(fn) { stepHandlers.push(fn); return this; },
      clearHandlers() {
        stepHandlers.length = 0;
        snapshotHandlers.length = 0;
        closeHandlers.length = 0;
        eventHandlers.clear();
        return this;
      },
      // -- clock --
      rtt, offset, peerToLocal,
      synced,
      // -- liveness --
      alive: () => alive,
      // The silence that ends this session. The lobby keeps the 6 s default;
      // NetPlay raises it for a race, where a silent rival is covered by the
      // local AI meanwhile (netplay.js RACE_GRACE_MS).
      // The transport's "disconnected" grace follows it, or the wire closes
      // first and the longer grace can never take effect (#2195).
      setTimeoutMs(ms) {
        if (Number.isFinite(ms) && ms > 0) {
          cfg.timeoutMs = ms;
          if (typeof transport.setDisconnectGrace === "function") transport.setDisconnectGrace(ms);
        }
        return cfg.timeoutMs;
      },
      close() {
        // Release whatever `alive` says: a path that flips `alive` first
        // (transport-close event, timeout) must not make close() a no-op, or
        // netplay.stop() can never reach transport.close(). And flip `alive`
        // BEFORE releasing: the transport's close event fires synchronously
        // (rtc and loopback both) and the handler above would report our own
        // close() as "transport" — a host dropping a wrong-build guest would
        // announce LEFT {why: "transport"}.
        const was = alive;
        alive = false;
        release();
        if (!was) return;
        Log.info("net", "session close");
        fire(closeHandlers, "local");
      },
      stats: () => ({
        rtt: rtt(), offset: offset(), synced: synced(),
        samples: samples.length, alive, lastHeard: lastHeardAt,
        wireDrops: Object.assign({}, drops),
      }),
      // Test-only clock reads: the inverse conversion, and half the round trip.
      _test: Object.freeze({ localToPeer, lagMs: () => rtt() / 2 }),
    };
  }

  // autoPong(transport) — give a BARE transport endpoint the one peer
  // behaviour the near end cannot do without: answering PING with PONG.
  //
  // In a real connection both ends run this file, so a PING is always answered
  // and the near end reaches synced() inside one round trip. A bare endpoint —
  // which is what __apex.netLoopback hands the game as the far end — answers
  // nothing, so synced() stays false forever, every state packet lands in
  // heldState instead of the game, and the session still reports alive with a
  // fresh lastHeard. That is a silent "connected, no rival": no error, no
  // close, nothing on screen. Measured offline (scratch, no browser): 0 of 1
  // state packets delivered, stats {synced:false, samples:0, alive:true}.
  //
  // t1 must be the far end's own clock, not wire time, because the near end
  // computes offset = t1 - (t0 + rtt/2) to convert every peer timestamp. The
  // loopback delivers no arrival stamp, so pump() is wrapped to remember the
  // caller's `now` — the same fallback the session itself uses (lastNow).
  //
  // Lives here, not at the call site, because the PING/PONG wire format does.
  function autoPong(transport) {
    if (!transport || !transport.onMessage || !transport.send) return false;
    let lastNow = 0;
    const pump = transport.pump;
    if (pump) transport.pump = function (now) { lastNow = now; return pump.call(transport, now); };
    transport.onMessage((channel, data, at) => {
      if (channel !== NetTransport.STATE) return;
      const dv = NetSnapshot.toView(data);
      if (!dv || dv.byteLength < PING_BYTES || dv.getUint8(0) !== PING) return;
      transport.send(NetTransport.STATE,
        encodePong(dv.getUint32(1), dv.getFloat64(5), at != null ? at : lastNow));
    });
    return true;
  }

  return { create, autoPong, PING, PONG };
})();
Object.freeze(NetSession);
