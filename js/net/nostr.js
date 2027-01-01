/* NetNostr — the room-code rendezvous, over public Nostr relays. WHY NOSTR AND NOT A PUBLIC MQTT BROKER. The first version of this used the free public MQTT broke… */
"use strict";

const NetNostr = (function () {
  // Guest join of a fake/missing code must fail in the lobby in ~8–15 s, not
  // sit on "Looking for that room…" for two minutes (#1061). The HOST keeps
  // the code advertised longer — a friend typing an eight-letter code off another
  // screen takes tens of seconds, and lobby.js / INVITE ANOTHER reopen assume
  // ~120 s (HOST_TIMEOUT_MS). Sharing JOIN_TIMEOUT for both roles made live
  // hosts show "Nobody answered…" at 12 s while a late guest still joined
  // (apex-sha 3faf59d9 / build 14296). Not a relay event TTL.
  const JOIN_TIMEOUT_MS = 12000;
  const HOST_TIMEOUT_MS = 120000;
  // A `listen` exchange (transport.js ICE-restart answerer) holds ONE socket
  // set for this long. On JOIN_TIMEOUT it re-dialled all relays every 12 s for
  // the whole race: ~1,000 TLS handshakes and 300 PBKDF2 topics in 30 min
  // (perf hunt 6). onclose and the foreground return still reopen a dead socket.
  const LISTEN_TIMEOUT_MS = 300000;
  const REPLY_TIMEOUT_MS = 20000;   // guest: offer found -> answer published (build + ICE gather)
  const RELAY_CHECK_MS = 6000;
  const NO_RELAY_MAX_MS = 15000;   // < REPLY_TIMEOUT_MS
  const REPOST_MS = 5000;
  const MAX_HANDSHAKE_CHARS = 512 * 1024;
  const MAX_CONTENT_CHARS = Math.ceil((MAX_HANDSHAKE_CHARS + 28) / 3) * 4;
  const MAX_FRAME_CHARS = MAX_CONTENT_CHARS + 8192;
  const MAX_SEEN = 64;
  const MAX_SEEN_CHARS = MAX_CONTENT_CHARS * 2;
  const MAX_HEARD_ACTIVE = 4;
  // One relay socket may not hold the whole decrypt budget: a flood of unique
  // junk from one relay must not starve the offer another relay delivers.
  const MAX_ACTIVE_PER_SOURCE = 2;
  const SOURCE_BUDGET = 40;          // events one socket may deliver per window
  const SOURCE_WINDOW_MS = 10000;    // a real exchange sends a handful; over budget = flooding
  // created_at is signed by the sender's clock; far-future is never legitimate.
  const CREATED_FUTURE_SLACK_S = 300;
  // REQ strips `since` (device clock skew). Without a local floor a relay that
  // replays an earlier host session's offer would be answered. The sender signs
  // created_at with ITS clock and the floor is this device's, so the slack must
  // cover phone-to-phone skew: at 30 s a host 45 s behind was never heard.
  const OFFER_CREATED_SLACK_S = 300;
  // A REPLAYED OFFER IS NOT THE CURRENT ONE. Inside that slack a relay can
  // replay an offer the host already consumed for an earlier guest (the host
  // re-mints per joiner); answered, the host drops the answer as wrong_offer
  // and the join died at the connect timeout. With `reanswer` the guest
  // answers a DIFFERENT offer signed later by the host (its own clock, so
  // skew does not matter), a few times at most, and keeps listening for
  // one while its first answer is still unconnected.
  const REANSWER_MAX = 3;
  const REANSWER_WINDOW_MS = 60000;
  // A relay refusing OUR event for its timestamp: this device's clock is off
  // (strfry "created_at too early/late", khatru "too far off from the current
  // time", others "too old" / "expired"). Not the room code's fault.
  const CLOCK_REFUSAL = /created_at|too (?:old|early|late|far)|in the future|expired|timestamp|clock/i;
  const CLOCK_MESSAGE = "This device's clock looks wrong, so the room service is refusing its messages."
    + " Set the date and time to automatic and try again, or use the invite link or QR,"
    + " which do not depend on the clock.";

  let modPromise = null;

  // One import, shared by every caller, and only ever on demand.
  function load() {
    if (!modPromise) {
      modPromise = import("@trystero-p2p/nostr").catch((e) => {
        modPromise = null;                    // let a later attempt retry
        throw e;
      });
    }
    return modPromise;
  }

  const available = () => typeof WebSocket !== "undefined";

  function nostrLog(r) {
    if (r && r.ok) Log.info("net", "nostr ok");
    else if (r && (r.error === NetBytes.CODE.STOPPED || r.error === NetBytes.CODE.CANCELLED)) Log.info("net", "nostr " + r.error);
    else Log.warn("net", "nostr fail " + ((r && r.error) || "error"));
    return r;
  }

  // The topic must not be the code, NOR anything cheap to test a guessed code
  // against: topics are plaintext `x` tags on public relays, and a bare
  // SHA-256 of a ~30-bit code fell to brute force in minutes. The topic is
  // NetRendezvous.topic() — HKDF over the PBKDF2-stretched room key.

  /*
   * Meet in a room named by the code and trade one string for another.
   *
   * The two sides are NOT symmetric: the host can post its invite
   * immediately, but the guest cannot produce an answer until it has seen that
   * invite. So:
   *
   *   host   send: <invite>              resolves when the answer arrives
   *   guest  reply: offer => <answer>    resolves once its answer is posted,
   *                                      returning the offer it received
   *
   * `reply` may be async, because building an answer means setRemoteDescription
   * and a full ICE gather — seconds, not milliseconds.
   *
   * Returns {ok, payload} or a typed error. Never throws: this is the one part
   * of the game standing on somebody else's servers, and when they are down the
   * lobby has to fall back to the link, not break.
   */
  // OUR OWN RELAY LIST, not Trystero's.
  //
  // Its getRelays() picks a subset of its defaults DETERMINISTICALLY, from a
  // hash of the appId — so every player of this game draws the same handful,
  // for ever, and a bad draw is permanent. Ours was bad: measured from a real
  // browser, two of the four had dead DNS (koru.bitcointxoko.org,
  // relay02.lnfi.network), one timed out (communities.nos.social) and the
  // last answered 503 (relay.damus.io); no amount of retrying changes which
  // relays it asks.
  //
  // THE CRITERION IS NOT POPULARITY, it is whether a relay accepts events from
  // an UNKNOWN pubkey. Trystero signs with an ephemeral key generated per
  // session, so any relay gating on a web of trust, a paid account or a
  // whitelist rejects us permanently — offchain.pub answers "Policy violated
  // and pubkey is not in our web of trust", and no amount of retrying will
  // ever change that. A well-known relay is worth nothing here if it does not
  // take anonymous traffic, which is increasingly how the good ones survive
  // spam.
  //
  // Everything here is measured from a real browser, not chosen by
  // reputation; relay.nostr.band (handshake timeout) and offchain.pub
  // (web-of-trust gate) fail. Re-measured 2026-09-27 with
  // tools/net/nostr-probe.mjs (the only criterion that decides this: does the
  // relay OK an ephemeral kind-22222 event from an unknown pubkey?): nos.lol
  // (502) and relay.mostr.pub (301 on the WebSocket upgrade) fail;
  // relay.damus.io is back after its 503s. Dropped 2026-11-20 (#5989, decision
  // B2): nostr-pub.wellorder.net (NIP-11 503) and nostr.oxtr.dev (EVENT writes
  // failing "No space left on device"); none added in their place.
  //
  // They will all rot eventually — free infrastructure does — which is why the
  // list is overridable at runtime and why room codes are the BACKUP way in.
  // The invite link and QR need no third party and must stay the way in.
  const RELAYS = [
    "wss://relay.primal.net",
    "wss://nostr.mom",
    "wss://relay.snort.social",
    "wss://relay.damus.io",
    "wss://nostr.bitcoiner.social",
  ];

  // localStorage apex26.nostrRelays = ["wss://…", …] overrides the list above,
  // used verbatim — no wss:// is prefixed, so a ws://127.0.0.1 fixture works
  // through here and nowhere else.
  // A STORED OVERRIDE MUST NOT BE ABLE TO BRICK THE FEATURE. A list that
  // merely PARSES as a non-empty array can still hold a malformed entry, and
  // `new WebSocket(url)` on one throws SyntaxError — "The string did not match
  // the expected pattern" — which reads as "could not reach the room service".
  // One bad localStorage write (a copy-pasted debugging line's "wss://…"
  // placeholder is valid JSON and an invalid URL) would leave a device
  // permanently unable to use room codes, while the invite link (which
  // touches no relay) keeps working and hides it.
  //
  // So each entry is checked, bad ones are dropped rather than poisoning the
  // batch, and an override with nothing usable left falls back to the shipped
  // list instead of leaving the player with no relays at all.
  function validRelay(u) {
    if (typeof u !== "string" || !u) return false;
    try {
      const p = new URL(u).protocol;
      return p === "ws:" || p === "wss:";
    } catch (e) { return false; }
  }

  function relayUrls() {
    try {
      const raw = localStorage.getItem("apex26.nostrRelays");
      if (raw) {
        const list = JSON.parse(raw);
        if (Array.isArray(list)) {
          const good = list.filter(validRelay);
          // Deduped (#11625 m2): a repeated URL opened two sockets and skewed the rejected-relay count.
          if (good.length) return [...new Set(good)];
        }
      }
    } catch (e) { /* fall through to the shipped list */ }
    return RELAYS;
  }

  // Parse only bounded text. NIP-01 frames are JSON strings; coercing a Blob or
  // an arbitrary object with String() can allocate before we have measured it.
  function eventMatchesSubscription(ev, expectedTopic, expectedKind) {
    if (!ev || typeof ev !== "object" || expectedKind == null || ev.kind !== expectedKind) return false;
    const tags = ev.tags;
    if (!Array.isArray(tags)) return false;
    for (let i = 0; i < tags.length; i++) {
      const t = tags[i];
      if (Array.isArray(t) && t[0] === "x" && t[1] === expectedTopic) return true;
    }
    return false;
  }

  function readRelayFrame(data) {
    if (typeof data !== "string" || data.length > MAX_FRAME_CHARS) {
      return { close: true, message: null };
    }
    try { return { close: false, message: JSON.parse(data) }; }
    catch (e) { return { close: false, message: null }; }
  }

  function createBoundedInbox(consume, minCreatedAt) {
    const seen = new Set();
    let seenChars = 0, active = 0, failed = 0;
    const remember = (content) => {
      seen.add(content);
      seenChars += content.length;
      while (seen.size > MAX_SEEN || seenChars > MAX_SEEN_CHARS) {
        const oldest = seen.values().next().value;
        if (oldest == null) break;
        seen.delete(oldest);
        seenChars -= oldest.length;
      }
    };
    // Verdicts: true = handled (new, duplicate, or stale-by-created_at), "busy"
    // = over the decrypt cap — DROP the message but keep the socket (a relay
    // replaying history in a burst must not cost us every connection
    // mid-handshake), false = poison (non-string / empty / oversize) — the
    // caller closes that relay.
    const sources = new Map();
    const accept = (content, createdAt, src) => {
      if (typeof content !== "string" || !content || content.length > MAX_CONTENT_CHARS) return false;
      // Per-source flood budget: count every accepted frame, including stale
      // created_at drops, before decrypt. Past budget the relay is poison.
      const now = Date.now();
      let st = sources.get(src);
      if (!st) {
        if (sources.size >= 32) for (const [k, v] of sources) if (!v.active) sources.delete(k);
        st = { active: 0, n: 0, t0: now };
        sources.set(src, st);
      }
      if (now - st.t0 > SOURCE_WINDOW_MS) { st.t0 = now; st.n = 0; }
      if (++st.n > SOURCE_BUDGET) return false;
      // created_at must be a finite number, not from the future, and not older
      // than hostStartedAt − slack. Missing/garbage/future: drop without decrypt
      // (keep the socket); stale likewise.
      if (typeof createdAt !== "number" || !Number.isFinite(createdAt)) return true;
      if (createdAt > Date.now() / 1000 + CREATED_FUTURE_SLACK_S) return true;
      if (minCreatedAt != null && createdAt < minCreatedAt) return true;
      if (seen.has(content)) return true;
      if (active >= MAX_HEARD_ACTIVE || st.active >= MAX_ACTIVE_PER_SOURCE) return "busy";
      remember(content);
      active++; st.active++;
      Promise.resolve().then(() => consume(content, createdAt)).catch((e) => {
        // First failure per inbox only: a relay replaying history can repeat it per message.
        if (failed++ === 0) Log.warn("net", "nostr relay message handler failed:", e && e.message);
      }).finally(() => { if (sources.get(src) === st) { active--; st.active--; } });
      return true;
    };
    // A closed relay hands its decrypt slots back at once, so a flood that got
    // it closed cannot starve the next relay's offer. Its in-flight .finally
    // then finds a different (or no) entry and skips the decrement: it already
    // happened here, and a second one drove `active` negative (#7711 row 3).
    const dropSource = (src) => {
      const st = sources.get(src);
      if (!st) return;
      active -= st.active;
      st.active = 0;
      sources.delete(src);
    };
    return { accept, dropSource, stats: () => ({ seen: seen.size, seenChars, active }) };
  }

  /*
   * DIRECT RELAY EXCHANGE — the relays as a message bus, and nothing else.
   *
   * WHY THIS REPLACED THE TRYSTERO ROOM. Trystero is a peer-to-peer library:
   * joinRoom() uses the relays to bootstrap its OWN RTCPeerConnection, and
   * makeAction().send() then travels over THAT data channel. So our invite and
   * answer were riding a WebRTC connection in order to establish a WebRTC
   * connection — and the first one dies exactly when the second one starts.
   *
   * Measured, on real hardware, repeatedly: the offer reaches the guest (the
   * Trystero link is alive at that moment), the guest builds an answer, and
   * every attempt to send it back — targeted AND untargeted, retried for six
   * seconds — returns "Trystero: no peer with id … found". The room is empty.
   * The host then waits out its full two minutes on "Waiting for them to
   * join…" without ever starting ICE, which is why both peers looked deaf with
   * checks sent and nothing answering: nobody was there to answer.
   *
   * We never needed the peer connection. Two strings have to cross, once each,
   * and a relay is already a perfectly good place to leave a string. So this
   * publishes and subscribes DIRECTLY over our own WebSockets, using
   * Trystero's own framing helpers (createEvent/subscribe) so the events are
   * well-formed Nostr and the vendored signing is reused rather than
   * reimplemented.
   *
   * WHAT THE RELAYS SEE. The payload is sealed with AES-GCM under a key
   * derived from the room code (NetRendezvous.seal/open, v2 envelope: random
   * salt, slot name as AAD) and the topic is HKDF'd from the same stretched key. Offers and answers
   * use SEPARATE topics, so neither side ever reads its own message back.
   */
  async function directExchange(opts) {
    const { code, send, reply, token, onTick, mintOffer, onJoiner, onFail, listen, reanswer } = opts;
    Log.info("net", "nostr start");
    if (!available()) {
      return nostrLog(NetBytes.ERR(NetBytes.CODE.UNSUPPORTED,
               "This browser cannot reach the room service."));
    }
    let mod;
    try { mod = await load(); }
    catch (e) {
      const why = (e && (e.message || String(e))) || "unknown";
      return nostrLog(NetBytes.ERR(NetBytes.CODE.NO_MODULE,
               "Could not load the room service (" + why.slice(0, 90) + ")."
                      + " Use the invite link or QR instead.", { detail: why }));
    }

    const hosting = !reply;
    // The slot name is also the envelope's AAD (NetRendezvous.seal), so an
    // offer replayed onto the answer topic fails to open rather than being
    // mistaken for one.
    const mineSlot = hosting ? "offer" : "answer";
    const theirSlot = hosting ? "answer" : "offer";
    let mineTopic, theirTopic;
    try {
      mineTopic  = await NetRendezvous.topic(code, mineSlot);
      theirTopic = await NetRendezvous.topic(code, theirSlot);
    } catch (e) {
      return nostrLog(NetBytes.ERR(NetBytes.CODE.CRYPTO,
               "This browser could not protect the room code. Use the invite link instead."));
    }

    const sockets = [];
    const socketUrl = new Map();
    // Relays WE closed for a bad frame (readRelayFrame): never redialled this
    // exchange (#10164 m2). The backoff resets after 5 s up, so a relay that
    // poisons every connection used to loop for the whole window.
    const poisoned = new Set();
    let current = send || null;
    const rejectedBy = new Set();
    // Every event id WE signed (bounded): each publish() — the 5 s repost, a
    // new `current` — signs a NEW id, so tracking only the last
    // one made most OK=false replies invisible and a refusing relay silent.
    const pubIds = new Set();
    let subId = null;          // our REQ id, so a NIP-01 CLOSED for it is recognised
    let subKind = null;        // kinds[0] from our REQ — Trystero topicToKind(theirTopic)
    let advisedRejected = false;
    let clockRefused = false, advisedClock = false;   // a relay refused our event for its timestamp

    return new Promise((resolve) => {
      let done = false, settled = false;
      const shut = () => {
        for (const w of sockets) { try { w.close(); } catch (e) { /* already closing */ } }
        sockets.length = 0;
        if (unlisten) { unlisten(); unlisten = null; }
      };
      // Every deadline goes through later() so finish() can reclaim it — an
      // orphaned host-timeout timer otherwise retains this whole closure
      // (sockets, module, payloads) long after the exchange settled.
      // A fired or cancelled timer leaves the list, so a long listen with
      // flapping relays holds only live ids (#12889).
      const timers = [];
      const forget = (id) => { const i = timers.indexOf(id); if (i >= 0) timers.splice(i, 1); };
      const later = (fn, ms) => { const id = setTimeout(() => { forget(id); fn(); }, ms); timers.push(id); return id; };
      const cancel = (id) => { clearTimeout(id); forget(id); };
      let unlisten = null;   // the visibility listener's teardown (set once the sockets exist)
      let again = null;   // the reply's re-publish interval (heard, below)
      let expireTimer = null;
      const clearExpire = () => {
        if (expireTimer == null) return;
        cancel(expireTimer);
        expireTimer = null;
      };
      const finish = (r) => {
        if (done) return;
        done = true;
        clearInterval(tick); clearInterval(repost); clearInterval(again);
        for (const id of timers) clearTimeout(id);
        timers.length = 0;
        expireTimer = null;
        shut();
        nostrLog(r);
        if (!settled) { settled = true; resolve(r); return; }
        if (onFail) { try { onFail(r); } catch (e) { /* a caller bug must not re-throw into finish() */ } }
      };

      // The frame for `current` is sealed and signed ONCE: a socket that opens
      // sends the cached frame to itself alone (#9204 N4: every onopen used to
      // re-sign and broadcast, N signs and N² sends on a relay connect storm).
      // The repost and a new `current` sign afresh through publish().
      let cached = null;   // { text, frame: Promise<string|null>, sent: WeakSet<socket> }
      const build = async (text) => {
        try {
          const sealed = await NetRendezvous.seal(code, text, mineSlot);
          const frame = await mod.createEvent(mineTopic, NetBytes.bytesToB64(sealed));
          try {
            const parsed = JSON.parse(frame);
            if (parsed[1] && parsed[1].id) {
              pubIds.add(parsed[1].id);
              if (pubIds.size > 64) pubIds.delete(pubIds.values().next().value);
            }
          } catch (e) { /* non-fatal — OK tracking just won't fire */ }
          return frame;
        } catch (e) { return null; }
      };
      const entryFor = (text, fresh) => {
        if (fresh || !cached || cached.text !== text) {
          const entry = { text, frame: null, sent: new WeakSet() };
          entry.frame = build(text).then((f) => { if (!f && cached === entry) cached = null; return f; });
          cached = entry;
        }
        return cached;
      };
      const sendOnce = (entry, frame, w) => {
        if (w.readyState !== 1 || entry.sent.has(w)) return;
        entry.sent.add(w);
        try { w.send(frame); } catch (e) { /* socket died between the readyState check and send */ }
      };
      const publish = async (text) => {
        if (!text) return;
        const entry = entryFor(text, true);
        const frame = await entry.frame;
        if (!frame) return;
        for (const w of sockets) sendOnce(entry, frame, w);
      };
      const publishTo = async (w, text) => {
        const entry = entryFor(text, false);
        const frame = await entry.frame;
        if (frame && !done && cached === entry) sendOnce(entry, frame, w);   // a rotate() mid-sign: the new offer went out instead
      };

      const heard = async (b64, createdAt) => {
        let text = null;
        try {
          text = await NetRendezvous.open(code, NetBytes.b64ToBytes(b64), theirSlot);
        } catch (e) { text = null; }
        if (!text || done) return;                 // not ours, or too late

        if (hosting) {
          // An answer. Hand it over; the room stays open for more joiners.
          if (onJoiner) {
            Promise.resolve().then(() => onJoiner(null, text))
              .catch((e) => { Log.warn("net", "nostr joiner answer handler failed:", e && e.message); });
            return;
          }
          finish({ ok: true, payload: text });
          return;
        }
        // An offer, and we are the replying side.
        const at = typeof createdAt === "number" && Number.isFinite(createdAt) ? createdAt : -Infinity;
        if (answering) {
          // The same offer re-posted (each repost re-seals it), an older one, or
          // one arriving while an answer is still being built: not a new offer.
          if (!reanswer || replying || text === answeredText || !(at > answeredAt) || reanswers >= REANSWER_MAX) return;
          reanswers++;
          await answerOffer(text, at, true);
          return;
        }
        answering = true;
        await answerOffer(text, at, false);
      };
      const answerOffer = async (text, at, redo) => {
        answeredText = text; answeredAt = at;
        replying = true;
        // The 12 s JOIN window is for FINDING the offer (host re-posts every
        // 5 s). Left running it also covered build-answer + ICE gather (up to
        // 8 s with STUN blocked): a late offer lost the race, finish(expired)
        // ran and this returned without publishing. Found it: reply gets its
        // own deadline.
        let replyTimer = null;
        if (!redo) { clearExpire(); replyTimer = later(expire, REPLY_TIMEOUT_MS); }
        let out = null;
        try { out = await reply(text); } catch (e) { out = null; }
        replying = false;
        if (done) return;
        if (!out) {
          if (redo) return;   // the answer already on the wire stands
          answering = false;
          finish(NetBytes.ERR(NetBytes.CODE.REPLY_FAILED, "Could not answer that invite."));
          return;
        }
        // The answer is what a relay that (re)opens later is sent (onopen) and
        // what the 5 s repost re-signs: left unset on the guest, a relay that
        // came back after the reposts below never got it (#10164 m1).
        current = out;
        await publish(out);
        // Answer is on the wire: do not let any deadline kill the exchange
        // during the 5.2 s re-post window (a late find + answer used to land
        // past 12 s and codeJoin printed "Nobody answered…" while connected).
        clearExpire();
        if (replyTimer != null) cancel(replyTimer);
        // Publish it a few more times before leaving: a relay that dropped the
        // first copy must not cost the whole handshake, and this is cheap.
        let n = 0;
        clearInterval(again);
        const iv = again = setInterval(async () => {
          if (done || ++n > 3) { clearInterval(iv); return; }
          await publish(out);
        }, 1200);
        if (settled) return;
        if (settleTimer != null) cancel(settleTimer);
        settleTimer = later(() => {
          clearInterval(iv);
          if (!reanswer) { finish({ ok: true, payload: text }); return; }
          // Resolve now (the caller binds its connection), but keep hearing
          // offers until the caller cancels the token or the window ends.
          settled = true;
          resolve(nostrLog({ ok: true, payload: text }));
          later(() => finish(NetBytes.ERR(NetBytes.CODE.STOPPED, "")), REANSWER_WINDOW_MS);
        }, 5200);
      };
      let answering = false, replying = false, answeredText = null, answeredAt = -Infinity;
      let reanswers = 0, settleTimer = null;
      const expire = () => finish(NetBytes.ERR(NetBytes.CODE.EXPIRED,
        // Also what a build on another NetRendezvous.PROTOCOL sees: its topics
        // differ, so the two never meet — say what fixes that too. Lobby
        // codeJoin already surfaces why.message; keep this actionable.
        // A relay that refused us for our timestamp knows better than the code.
        clockRefused ? CLOCK_MESSAGE
          : "Nobody answered that code. Check the letters, or ask "
               + "your friend for a fresh one — if it keeps happening, both "
               + "reload the game and try a new code."));
      // Session start (unix s). Offers with created_at before this − slack are
      // ignored — `since` stays stripped so a fast phone clock still hears a
      // live host, but a relay replaying an earlier host session is not answered.
      const hostStartedAt = Math.floor(Date.now() / 1000);
      const inbox = createBoundedInbox(heard, hostStartedAt - OFFER_CREATED_SLACK_S);

      // Guest: once answering, stop the looking tick — lobby onTick used to
      // overwrite Connected during the 5.2 s answer re-post (build 14296).
      // Host keeps ticking ("Waiting for them…") for the whole host window.
      const tick = setInterval(() => {
        if (token && token.cancelled) finish(NetBytes.ERR(NetBytes.CODE.CANCELLED, ""));
        else if (onTick && !answering) {
          try { onTick(); } catch (e) { /* a caller bug must not stop the exchange */ }
        }
      }, 1000);

      const repost = setInterval(() => { if (!done && current) publish(current); }, REPOST_MS);

      const windowMs = listen && !hosting ? LISTEN_TIMEOUT_MS : (hosting ? HOST_TIMEOUT_MS : JOIN_TIMEOUT_MS);
      const startedAt = Date.now(), deadlineAt = startedAt + windowMs;
      expireTimer = later(expire, windowMs);

      let opened = 0;
      // ONE SOCKET PER RELAY, REOPENED WHEN IT DIES. A phone host switches to
      // a messaging app to send the code; the browser suspends the page and
      // closes its WebSockets; nothing here ever reopened them, so the room
      // was deaf for the rest of its two minutes and the host was told
      // "Nobody joined" — for a socket that died, not a friend who did not
      // come. onclose reopens with backoff (onopen re-subscribes and
      // re-publishes), and a return to the foreground reopens at once.
      const RECONNECT_MS = [1000, 2000, 4000, 8000, 15000];
      const connect = (url, attempt) => {
        if (done || poisoned.has(url)) return;
        let w;
        try { w = new WebSocket(url); } catch (e) {
          const n = Math.min(attempt, RECONNECT_MS.length - 1);
          later(() => { if (!done && !sockets.some((s) => socketUrl.get(s) === url)) connect(url, attempt + 1); }, RECONNECT_MS[n]);
          return;
        }
        sockets.push(w);
        socketUrl.set(w, url);
        let openAt = 0;
        w.onopen = () => {
          opened++;
          openAt = Date.now();   // backoff resets at close, and only for a socket that stayed up (a flapping relay keeps backing off)
          if (!subId) subId = "s" + Math.floor(Date.now() % 1e6);
          try {
            // Trystero stamps the REQ with `since: now()` — THIS device's clock,
            // and a relay applies it to live events too, so a phone a few
            // minutes fast never heard an offer a correct host stamped. The
            // kind is ephemeral: nothing old can arrive, `since` filters
            // nothing but our friend.
            const req = JSON.parse(mod.subscribe(subId, theirTopic));
            if (req[2]) {
              if (Array.isArray(req[2].kinds) && req[2].kinds.length) subKind = req[2].kinds[0];
              delete req[2].since;
            }
            w.send(JSON.stringify(req));
          } catch (e) { /* socket died between open and send */ }
          if (current) publishTo(w, current);
        };
        w.onclose = () => {
          const i = sockets.indexOf(w);
          if (i >= 0) sockets.splice(i, 1);
          socketUrl.delete(w);
          // A closed refuser no longer counts against the live set (#11168).
          rejectedBy.delete(url);
          inbox.dropSource(w);
          if (done || poisoned.has(url)) return;
          if (openAt && Date.now() - openAt >= 5000) attempt = 0;
          const n = Math.min(attempt, RECONNECT_MS.length - 1);
          later(() => { if (!done && !sockets.some((s) => socketUrl.get(s) === url)) connect(url, attempt + 1); }, RECONNECT_MS[n]);
        };
        const poison = () => {
          poisoned.add(url);
          try { w.close(); } catch (e) { /* already closing */ }
        };
        w.onmessage = (ev) => {
          const frame = readRelayFrame(ev.data);
          if (frame.close) { poison(); return; }
          const m = frame.message;
          // Array.isArray, not a bare index: JSON.parse("null") succeeds INSIDE
          // the try and `null[0]` then threw out of the handler — past the
          // module's "never throws" promise and onto index.html's window error
          // listener, which paints a full-screen error overlay over the lobby.
          // NIP-01 frames are arrays anyway, so this is also the shape check.
          if (!Array.isArray(m)) return;
          if (m[0] === "OK" || m[0] === "CLOSED") {
            const who = socketUrl.get(w) || String(opened);
            // The relay's own words: String() on a hostile object throws out of this handler (#16069).
            const why = typeof m[3] === "string" ? m[3] : "";
            // OK=false on one of OUR events is a refusal whatever the wording
            // (only "duplicate:" is benign — it means the relay HAS it), and a
            // CLOSED for our REQ means we will never hear the other side here.
            const refused =
              (m[0] === "OK" && pubIds.has(m[1]) && m[2] === false && !/^duplicate:/i.test(why)) ||
              (m[0] === "CLOSED" && subId && m[1] === subId);
            if (refused) {
              rejectedBy.add(who);
              if (m[0] === "OK" && CLOCK_REFUSAL.test(why)) { clockRefused = true; adviseClock(); }
              maybeAdviseRejected();
            }
            return;
          }
          if (m[0] === "EVENT") {
            const ev = m[2];
            if (!ev || typeof ev.content !== "string") return;
            if (subId && m[1] !== subId) return;
            if (!eventMatchesSubscription(ev, theirTopic, subKind)) return;
            if (inbox.accept(ev.content, ev.created_at, w) === false) {
              // A flood budget trip closes but may redial: a burst can be one-off.
              try { w.close(); } catch (e) { /* already closing */ }
            }
          }
        };
        w.onerror = () => {};
      };
      for (const url of relayUrls()) connect(url, 0);
      const onVisible = () => {
        if (done || typeof document === "undefined" || document.hidden) return;
        for (const url of relayUrls()) if (!sockets.some((s) => socketUrl.get(s) === url)) connect(url, 0);
      };
      if (typeof document !== "undefined" && document.addEventListener) document.addEventListener("visibilitychange", onVisible);
      unlisten = () => { try { if (typeof document !== "undefined" && document.removeEventListener) document.removeEventListener("visibilitychange", onVisible); } catch (e) { /* no document */ } };

      // "Every live relay refused us" — advisory, once. Evaluated on every
      // refusal AND at RELAY_CHECK_MS: the one-shot check alone ran at 6 s,
      // before a replying guest had published anything, so a guest whose
      // answer every relay blocked was never told.
      const maybeAdviseRejected = () => {
        if (done || advisedRejected || !onFail) return;
        const live = sockets.filter((w) => w.readyState === 1).length;
        if (!live || rejectedBy.size < live) return;
        advisedRejected = true;
        if (clockRefused) { adviseClock(); return; }   // the cause is known: say that, not "this code"
        try {
          onFail(NetBytes.ERR(NetBytes.CODE.ALL_REJECTED,
            "Every room relay is refusing this code. It may still connect —"
                   + " if it does not, use the invite link or QR, which need no"
                   + " third party.", { advisory: true }));
        } catch (e) { /* a caller bug must not re-enter this advisory path */ }
      };
      // One relay is enough to say so: they all read the same clock of ours.
      const adviseClock = () => {
        if (done || advisedClock || !onFail) return;
        advisedClock = true;
        try { onFail(NetBytes.ERR(NetBytes.CODE.CLOCK_SKEW, CLOCK_MESSAGE, { advisory: true })); }
        catch (e) { /* a caller bug must not re-enter this advisory path */ }
      };
      later(maybeAdviseRejected, RELAY_CHECK_MS);

      // Nothing to publish yet? Mint it now rather than waiting for an arrival.
      if (!current && mintOffer) {
        Promise.resolve(mintOffer(null)).then((o) => {
          if (!done && o) { current = o; publish(o); }
        }).catch((e) => { Log.warn("net", "nostr offer mint failed, room has nothing to publish:", e && e.message); });
      }

      // A CONNECTING socket (readyState 0) is pending: no_relay waits for all closed, or NO_RELAY_MAX_MS.
      const checkNoRelay = () => {
        if (done) return;
        if (sockets.some((w) => w.readyState === 1)) return;
        const elapsed = Date.now() - startedAt;
        if (sockets.some((w) => w.readyState === 0) && elapsed < NO_RELAY_MAX_MS) {
          later(checkNoRelay, Math.min(RELAY_CHECK_MS, NO_RELAY_MAX_MS - elapsed));
          return;
        }
        finish(NetBytes.ERR(NetBytes.CODE.NO_RELAY,
          "Could not reach any room service — this network may be blocking it."
                 + " Use the invite link or QR instead."));
      };
      later(checkNoRelay, RELAY_CHECK_MS);

      if (onJoiner && !settled) {
        settled = true;
        nostrLog({ ok: true, subscribed: true });
        resolve({
          ok: true, subscribed: true, startedAt, deadlineAt,
          rotate: (next) => {
            current = next || null;
            if (!current && mintOffer) {
              return Promise.resolve(mintOffer(null)).then((o) => {
                if (!done && o) { current = o; return publish(o); }
              }).catch((e) => { Log.warn("net", "nostr offer re-mint on rotate failed:", e && e.message); });
            }
            return publish(current);
          },
          stop: () => finish(NetBytes.ERR(NetBytes.CODE.STOPPED, "")),
          // Host callers stop the code window once an answer is accepted
          // (lobby stopCodeWait, phone pad #16305) — not on every decrypt.
          cancelExpiry: () => clearExpire(),
        });
      }
    });
  }

  // directExchange is the public room API (not a full Trystero joinRoom /
  // makeAction / onPeerJoin — that path dies when our PC starts; see the
  // directExchange header). RELAY_CHECK_MS / load / validRelay stay module-local.
  return { JOIN_TIMEOUT_MS, HOST_TIMEOUT_MS, LISTEN_TIMEOUT_MS, available, directExchange,
    RELAYS, relayUrls,
    MAX_CONTENT_CHARS, MAX_FRAME_CHARS, MAX_SEEN, MAX_SEEN_CHARS, MAX_HEARD_ACTIVE, OFFER_CREATED_SLACK_S,
    REANSWER_MAX, CLOCK_REFUSAL,
    readRelayFrame, createBoundedInbox };
})();
Object.freeze(NetNostr);
