/* NetLobby — getting two people into the same race, with no server. This is the piece that makes multiplayer usable by a person rather than by __apex. It owns the… */
"use strict";

const NetLobby = (function () {
  const CONNECT_TIMEOUT_MS = 60000;

  function create(G, deps = {}) {   // deps: game.js's raceSettings + qualiNet, handed in, not relayed on G (#6496)
    Log.info("net", "lobby create");
    const rs = () => deps.raceSettings || {}, qn = () => deps.qualiNet || {};
    const $ = (id) => document.getElementById(id);
    const transports = new Map();
    let transport = null;                  // the pending one, mid-handshake
    let raceHeld = false, tearingDown = false; // stop("local") after finishStart ≠ peer leave
    let nextGuestId = 0;
    let codeRoom = null;
    // The room code we closed while a guest's answer negotiates, and must
    // reopen once that connection is up (see onJoiner: one negotiation in
    // flight at a time). Null when we are not hosting a room.
    let codeReopen = null;
    let _answersSeen = null;   // {code, set}: answers already taken for this room code (see codeHost)
    let codeReopenTimer = null;        // the pending 250 ms reopen — owned, cancellable
    let codeRoomCode = null;           // the code codeRoom (or a pending reopen) advertises
    // The code INVITE ANOTHER or friend qualifying stopped, or a FULL room's: CLOSE (#2197), a link guest
    // settling, a freed seat (#14497) or BACK from the sheet reopens it, since the host was last told it is "still open".
    let codeParked = null;
    let codeOpening = null;            // {code, gen}: a quiet codeHost not advertising yet (codeRoom still null)
    const openingCode = () => (codeOpening && operationCurrent(codeOpening.gen) ? codeOpening.code : null);
    // The code the host still counts as open: advertised, reopening, held for a joiner mid-ICE, or parked.
    const liveCode = () => ((codeRoom || codeReopenTimer) ? codeRoomCode : openingCode() || codeReopen || codeParked);
    let codeRotateDue = false;         // a remove landed mid-handshake: the next reopen mints a NEW code (#6622)
    const mintGuestId = () => "g" + (++nextGuestId);
    let pendingId = null;
    const MAX_GUESTS = 3;
    let role = null;
    let backBtn = null;                  // the lobby's BACK, built beside CLOSE by wire()
    const EVICT_GRACE_MS = 1500;         // removeGuest: wait this long for the guest's close (its ack)
    const hostEvictingIds = new Set();   // guest ids the host is removing (stay in room, fresh code)
    let hostRemovedMe = false;           // guest: host sent LEFT { evicted } before the transport died
    let pollTimer = null;
    const replacing = new WeakSet(); // Keep watching for OPEN, but let a replacement finish gathering before failing the join.
    // Clear AND null: a bare clearInterval leaves the stale handle truthy, which onFail reads as an armed watcher.
    function stopPoll() { clearInterval(pollTimer); pollTimer = null; }
    // Pending-attempt fail tag: waitForOpen prefers this over failureMsg TURN copy.
    // 'expired' | 'no_relay' | 'ice' | null
    let failReason = null, failReasonMsg = null;
    let statusText = "";
    // Every user-started async flow owns one generation. Camera permission,
    // relay discovery and ICE gathering can all resolve after the player has
    // backed out or started a different route; a late continuation must not
    // repaint the new screen or attach itself to its transport.
    let operationGeneration = 0;
    const beginOperation = () => ++operationGeneration;
    const operationCurrent = (gen) => gen === operationGeneration;
    const cancelledResult = () => NetBytes.ERR(NetBytes.CODE.CANCELLED);
    const invalidateOperations = () => { operationGeneration++; };
    // Room state, declared before the closures below that read it (#10228 m2).
    // peerId -> profile, and peerId -> ready. A guest's one peer is the host,
    // filed under PEER_ONE; a host files each guest under its minted "gN" id.
    const PEER_ONE = "peer";
    // Rates (per connection, per window) are NetWire.RATES: roster 5, QUALI + QLIVE
    // together 12 (a guest's relay link 48), qabort 2 — a guest leaves the sheet once.
    const QABORT = NetWire.LOBBY_EV.QABORT;   // bidirectional quali cancel (lobby-local; wire-schema.js)
    const QGO = NetWire.LOBBY_EV.QGO;         // host→guest "quali is over, I am starting the race"
    let qualiAborted = false;  // this guest backed out of friend quali and is waiting in the room for the host
    const _peers = new Map();
    const _ready = new Map();
    const _verify = new Map();   // connection id -> 4-letter code from both DTLS fingerprints
    // Ids whose code this player ticked CODES MATCH for: READY waits for every one (#5313).
    const _verified = new Set();
    let selfReady = false;
    let starting = false;   // a START in flight: a second tap must not re-send GO (#10158 m1)
    let settingsRevision = 0, settingsFingerprint = null, settingsAccepted = true, settingsNeedsReady = false;
    const rosterTimers = new Map();
    const settingsCurrent = () => settingsAccepted && !rosterTimers.has("settings");
    // Rank 0 is the host; a guest's rank is its join order, which the host
    // tells it in its HELLO (`rank`). Until told, a guest yields to everyone.
    let myRank = Infinity;
    const joinRank = (id) => Number(String(id).slice(1)) || 0;   // "gN" (mintGuestId) -> N
    const { TEAM_OF, span, replace, summaryRow } = LobbyRoster;
    let friendQualifying = false;
    let buildGen = 0, hostGrid = null, hostGoing = false;   // finishStart's build (inRace() is false until the countdown); the grid of a host that started while we qualify (#14496)
    let gridWait = false, hostFailed = false;   // guest: off the sheet before the host, so in the room until its grid arrives (#16372 n1); the host's start threw during our build
    const building = () => buildGen !== 0 && operationCurrent(buildGen);
    const racingNow = () => (friendQualifying && !gridWait) || building() || !!(typeof UiLayers !== "undefined" && UiLayers && UiLayers.inRace && UiLayers.inRace());
    const sessions = new Map();
    let session = null;
    const allSessions = () => [...sessions.values()];
    let pumpTimer = null;
    let codeWait = null;                 // cancel token for the polling loop
    let urlInvite = null;          // the code last opened from the URL
    let deferredInvite = null;     // a link that arrived while in a room: CLOSE opens it

    // The lobby's static shell nodes (index.html), keyed by role. els() caches
    // them per lobby open (open() and close() drop the cache): renderRoom and
    // its 20+ callers ran ~35 getElementById per call (#12887). A missing node
    // stays a lookup, so a late-built one is still found.
    const EL_IDS = {
      screen: "vsfriend",
      pick: "vs-pick", hosting: "vs-hosting", joining: "vs-joining",
      room: "vs-room", roomStep: "vs-room",
      code: "vs-code",
      codeHead: "vs-code-head", codeHint: "vs-code-hint",
      codeShow: "vs-code-show", codeValue: "vs-code-value",
      codeInputWrap: "vs-code-input", codeIn: "vs-code-in",
      raceSummary: "vs-race-summary", raceNote: "vs-race-note",
      editRace: "vs-edit-race", editCar: "vs-edit-car",
      roster: "vs-roster", playerCount: "vs-player-count",
      ready: "vs-ready", start: "vs-start", inviteMore: "vs-invite-more",
      invite: "vs-invite", inviteIn: "vs-invite-in",
      answer: "vs-answer", answerIn: "vs-answer-in",
      answerHint: "vs-answer-hint", answerActions: "vs-answer-actions",
      answerWait: "vs-answer-wait", answerRaw: "vs-answer-raw",
      answerQrWrap: "vs-answer-qr-wrap", answerQr: "vs-answer-qr",
      scan: "vs-scan", scanVideo: "vs-scan-video",
      status: "vs-status",
    };
    let elCache = null;
    const dropEls = () => { elCache = null; };
    const els = () => {
      const c = elCache || (elCache = {});
      for (const k in EL_IDS) if (!c[k]) c[k] = $(EL_IDS[k]);
      return c;
    };

    // #vs-status is a polite live region. `busy` marks a TICKING message (the
    // connect counter): aria-busy holds the announcement until the state
    // settles, instead of a screen reader reading "Connecting… 7s" every second.
    // Unchanged text is not rewritten — the 4 Hz polls re-said the same line.
    let sayGen = 0;   // bumps per say(): a late prompt checks nothing was said since it began
    function say(msg, isError, busy) {
      sayGen++;
      statusText = msg || "";
      // Direct lookup: say() fires from 4 Hz polls and 1 Hz relay ticks, before open() too.
      const e = document.getElementById("vs-status");
      if (!e) return;
      if (typeof e.setAttribute === "function") {
        if (busy) e.setAttribute("aria-busy", "true");
        else e.removeAttribute("aria-busy");
      }
      if (e.textContent !== statusText) e.textContent = statusText;
      e.classList.toggle("vs-error", !!isError);
    }

    // Focus follows the step: hiding the section that held the pressed button
    // (HOST A RACE -> #vs-hosting, …) left a keyboard or pad player on <body>.
    const has = (box, el) => !!(box && el && typeof box.contains === "function" && box.contains(el));
    const focusInto = (host) => {
      const a = document.activeElement;
      const lobby = document.getElementById("vsfriend");
      if (!host || host.hidden || (a && a !== document.body && lobby && !has(lobby, a))) return;
      if (has(host, a)) return;
      const t = typeof TopModal !== "undefined" && TopModal.landing ? TopModal.landing(host) : null;
      if (t) { try { t.focus({ preventScroll: true }); } catch (_) { t.focus(); } }
    };
    let deferredInviteButton = null;
    function show(step) {
      const e = els(), was = shownStep(e);
      for (const k of ["pick", "hosting", "joining", "room", "code"]) if (e[k]) e[k].hidden = (k !== step);
      // BACK and Escape return from invite substeps without leaving the room.
      if (backBtn) backBtn.hidden = step === "room" || (step === "pick" && !transports.size);
      if (e.screen) e.screen.setAttribute("data-esc-close", backBtn && !backBtn.hidden ? "vs-back" : "vs-close");
      if (deferredInviteButton) deferredInviteButton.hidden = !deferredInvite;
      if (was !== e[step] && e.screen && !e.screen.hidden && typeof Screens !== "undefined" && Screens.scrollTop) Screens.scrollTop(e.screen); focusInto(e[step]);   // a NEW step starts at the top (G577); a re-show keeps the reader's place
    }
    const shownStep = (e) => ["pick", "hosting", "joining", "room", "code"].map((k) => e[k]).find((x) => x && !x.hidden);
    const {
      resolveCode, deliver, scan, stopScan, pasteInto, copy, handOff,
      drawQr, drawAnswerQr, shareInvite, shareAnswer, canShare, resetSteps,
    } = LobbyCodes.create({
      els, $, say, makeAnswer, acceptAnswer, cancelledResult,
      getOperation: () => operationGeneration,
      has, focusInto, shownStep,
    });

    function localProfile() {
      const team = Teams.LIST[G.teamIdx] || Teams.LIST[0];
      let setup = null;
      try { setup = G.getTeamParts ? G.getTeamParts(team.id) : null; } catch (e) { setup = null; }
      return {
        team: team.id,
        driver: G.driverIdx || 0,
        parts: setup,   // no livery here: this is also what an invite CODE carries (helloProfile adds it)
      };
    }
    const helloProfile = () => LobbyRoster.withLivery(localProfile(), G);   // HELLO alone carries the paint job (#5037)

    // Turn a peer's declared ids into multipliers, locally. Falls back to the
    // team's factory numbers if anything about the setup does not resolve —
    // a rival with an odd save must still be raceable.
    // THE BUDGET IS CHECKED HERE TOO. Ids-not-multipliers stops a peer
    // declaring {cornering: 9}, but every top-tier id at once is a legal set
    // of ids that no garage would let a player afford; resolving it as sent
    // was simply a faster car. Over Parts.BUDGET the whole setup is the
    // factory one — a partial trim would have to pick which upgrade to keep,
    // and that is a choice the peer should have made in their own garage.
    function modsFromProfile(p) {
      if (!p || !p.team) return null;
      const team = Teams.LIST.find((t) => t.id === p.team);
      if (!team) return null;
      try {
        let parts = p.parts || Parts.getFactorySetup(team);
        if (Parts.getCost(parts, team) > Parts.freeBudget(team)) parts = Parts.getFactorySetup(team);
        return G.modsFor(team, parts);
      } catch (e) { return null; }
    }

    // How a transport gets made is injectable, for the same reason the wire
    // itself is: a test must be able to exercise this screen without building
    // a real RTCPeerConnection. That is not a convenience — a PC whose ICE
    // never completes (a sandboxed CI browser, a locked-down network) spins
    // indefinitely, so a test that constructs one does not fail, it HANGS.
    let makeTransport = (o) => NetTransport.rtc(o);
    function setTransportFactory(fn) { makeTransport = fn || ((o) => NetTransport.rtc(o)); }

    // THE RELAY HAS TO ARRIVE BEFORE THE CONNECTION IS BUILT. An RTCPeerConnection's
    // iceServers are fixed at construction, and prefetchIce() is a FETCH (~200 ms): a
    // transport built right after open() gathers with STUN only, while hasRelay() turns
    // true for everything that asks later. stats().turn is stamped from the iceServers
    // THIS PC was built with, so failureMsg cannot lie either way. Awaited here, the one
    // choke point every path goes through: memoised, never rejects, and no relay is fine.
    // …BUT NEVER AT THE COST OF THE SCREEN OPENING: with no route to the credentials host
    // (a captive portal, a firewall, a CI browser) a bare await left #vs-room unopened. So
    // it is a RACE: with the relay if it arrived in time, without it if not.
    const ICE_WAIT_MS = 2500;
    function readyIce() {
      let p = null;
      try { p = NetTransport.prefetchIce && NetTransport.prefetchIce(); } catch (e) { p = null; }
      if (!p || typeof p.then !== "function") return Promise.resolve();
      return Promise.race([
        p.catch((e) => { Log.debug("net", "ICE prefetch rejected, joining without relay:", e && e.message); return null; }),
        new Promise((r) => setTimeout(r, ICE_WAIT_MS)),
      ]);
    }

    function tagFailReason(reason, message) {
      if ((failReason === "expired" || failReason === "no_relay") && reason === "ice") return;
      failReason = reason;
      if (message) failReasonMsg = message;
    }
    function clearFailReason() { failReason = null; failReasonMsg = null; }
    function sayConnectFail(st, secs) {
      if (failReason === "expired" || failReason === "no_relay") {
        say(failReasonMsg || (failReason === "expired"
          ? "The room code has expired — INVITE ANOTHER makes a new one."
          : "Could not reach any room service. Use the invite link or QR instead."), true);
        return;
      }
      tagFailReason("ice");
      say(failureMsg(st, secs), true);
    }

    function newTransport(asRole, prepared) {
      dropPending();
      clearFailReason();
      role = asRole;
      if (asRole === "guest") { settingsAccepted = false; settingsNeedsReady = true; selfReady = false; }
      pendingId = asRole === "host" ? mintGuestId() : PEER_ONE;
      transport = prepared || makeTransport({ role: asRole, name: asRole });
      if (!transport) {
        say("This browser cannot do WebRTC, so it cannot race a friend.", true);
        return null;
      }
      const id = pendingId;
      transport.onClose((why) => {
        // Belt and braces: the transport that emitted close has already
        // released itself, but close it BEFORE the map delete so a future
        // close-emitter that does not self-release cannot leak past
        // teardown()'s sweep.
        const wasIn = transports.has(id) || sessions.has(id);
        const tGone = transports.get(id);
        const wasHostEvict = !!(tGone && tGone._hostEvict) || hostEvictingIds.has(id);
        const wasHostEvictGuest = hostRemovedMe || !!(tGone && tGone._hostRemovedMe);
        if (tGone && tGone._evictTimer) { clearTimeout(tGone._evictTimer); tGone._evictTimer = null; }
        if (tGone) { try { tGone.close(); } catch (e) { /* already gone */ } }
        transports.delete(id);
        const s = sessions.get(id);
        if (s) { try { s.close(); } catch (e) { /* already gone */ } }
        sessions.delete(id);
        _peers.delete(id); _ready.delete(id); _verify.delete(id); _verified.delete(id);
        clashDrop(id);
        // Never connected: waitForOpen() just said which failure it was; this ran inside its dropPending() and overwrote it.
        if (!wasIn) { Log.info("net", "pending transport closed " + id); return; }
        if (hostEvictingIds.has(id)) hostEvictingIds.delete(id);
        if (tearingDown) return;
        Log.info("net", "peer leave " + id + (why ? " " + why : ""));
        session = [...sessions.values()][0] || null;
        // A remove whose close lands during friend qualifying: the code parked for its BACK must rotate (#14538).
        if (wasHostEvict && role === "host" && friendQualifying && codeParked) codeRotateDue = true;
        // OCCUPANCY IS TRANSPORTS, NOT LOBBY SESSIONS: finishStart() hands the sessions map to NetPlay and
        // clears it, so gating on it made every mid-race drop look like an empty room.
        if (!transports.size) {
          clearInterval(pumpTimer); pumpTimer = null;
          // In the race (finishStart emptied sessions) the rival is now AI; in the ROOM the room is simply over.
          const racing = racingNow();
          // Relayed profiles ("g2", "g3"…) are keyed by the host's ids, not
          // this transport's, so the delete above missed them. Clear them in
          // BOTH branches: during friend quali QualiNet.waiting() reads
          // roomState().peers and would wait forever for a lap the gone host
          // can no longer relay (2p never saw it — no relayed roster).
          _peers.clear(); _ready.clear(); selfReady = false; clashClear();
          if (raceHeld && why === "local") { raceHeld = false; return; } // local quit (in/after race): onStop restores
          raceHeld = false;
          if (racing) {
            say(role === "guest" ? "Host left — rivals are now AI. Keep racing." : "Connection closed.", true);
          } else if (wasHostEvict && role === "host") {
            // The host removed the last guest — not a natural leave. Stay in the
            // waiting room, free the seat, and rotate the room code so the
            // evicted player cannot walk back in on the old one.
            selfReady = false;
            if (rs().setNetRoom) rs().setNetRoom(true);
            // Only a CODE room rotates: a link/QR room never advertised one, and
            // minting it here left a public code up to expire later (H3-7).
            const hadCode = !!liveCode();
            stopCodeWait();
            dropPending();
            codeReopen = null; clearTimeout(codeReopenTimer); codeReopenTimer = null;
            _answersSeen = null;
            say("Player removed — invite someone new when you are ready.");
            show("room");
            if (hadCode) rotateRoomAfterEvict();
            renderRoom();
            if (qn().refreshQualiGate) qn().refreshQualiGate();
            return;
          } else {
            // Drop the room's rule notes: a same-revision rejoin kept "Host changed …" (#10158 m2).
            myRank = Infinity; restoreOwnRules(); resetRoomRules(); dropQualiFlags();
            if (rs().setNetRoom) rs().setNetRoom(false);
            // …and stop ADVERTISING it: the code onConnected reopened (and its
            // pending transport) would answer the old code and pull us back in.
            // A codeHost()/host() still in flight must not go live behind the pick (#14538); no build owns the generation here.
            invalidateOperations(); sealRoom(); stopScan();   // a camera INVITE ANOTHER opened must not outlive the room (#2200)
            show("pick");
            // inviteAnother() hid these; the pick is a fresh start, as open().
            if ($("vs-join")) $("vs-join").hidden = false;
            if ($("vs-code-join")) $("vs-code-join").hidden = false;
            say(role === "guest"
              ? (wasHostEvictGuest ? "The host removed you from the room." : "The host left the room.")
              : "Your friend left the room.", true);
            hostRemovedMe = false;
            if (tGone) tGone._hostRemovedMe = false;
          }
        } else {
          say(wasHostEvict && role === "host"
            ? "Player removed. The rest of you are still in."
            : "A player left. The rest of you are still in.");
          // Guests learned of each other only through this host's relay, so
          // only the host can tell them one is gone: their roster kept the
          // leaver forever — the quali gate waited on a lap that never came,
          // and the start seated a net-owned car no packet would ever move.
          // Mid-race NetPlay already owns race-phase LEFT (wire id); this
          // lobby-phase LEFT is for the waiting room / friend quali roster.
          if (role === "host") {
            for (const sess of sessions.values()) {
              try { sess.sendEvent(NetPlay.EV.LEFT, { from: id }); } catch (e) { /* a dead session is its own close */ }
            }
          }
          // A removed player must not walk back in on the code onConnected reopened.
          // Another guest mid-ICE (codeReopen) or a parked code: rotating now drops that handshake, so the reopen rotates.
          if (wasHostEvict && role === "host" && !racingNow()) {
            if (codeRoom || codeReopenTimer || openingCode()) rotateRoomAfterEvict(); else if (codeReopen || codeParked) codeRotateDue = true;
          }
          // A full room's seat is free (#4820). A pending invite or INVITE ANOTHER's steps reopen it themselves.
          if (codeParked && !transport && role === "host" && !racingNow() && els().roomStep && !els().roomStep.hidden) reopenRoom(true);
        }
        renderRoom(); if (qn().refreshQualiGate) qn().refreshQualiGate();
      });
      return transport;
    }

    // Throw away an in-flight handshake without touching anybody connected.
    function dropPending() {
      // ONLY cancel a watcher that belonged to the transport being dropped.
      // Unconditional, this cancelled a watcher armed BEFORE the transport
      // existed — which is now the normal order, because host()/join() await
      // the relay credentials first and callers arm the watcher immediately
      // after clicking. The room then never opened: fourteen specs, and a
      // player who would have reported that the button does nothing.
      if (transport) stopPoll();
      if (transport && !transports.has(pendingId)) {
        try { transport.close(); } catch (e) { /* already gone */ }
      }
      transport = null;
      pendingId = null;
    }

    function noConnectionMsg() {
      return NetTransport.supported()
        ? "That attempt has ended. Tap HOST A RACE or JOIN A FRIEND to start over."
        : "This browser cannot do WebRTC, so it cannot race a friend.";
    }

    // The fragment is consumed by the lobby that HANDLED it. A link that arrived
    // while this one was busy (racing, in a room) was deferred, not handled —
    // consuming it on close threw away the invite the player is about to open.
    function consumeHandledInvite() {
      const now = NetHandshake.inviteFromUrl();
      if (now && now !== urlInvite) return false;   // a boot-time link always set urlInvite (wire → openFromUrl)
      return NetHandshake.consumeInviteUrl();
    }

    function teardown() {
      tearingDown = true; raceHeld = false;
      consumeHandledInvite(); stopPoll();
      clearInterval(pumpTimer); pumpTimer = null;
      for (const timer of rosterTimers.values()) clearTimeout(timer);
      rosterTimers.clear();
      starting = false; resetRoomRules();
      clearFailReason();
      // onJoiner stamps codeReopen before waitForOpen; a failed ICE then
      // teardowns with nobody connected — leaving the string made the next
      // unrelated onConnected quietly reopen that dead room code.
      codeReopen = null; codeRotateDue = false; clearTimeout(codeReopenTimer); codeReopenTimer = null;
      for (const s of sessions.values()) { try { s.close(); } catch (e) { /* already gone */ } }
      sessions.clear(); session = null;
      for (const t of transports.values()) { try { t.close(); } catch (e) { /* already gone */ } }
      transports.clear(); _verify.clear(); _verified.clear();
      if (transport) { try { transport.close(); } catch (e) { /* already gone */ } }
      transport = null; pendingId = null; nextGuestId = 0; hostRemovedMe = false; tearingDown = false;
    }

    // "It didn't work" is not an answer a player can act on, and the two ways
    // this fails need OPPOSITE responses. Which one happened is decided by
    // whether we ever learnt our own public address:
    //
    // The stale case is the one worth catching separately, because our own
    // design causes it: the codes are carried by a human, and a NAT's UDP
    // mapping expires in about a minute. Take too long over the paste and the
    // addresses in the code are simply no longer valid.
    function failureMsg(st, secs) {
      const c = (st && st.candidates) || {};
      const last = st ? " (" + st.ice + "/" + st.connection + ")" : "";
      // Kept below CONNECT_TIMEOUT_MS (60 s) or this branch is unreachable:
      // the watcher gives up at ~60, so a `> 90` could only fire from a
      // suspended tab. Running most of the clock WITHOUT a definite ICE
      // `failed` is the stale signature — expired addresses grind through
      // pair timeouts, while a live-but-blocked path fails outright sooner.
      const slow = secs > 45;
      if (!c.srflx && !c.relay) {
        return "Could not connect after " + secs + "s" + last + "."
          + " This network never revealed a public address, so the other side had"
          + " nothing to reach. Try again on a different network — mobile data"
          + " often works where guest or office Wi-Fi does not.";
      }
      if (slow) {
        return "Could not connect after " + secs + "s" + last + "."
          + " The invite probably went stale — the addresses in a code stop working"
          + " after a minute or so. Start a new invite and paste the answer back"
          + " more quickly.";
      }
      return "Could not connect after " + secs + "s" + last + "."
        + " Both sides found an address but the direct link was blocked, which"
        + " means one of these networks needs a relay to get through."
        + (st && st.turn
          ? " A relay was offered and did not carry it. Run __apex.turnProbe()"
            + " in the console to see which relay answered — if none did, set"
            + " apex26.turnApi to a credentials URL of your own. Racing over"
            + " the same Wi-Fi works meanwhile."
          // No relay, by Bryce's decision (#5313, 2026-11-11): say so plainly.
          : " This network cannot connect you directly, and there is no relay"
            + " server to go around it. Put both phones on the same Wi-Fi, or"
            + " switch one to mobile data, then start a new invite.");
    }

    function waitForOpen() {
      stopPoll();
      const started = Date.now();
      // Tell the player when a persistent test setting blocks direct connections.
      let relayNote = "";
      try {
        if (localStorage.getItem("apex26.iceRelayOnly") === "true") {
          relayNote = " [RELAY-ONLY TEST MODE is on — run "
            + "localStorage.removeItem('apex26.iceRelayOnly') and reload unless you are testing TURN]";
        }
      } catch (e) { /* storage blocked (private mode): skip the note */ }
      say("Connecting to your friend…" + relayNote);
      // When async host()/join() is still preparing, adopt its first transport
      // and then keep watching that identity until completion or timeout.
      let watched = transport;
      let watchedId = pendingId;
      pollTimer = setInterval(() => {
        if (!watched) {
          watched = transport;
          watchedId = pendingId;
          if (!watched) {
            // Still being built — but the deadline must apply HERE too: a
            // transport that never materialises (factory failure, host()
            // bailing) would escape the timeout check below and spin this poll
            // at 4 Hz forever with no message and no failure text.
            if (Date.now() - started > CONNECT_TIMEOUT_MS) {
              stopPoll();
              sayConnectFail(null, Math.round((Date.now() - started) / 1000));
            }
            return;
          }
        }
        if (transport !== watched && !transports.has(watchedId)) { stopPoll(); return; }
        if (watched.status === NetTransport.STATUS.OPEN) {
          stopPoll();
          onConnected(watchedId, watched);
          return;
        }
        const st = watched.stats ? watched.stats() : null;
        const secs = Math.round((Date.now() - started) / 1000);
        if (st) say("Connecting… " + secs + "s (" + (st.ice || "?") + "/" + (st.connection || "?") + ")" + relayNote, false, true);

        // "closed" too: the close handler above says nothing for a pending transport.
        const dead = watched.status === NetTransport.STATUS.CLOSED || (st && (st.ice === "failed" || st.connection === "failed"));
        if ((dead && !replacing.has(watched)) || Date.now() - started > CONNECT_TIMEOUT_MS) {
          stopPoll();
          Log.warn("net", "connect fail " + secs + "s");
          sayConnectFail(st, secs);
          // Only this attempt. A host whose SECOND invite fails still has its
          // first guest sitting in the room, and dropping them for somebody
          // else's bad network would be its own bug.
          // sessions.size > 0 skips teardown(), so the pending reopen is
          // settled HERE: never left set (a later unrelated onConnected
          // would reopen a dead code), but re-armed for THIS room — onJoiner
          // closed it for the failed joiner, and only a reopen gets the
          // guests still in it another arrival on the same code.
          clearTimeout(codeReopenTimer); codeReopenTimer = null;
          reopenRoom(sessions.size > 0 && sessions.size < MAX_GUESTS);
          dropPending();
          if (sessions.size) { show("room"); renderRoom(); }
          else { teardown(); stopScan(); show("pick"); }   // leave the lobby usable, not dead
        }
      }, 250);
    }

    // Consume codeReopen or codeParked; when `ok`, reopen it quietly in 250 ms (a full room parks it).
    // codeRotateDue outlives a re-park, so the code a removed player holds never comes back.
    // OWNED timer + generation guard: with a discarded handle cancel()/sealRoom() cannot stop it, and
    // the late codeHost() begins its OWN generation, so invalidateOperations() cannot stale it either:
    // 250 ms after leaving the lobby it would mint a fresh RTCPeerConnection and six relay sockets,
    // the exact zombie sealRoom() exists to kill.
    function reopenRoom(ok) {
      const again = codeReopen || codeParked;
      codeReopen = null; codeParked = null;
      if (again && !ok && transports.size >= MAX_GUESTS) { codeParked = again; return; }
      if (!again || !ok) { codeRotateDue = false; return; }
      const gen = operationGeneration;
      clearTimeout(codeReopenTimer);
      codeRoomCode = again;
      codeReopenTimer = setTimeout(() => {
        codeReopenTimer = null;
        if (!operationCurrent(gen)) return;
        if (codeRotateDue) { rotateRoomAfterEvict(); return; }   // never the code the removed player holds
        codeHost({ code: again, quiet: true }).catch((e) => { Log.warn("net", "room reopen for the next guest failed:", e && e.message); });
      }, 250);
    }

    // After the host removes a guest, mint a NEW room code (never reuse the
    // one the evicted player still has). Guests already seated stay connected.
    function rotateRoomAfterEvict() {
      if (role !== "host" || typeof NetRendezvous === "undefined") return;
      if (NetRendezvous.usingPrivateRelay()) return;
      stopCodeWait();
      dropPending();
      codeReopen = null; codeParked = null; codeRotateDue = false;
      clearTimeout(codeReopenTimer); codeReopenTimer = null;
      _answersSeen = null;
      const fresh = NetRendezvous.makeCode && NetRendezvous.makeCode();
      if (!fresh) return;
      const quiet = !!(els().roomStep && !els().roomStep.hidden);
      codeHost({ code: fresh, quiet }).then((res) => {
        if (!res || !res.ok) return;
        if (quiet) {
          paintHostCode(res.code);
          say("New room code — removed players need this one to join.");
        }
      }).catch((e) => { Log.warn("net", "room rotate after remove failed:", e && e.message); });
    }

    function onConnected(id, t) {
      id = id != null ? id : PEER_ONE;
      t = t || transport;
      Log.info("net", "peer join " + id);
      say("Connected.");
      transports.set(id, t);
      if (transport === t) { transport = null; pendingId = null; }
      // A code join keeps hearing offers until it connects (swap reanswer): stop it.
      if (role === "guest" && codeWait) { codeWait.cancelled = true; codeWait = null; }
      const made = NetSession.create({ transport: t, role });   // role: NetWire gates each row's sender
      sessions.set(id, made);
      // A real link (a remote description) whose fingerprints gave no code: say so, READY stays open (#10228 m1).
      const noCode = () => { if (transports.get(id) === t && t.pc && t.pc.remoteDescription) say("Connected. Code check unavailable on this link."); };
      if (typeof NetRendezvous !== "undefined" && NetRendezvous.verifyFor) NetRendezvous.verifyFor(t.pc).then((v) => {
        if (!v) return noCode();
        if (transports.get(id) !== t) return;
        _verify.set(id, v); _verified.delete(id);   // unticked: READY waits for CODES MATCH (#5313)
        say("Connected. Check both screens show code " + v + ", then tap CODES MATCH.");
        if (selfReady) setReady(false); else renderRoom();
      }, (e) => { Log.warn("net", "verify code failed:", e && e.message); noCode(); })   // only verifyFor's own rejection
        .catch((e) => { Log.warn("net", "verify code render failed:", e && e.message); });
      if (codeRoom && codeRoom.rotate) { try { codeRoom.rotate(null); } catch (e) { /* the room is already gone */ } }
      reopenRoom(transports.size < MAX_GUESTS);
      bindRoom(id, t, made);
      // The lobby is a dialog over the menu, and the room is where both players now wait, so it must survive the
      // screens it opens. Before HELLO: a room carries the F1 build it will race, not a garage class's (#14495).
      if (rs().setNetRoom) rs().setNetRoom(true);
      made.sendEvent(NetPlay.EV.HELLO, Object.assign(helloProfile(), role === "host" ? { rank: joinRank(id) } : null));
      if (role === "host") { publishSettings(); catchUpReady(made, id); }   // every READY from before this connection opened
      openRoom();
    }

    // The lobby's half of a connection: its pump and every handler. Also for one NetPlay hands back (hostStartFailed).
    function bindRoom(id, t, made) {
      session = [...sessions.values()][0];
      clearInterval(pumpTimer);
      pumpTimer = setInterval(() => {
        const now = performance.now();
        for (const s of allSessions()) s.pump(now);
      }, 25);

      // Separate buckets for expensive room updates, sized by NetWire.RATES
      // (the wire table's rate column; one token-bucket primitive for every
      // gate). Guests coalesce relay traffic, while the host caps each sender.
      const rosterGate = () => NetWire.gate("roster", role);
      const helloGate = rosterGate(), readyGate = rosterGate(), settingsGate = rosterGate();
      const qualiGate = NetWire.gate("quali", role);
      const qabortGate = NetWire.gate("qabort", "host");
      const qabortIngressGate = NetWire.gate("qabort", role);
      const rosterWindows = new Map(), pendingRoster = new Map();
      // Guest links carry several attributed peers. Preserve each peer's latest
      // state after a burst; host ingress still uses its strict connection cap.
      function rosterEvent(type, data, apply, gate) {
        if (type === "hello") {
          const team = TEAM_OF(data), driver = data && data.driver != null ? data.driver : 0;
          if (!team || !Number.isInteger(driver) || driver < 0 || !team.drivers || !team.drivers[driver]) return;
        } else if (!data || typeof data.ready !== "boolean") return;
        const who = data && data.from != null ? data.from : id;
        if (role === "host") { if (gate.take()) apply(data); return; }
        const key = type + ":" + who;
        if (!rosterWindows.has(key)) {
          if (rosterWindows.size >= 2 * (MAX_GUESTS + 1)) return;
          rosterWindows.set(key, rosterGate());
        }
        applyLatest(key, rosterWindows.get(key), data, apply);
      }
      function applyLatest(key, gate, data, apply) {
        if (gate.take()) {
          if (pendingRoster.delete(key)) { clearTimeout(rosterTimers.get(key)); rosterTimers.delete(key); }
          apply(data); return;
        }
        pendingRoster.set(key, data);
        if (rosterTimers.has(key)) return;
        const timer = setTimeout(() => {
          rosterTimers.delete(key);
          if (sessions.get(id) !== made || !pendingRoster.has(key)) return;
          const latest = pendingRoster.get(key); pendingRoster.delete(key);
          applyLatest(key, gate, latest, apply);
        }, Math.max(1, gate.waitMs() + 1));
        rosterTimers.set(key, timer);
      }
      // Refresh the profile when a driver changes seat or livery. The host
      // keys it by connection so a guest cannot claim another driver's ID.
      // Every handler below receives NetWire's decoded value for its row, never the raw payload.
      NetWire.on(made, NetPlay.EV.HELLO, (p) => rosterEvent("hello", p, (p) => {
        p = LobbyRoster.cleanHello(p);
        if (!p) { renderRoom(); return; }
        // WHOSE profile this is. On the host, always the connection it came in
        // on — a guest that could name itself could name somebody else. On a
        // guest, a `from` is a profile the HOST is RELAYING on behalf of
        // another guest, and trusting the host is not a new trust: it already
        // owns the race. Without this a guest files every relayed profile
        // under its one connection and they overwrite each other, so it never
        // learns that the other guests exist at all.
        const who = role === "host" ? id : (p.from || id);
        _peers.set(who, p);
        // THE ROSTER IS RELAYED, not just the state. Guests have no connection
        // to each other, so unless the host passes this on, B never hears that
        // C is here — a peer with no slot for C drops every packet about it,
        // and separateGrid lays out only the humans it knows about. Each relay
        // carries the sender's join `rank`, which is what settles a seat clash.
        if (role === "host") {
          const tagged = Object.assign({}, p, { from: id, rank: joinRank(id) });
          for (const [k, sess] of sessions) {
            if (k === id) continue;                 // not back to the sender
            try { sess.sendEvent(NetPlay.EV.HELLO, tagged); } catch (e) { /* a dead session must not stop the relay */ }
          }
          // ...and the new arrival needs everyone who was already here.
          for (const [k, prof] of _peers) {
            if (k === id || !prof) continue;
            try { made.sendEvent(NetPlay.EV.HELLO, Object.assign({}, prof, { from: k, rank: joinRank(k) })); } catch (e) { /* a dead session must not stop the relay */ }
          }
          // READY the same way: HELLO catch-up alone left late joiners showing
          // "choosing" for peers who were already READY (live 3p repro on
          // github.io, 2026-10-05). Live toggles are relayed below; this is
          // the snapshot of who is ready RIGHT NOW.
          catchUpReady(made, id);
        } else if (p.from == null && p.rank != null) myRank = p.rank;   // the host told us where we stand
        // Learning what they picked is the moment a clash becomes knowable.
        resolveSeatClash();
        renderRoom();
      }, helloGate));
      // The host sends complete snapshots. After a burst, the final revision
      // must reach the guest or its READY can never match the host's grid.
      /** @type {(() => void) | null} */
      let pendingStart = null;
      function receiveSettings(d) {
        applySettings(d);
        const start = pendingStart; pendingStart = null;
        if (start) start();
      }
      NetWire.on(made, NetPlay.EV.SETTINGS, (d) => {
        if (role === "guest") applyLatest("settings", settingsGate, d, receiveSettings);
      });
      // A GO follows its SETTINGS on the ordered channel. Preserve that
      // order across throttling, even when the snapshot repeats approved rules.
      function onGuestStart(type, start) {
        NetWire.on(made, type, (d) => {
          if (role !== "guest") return;
          if (pendingRoster.has("settings")) pendingStart = () => start(d);
          else start(d);
        });
      }
      NetWire.on(made, NetPlay.EV.READY, (d) => rosterEvent("ready", d, (d) => {
        // Mirror HELLO: guests have no peer link, so the host must relay READY
        // with `from`. Key by who the ready belongs to, not the connection id
        // (on a guest that is always the host peer — docs/BUGS.md B3).
        const who = role === "host" ? id : ((d && d.from != null) ? d.from : id);
        // Revisionless peers can acknowledge only the initial rules. Real
        // mixed deployed builds are refused by handshake build_mismatch.
        if (role === "host" && d && d.ready && d.revision == null && settingsRevision > 0) {
          say("This player needs to update or reload Apex 26 before confirming changed race settings.", true);
        }
        _ready.set(who, !!(d && d.ready) && (d.revision === settingsRevision || (settingsRevision === 0 && d.revision == null)));
        if (role === "host") {
          const tagged = { ready: !!_ready.get(who), from: id, revision: settingsRevision };
          for (const [k, sess] of sessions) {
            if (k === id) continue;
            try { sess.sendEvent(NetPlay.EV.READY, tagged); } catch (e) { /* dead session */ }
          }
        }
        renderRoom();
      }, readyGate));
      onGuestStart(NetPlay.EV.GO, (d) => {
        if (!settingsCurrent() || settingsNeedsReady || (d && d.revision != null && d.revision !== settingsRevision)) {   // not selfReady: an un-READY crossing START must still race, the host saw us ready (#4815)
          say("Review the host’s race settings and press READY before starting.", true); return;
        }
        beginRace();
      });
      // A guest that left the quali sheet never reaches finishStart on its own; the host's qgo is its GO.
      onGuestStart(QGO, (d) => {
        hostGoing = true;   // its race is built, and this is the one time its grid is sent
        if (!settingsCurrent() || settingsNeedsReady) return;
        if (d.grid && d.revision !== settingsRevision) return;
        if (!qualiAborted) {   // still on the sheet: not a start, but the grid comes once, so keep it for TO THE GRID
          if (!friendQualifying || building() || (!d.grid && !gridWait)) return;
          hostGrid = d.grid ? d : null; if (gridWait) { close(); finishStart(); return; }   // as a HELD grid: a custom team's may not fit this field
          const msg = "THE HOST HAS STARTED — FINISH QUALIFYING TO JOIN", sheet = $("quali"), title = $("q-title");
          if (sheet && !sheet.hidden && title) title.textContent = msg; else if (G.announce) G.announce(msg, 4, "info");   // the open sheet covers the banner
          return;
        }
        qualiAborted = false;
        close();
        finishStart(d.grid);
      });
      // Lobby-phase LEFT (the race phase's carries `wire`, handled by NetPlay):
      // the host saying another guest's connection closed. Only the host may
      // say it, and only about a relayed profile — never this connection's own.
      NetWire.on(made, NetPlay.EV.LEFT, (d) => {
        if (role !== "guest") return;
        if (d.evicted) {
          hostRemovedMe = true;
          if (t) {
            t._hostRemovedMe = true;
            // Our close is the host's ack (removeGuest); its close handler
            // reads hostRemovedMe and says "removed", not "host left".
            try { t.close(); } catch (e) { /* already closing */ }
          }
          return;
        }
        if (d.from == null || d.from === id) return;
        for (const type of ["hello", "ready"]) {
          const key = type + ":" + d.from; clearTimeout(rosterTimers.get(key)); rosterTimers.delete(key);
          pendingRoster.delete(key); rosterWindows.delete(key);
        }
        _peers.delete(d.from); _ready.delete(d.from);
        clashDrop(d.from);
        renderRoom(); if (qn().refreshQualiGate) qn().refreshQualiGate();
      });
      // The sender-binding NetPlay's bindSession applies (sendersOwnDriver
      // there) has to hold HERE too, or it guards the wrong phase: qualifying
      // runs while the LOBBY still holds the connection, and a QUALI is an
      // input to the grid — an unbound sender could post a time under any
      // driverId (quali-net also drops this player's own, a second guard). On the
      // host, the driver a connection may speak for is the profile its HELLO
      // filed under this connection's id (never a `from` in the payload — the
      // same reasoning as HELLO above), and seat exclusivity makes team:seat
      // a driver identity; the id format is seasonDriverId's
      // (js/core/store.js): "team:driver". No profile yet means no claim —
      // HELLO is sent at connect, long before anyone can drive a lap. A guest's
      // one connection is the host's, which speaks for the whole (seated) field.
      // NEVER THE LOCAL SEAT, either role: a peer whose HELLO claimed this
      // player's team:seat (or a relay naming it) must not post a time over
      // the one this player drives (quali-net drops it too).
      function sendersOwnDriver(d) {
        const me = Teams.LIST[G.teamIdx] || Teams.LIST[0];
        if (me && d.driverId === me.id + ":" + (G.driverIdx || 0)) return false;
        // Per-connection QUALI+QLIVE cap; a guest's one link relays the room, and
        // only a driver some HELLO seated is accepted (#5012).
        if (!qualiGate.take()) return false;
        if (role !== "host") return [..._peers.values()].some((p) => p && typeof p.team === "string" && d.driverId === p.team + ":" + (p.driver || 0));
        const seat = heldSeat(id);
        return !!(seat && d.driverId != null && d.driverId === seat);
      }
      // QUALI and the lap in progress (QLIVE): the receivers live in NetPlay
      // (bindQuali — ONE validation site for both phases); only the sender
      // binding is this phase's. Qualifying runs while the LOBBY still holds
      // the connection, so they have to be registered on this side too or
      // they only work after the race has already started — which is never.
      NetPlay.bindQuali(made, sendersOwnDriver, qn(), (type, lap) => {
        if (role !== "host") return;
        // Guests have no direct links to each other. Relay only a validated,
        // sender-bound lap, and never echo it to its owner.
        for (const [other, sess] of sessions) {
          if (other !== id) try { sess.sendEvent(type, lap); } catch (e) { /* departing peer */ }
        }
      });
      // Guest abortQuali → host grades that HELLO's driver no-time (relayed QUALI).
      // Rate-gated per connection like QUALI: each one is relayed to every other guest.
      NetWire.on(made, QABORT, () => {
        if (role === "guest") {
          pendingStart = null; if (!friendQualifying) { hostFailed = building(); return; }   // finishStart reads it when our build settles
          if (!qabortIngressGate.take()) return;
          releaseFriendQualiUI();
          return;
        }
        if (role !== "host" || !friendQualifying) return;
        if (!qabortGate.take()) return;
        const seat = heldSeat(id);
        if (!seat) return;
        const q = { driverId: seat, t: Infinity, noTime: true };
        if (qn().onPeerQuali) qn().onPeerQuali(q);
        for (const [other, sess] of sessions) {
          if (other !== id) try { sess.sendEvent(NetPlay.EV.QUALI, { driverId: q.driverId, t: null, noTime: true }); } catch (e) { /* departing peer */ }
        }
        say("A player left qualifying — their time is set to none.");
      });
    }

    // The host's start threw while we were building, or at the lights (`kept`: what NetPlay hands back): our room again, same link, still READY (#16372).
    function hostStartFailed(kept) {
      raceHeld = hostFailed = false;
      for (const { id, session: s } of kept || []) {
        sessions.set(id, s); bindRoom(id, transports.get(id), s);
        for (const m of [_peers, _ready]) for (const k of [...m.keys()]) if (k !== id) m.delete(k);   // stale: the host answers our HELLO with who is here
        try { s.sendEvent(NetPlay.EV.HELLO, helloProfile()); } catch (e) { /* a dead session is its own close */ }
      }
      if (G.quitToMenu) G.quitToMenu(); holdWake(); showRoomAgain("The host could not start the race. Wait for them to try again.");
    }

    // Both players sit here until the host starts. The host owns the race; each
    // player owns their own car. Nothing here reimplements a picker: the
    // buttons open the game's real #select / #race-settings / #carsetup
    // screens, which is how custom teams, liveries and the parts budget come
    // along for free rather than as a second, poorer copy.
    const unverified = () => [..._verify.keys()].filter((id) => !_verified.has(id));
    const confirmCode = (id) => _verify.has(id) && (_verified.add(id), renderRoom(), true);
    const firstPeer = () => (_peers.size ? [..._peers.values()][0] : null);
    const peerIds = () => new Set([..._peers.keys(), ..._ready.keys()]);
    // Everyone has to be ready, and there has to BE somebody: an empty room
    // where nobody has said anything must not read as unanimous consent.
    const peersReady = () => {
      const ids = [...peerIds()];
      return ids.length > 0 && ids.every((k) => _ready.get(k));
    };
    // Snapshot READY onto one session (a late joiner). Host's own ready has
    // no `from` (guests key it as the host peer); each earlier guest carries
    // `from` like the live READY relay. Skip `exceptId` (the joiner itself).
    function catchUpReady(sess, exceptId) {
      if (!sess || !sess.sendEvent) return;
      try {
        if (selfReady) sess.sendEvent(NetPlay.EV.READY, { ready: true, revision: settingsRevision });
      } catch (e) { /* dead session */ }
      for (const [k, ready] of _ready) {
        if (!ready || k === exceptId) continue;
        try { sess.sendEvent(NetPlay.EV.READY, { ready: true, from: k, revision: settingsRevision }); } catch (e) { /* dead session */ }
      }
    }

    function openRoom() {
      // ONLY A FRESH ROOM STARTS UNREADY. openRoom() is onConnected()'s last
      // line, so it runs on EVERY connection — and clearing unconditionally
      // threw away the READY of everyone already in a 3-4 player room the
      // moment the next guest arrived. Nothing asks a peer to re-announce, and
      // peersReady() needs every id truthy, so START could never enable again
      // unless each earlier guest happened to toggle READY a second time. Two
      // players never saw it: there is no "already in the room" there.
      if (sessions.size <= 1) { selfReady = false; _ready.clear(); }
      Log.info("net", "lobby room");
      show("room");
      renderRoom();
      say(role === "host"
        ? "Pick the race, then start when you are both ready."
        : "The host is picking the race. Choose your car.");
    }

    const { roomOnly, windLevel, setWind, RULES, own, normaliseSettings, circuitPayload, installCircuit, releaseEphemeral } = LobbySettings;
    const customPicked = () => LobbySettings.customPicked(G);
    const raceRuleRows = (g) => LobbySettings.raceRuleRows(g).concat(paceOk(g.PACE) ? [["Overall speed", Math.round(g.PACE * 100) + "%"]] : []);
    // OVERALL SPEED IN A ROOM (#16043 N1): the host's pace moves every car, as AI PACE does. While driveTune.roomPace is
    // set, game.js's PACE setter keeps a slider or preset write in ownPace, which comes back when it is cleared (0).
    const tune = deps.driveTune || {}, paceOk = (v) => Number.isFinite(v) && v >= 0.05 && v <= 3;
    function holdPace(v) {
      const mine = tune.roomPace ? tune.ownPace : G.PACE;
      tune.roomPace = v; G.PACE = mine; SteerTuning.roomPace(v);   // its slider shows the room's value, and a drag would move nothing
    }
    const freePace = () => { if (tune.roomPace) holdPace(0); };

    function publishSettings() {
      if (!sessions.size || role !== "host") return false;
      // A CUSTOM circuit lives only in the host's storage: ship the sanitised
      // design on the SETTINGS event so the guest can build the same TrackDef
      // (#1587). track:-1 means "use circuit", not a LIST index.
      let circuit = null;
      if (customPicked()) {
        const def = Tracks.LIST[G.trackIdx];
        const design = (typeof CustomTracks !== "undefined" && CustomTracks.get && def)
          ? CustomTracks.get(def.id) : null;
        circuit = circuitPayload(design);
        if (!circuit) {
          say("This custom circuit cannot be shared online — pick another or a built-in circuit.", true);
          return false;
        }
      }
      const snapshot = {
        track: circuit ? -1 : G.trackIdx,
        circuit,
        laps: G.raceLaps, weather: G.raceWeather, tod: G.raceTimeOfDay,
        quali: !!G.raceQuali, grid: G.raceGrid,
        difficulty: G.difficulty,
        // TYRE WEAR and RELIABILITY are race rules too, and each peer applied its
        // own saved choice: the host's tyres wore while the guest's never did,
        // and the guest's own car could DNF under a level nobody picked.
        tyres: G.raceTyreWear, reliab: G.raceReliability,
        // DIRTY AIR and AI PACE change every AI car's grip and vmax: same argument.
        dirtyAir: G.raceDirtyAir, aiPace: G.aiPace, damage: !!G.raceDamage, wind: windLevel(), pace: G.PACE,   // DAMAGE: HANDLING (#3971) and WIND (#14495) are race rules too
        // The SIM seed and race counter every reproducible draw hashes on:
        // reliability DNFs (armReliability), the weather arc, the AI
        // restart/skill rolls and the AI qualifying times that set the grid.
        // Without them each peer drew off its own local values — a tab that
        // had run a Daily Challenge or a few solo races saw different cars
        // retire on different laps, and a different grid, from its rival's.
        // Older builds are refused at handshake (build_mismatch), so the fields
        // are present whenever they matter; a guest handed a payload without
        // them keeps its local values, exactly as before.
        seed: G.seed, round: G.raceRound,
        // CHANGEABLE conditions are still the host's PLAN, not a guest's own
        // derivation: the arc is drawn once, here, and shipped as data.
        changeable: !!G.raceChangeable, wxArc: G.raceChangeable ? G.wxArcPlan : null,
      };
      const fingerprint = JSON.stringify(snapshot);
      if (settingsFingerprint !== null && fingerprint !== settingsFingerprint) {
        settingsRevision++; _ready.clear(); if (selfReady) setReady(false);
      }
      settingsFingerprint = fingerprint;
      return broadcast(NetPlay.EV.SETTINGS, Object.assign(snapshot, { revision: settingsRevision }));
    }

    // A GUEST GETS ITS OWN RULES BACK when the room or the race is over (the host's overwrote them in memory).
    // RULES lives on LobbySettings; wxArc restores to "no plan" (its getter would draw one).
    let ownRules = null;
    let soloDuel = null;
    let changedRuleNames = [];
    function resetRoomRules() {   // the room's view of the host's rules: teardown and host-left share it
      changedRuleNames = []; settingsAccepted = true; settingsNeedsReady = false; settingsRevision = 0; settingsFingerprint = null;
    }
    function restoreOwnRules() {
      if (G.netPlay && G.netPlay.active && G.netPlay.active()) return false;   // never mid-race
      if (soloDuel !== null) { G.duel = soloDuel; soloDuel = null; }
      freePace();   // the host's too: it raced on a held pace
      // The host's circuit leaves Tracks.LIST (#7311); ownRules predates the slot, so trackIdx needs no re-clamp.
      const snap = ownRules, released = releaseEphemeral();
      if (!snap) return released;
      ownRules = null;
      for (const [, prop, key] of RULES) {
        if (!own(snap, prop) || snap[prop] === undefined) continue;
        if (key) roomOnly(G.store, key, () => { G[prop] = snap[prop]; }); else G[prop] = snap[prop];
      }
      setWind(snap.wind); G.wxArcPlan = null;
      return true;
    }

    function applySettings(d) {
      const rules = normaliseSettings(d), next = rules && (d.pace == null || paceOk(d.pace)) ? rules : null;
      if (next && d.pace != null) next.pace = d.pace;   // absent from an older host: keep ours
      if (!next) {
        settingsAccepted = false; settingsNeedsReady = true; if (selfReady) setReady(false);
        say("The host sent invalid race settings. Your current setup was kept.", true);
        return false;
      }
      // A custom-circuit SETTINGS has circuit + the usual fields, not track.
      const required = own(next, "circuit")
        ? ["circuit", "laps", "weather", "tod", "quali", "difficulty"]
        : ["track", "laps", "weather", "tod", "quali", "difficulty"];
      if (!settingsAccepted && !required.every((key) => own(next, key))) { say("Waiting for the host’s complete race settings before READY.", true); return false; }
      if (d.revision != null && (!Number.isSafeInteger(d.revision) || d.revision < 0)) { settingsAccepted = false; settingsNeedsReady = true; if (selfReady) setReady(false); return false; }
      const revision = d.revision == null ? 0 : d.revision;
      const fingerprint = JSON.stringify(next);
      if (settingsAccepted && settingsFingerprint !== null && fingerprint === settingsFingerprint && revision === settingsRevision) return true;   // unchanged: no rebuild
      if (settingsFingerprint === null || fingerprint !== settingsFingerprint || revision !== settingsRevision) {
        settingsNeedsReady = true; _ready.clear(); if (selfReady) setReady(false);
      }
      const previousRows = settingsAccepted && settingsFingerprint !== null ? new Map(raceRuleRows(G)) : null;
      const rulesChanged = previousRows !== null && fingerprint !== settingsFingerprint;
      settingsRevision = revision; settingsFingerprint = fingerprint; settingsAccepted = true;
      if (!ownRules) { ownRules = { wind: windLevel() }; for (const [, prop] of RULES) ownRules[prop] = G[prop]; }
      let idx = own(next, "track") ? next.track : null;
      if (own(next, "circuit")) {
        idx = installCircuit(next.circuit);
        if (idx < 0) {
          settingsAccepted = false; settingsNeedsReady = true; if (selfReady) setReady(false);
          say("The host’s custom circuit could not be built. Your current setup was kept.", true);
          return false;
        }
      }
      if (idx !== null) G.trackIdx = idx;
      // RULES order is the apply order (grid after quali: the rule is the finer statement); the track was set above.
      for (const [name, prop, key] of RULES) {
        if (name === "track" || !own(next, name)) continue;
        if (key) roomOnly(G.store, key, () => { G[prop] = next[name]; }); else G[prop] = next[name];
      }
      if (next.pace != null) holdPace(next.pace);
      setWind(next.wind); if (own(next, "wxArc")) G.wxArcPlan = next.wxArc;
      if (previousRows) {
        changedRuleNames = raceRuleRows(G).filter(([name, value]) => previousRows.get(name) !== value).map(([name]) => name);
        // Seed and round are in the fingerprint but not the summary rows: a change to only those still
        // cleared READY, so say so rather than show the default note (#11623).
        if (rulesChanged && !changedRuleNames.length) changedRuleNames = ["race settings"];
      }
      renderRoom();
      return true;
    }

    function roomChanged(what) {
      if (!session) return false;
      // Resolve BEFORE announcing: a seat can be claimed while you are still in
      // the garage, and what goes on the wire should be the seat you end up in
      // rather than the one you are about to be moved out of. When it fires it
      // sends the hello itself, so this must not send a second.
      if (what === "car") { if (!resolveSeatClash()) broadcast(NetPlay.EV.HELLO, helloProfile()); }
      else publishSettings();
      if (selfReady) setReady(false);
      renderRoom();
      return true;
    }

    function setReady(v) {
      selfReady = !!v;
      if (role === "guest" && !settingsCurrent()) {
        selfReady = false; if (v) say("Waiting for the host’s complete race settings before READY.", true);
      }
      const unticked = selfReady && unverified()[0];
      if (unticked) { selfReady = false; say("Check that both screens show code " + _verify.get(unticked) + ", then tap CODES MATCH before READY.", true); }
      if (selfReady) { settingsNeedsReady = false; changedRuleNames = []; }
      if (sessions.size) broadcast(NetPlay.EV.READY, { ready: selfReady, revision: settingsRevision });
      renderRoom();
    }

    const peerSeats = (keep) => LobbyRoster.peerSeats(_peers, sessions.size > 0, keep);

    function seatRank() { return role === "host" ? 0 : myRank; }

    // The same rule applied to SOMEBODY ELSE, so an onlooker can work out which
    // of two players holding one seat is the one about to move. Every screen
    // must reach the same answer, so it is the host's join order everywhere:
    // read off the minted id on the host, off the relay tag on a guest.
    function peerRank(id) {
      if (role === "host") return joinRank(id);
      const p = _peers.get(id);
      return p && p.from != null ? (p.rank || 0) : 0;   // untagged = the host
    }

    // The seat a host-side connection may speak for (LobbyRoster.heldSeat).
    function heldSeat(id) {
      const me = Teams.LIST[G.teamIdx] || Teams.LIST[0];
      return LobbyRoster.heldSeat(_peers, id, me ? me.id + ":" + (G.driverIdx || 0) : null, joinRank);
    }

    // A guest yields to the host and to guests that joined EARLIER, never to
    // a later one. Yielding to every peer regardless of rank lets two guests on
    // one seat both move, both re-announce, and both move again — a HELLO
    // ping-pong that never settles.
    function blockingSeats() {
      return seatRank() === 0 ? [] : peerSeats((k) => peerRank(k) < seatRank());
    }

    const seatName = (teamId, seat) => {
      const t = Teams.LIST.find((x) => x.id === teamId);
      const d = t && t.drivers ? t.drivers[seat] : null;
      return { driver: d ? d.name : "that seat", team: t ? t.short : "" };
    };

    // Returns true if it MOVED us. Runs on every hello, so the no-clash path
    // has to be cheap and silent.
    function resolveSeatClash() {
      if (!session) return false;
      const mine = localProfile();
      // A CUSTOM (MY TEAM) or LEGENDS car exists only on the grid of the player
      // who chose it (makeCars builds it for the local pick alone): no peer can
      // pose us, and our wireId is one their grid does not hold — so it is a seat
      // we cannot keep. Teams.isReal is the one predicate for both: Legends
      // carries `legends: true` and no `custom`, so a `custom` test let it stay.
      const mineTeam = Teams.LIST.find((t) => t.id === mine.team);
      const onCustom = !!mineTeam && !Teams.isReal(mineTeam);
      const blocked = onCustom ? peerSeats() : blockingSeats();
      const verdict = LobbyRoster.seatMove(Teams.LIST, Teams.isReal, mine, blocked, onCustom);
      if (!verdict) return false;
      const move = verdict.move;
      if (!move) { say("Every seat is taken. Pick another car.", true); return false; }

      const ti = Teams.LIST.findIndex((t) => t.id === move.team);
      if (ti < 0) return false;
      const was = seatName(mine.team, mine.driver);
      const now = seatName(move.team, move.driver);
      // IN-MEMORY only, deliberately: the lobby imposes this move, the player
      // did not choose it, so persisting it silently rewrote the saved
      // solo/career team for every session after the friend race. The race
      // itself only needs G.teamIdx/driverIdx; a reload mid-lobby comes back
      // on the saved seat and re-resolves on the next HELLO.
      G.teamIdx = ti;
      G.driverIdx = move.driver;

      // Announced, never silent. #vs-status is already role="status"
      // aria-live="polite", so this reaches a screen reader too. A notice, not
      // an error: nothing failed, somebody was simply quicker.
      const seatTxt = now.driver + (now.team ? " (" + now.team + ")" : "");
      say(onCustom ? (mineTeam.legends ? "LEGENDS" : "MY TEAM") + " cars only exist on your own screen — you're driving " + seatTxt + " for this race."
                   : was.driver + " was taken — you're driving " + seatTxt + ".");
      broadcast(NetPlay.EV.HELLO, helloProfile());
      if (selfReady) setReady(false);
      const garage = $("carsetup");
      if (garage && !garage.hidden && G.buildSetup) G.buildSetup();
      renderRoom();
      return true;
    }

    const rosterSeatRow = (profile, ready, peerId) => LobbyRoster.rosterSeatRow(profile, ready, peerId,
      (li, id) => hostRemoveRow(verifyRow(li, id), id));

    // A seat two players are BOTH holding, for the moment before it resolves.
    // Clashes are settled after the fact: the lower-ranked player learns what
    // the other picked, moves, and re-announces — one round trip during which
    // every OTHER screen would honestly draw two rows in the same car (the
    // mover's own screen resolves synchronously). So an onlooker does not draw
    // the duplicate at all: the player who will yield — by the same rank rule
    // they will use themselves, so every screen picks the same one — is shown
    // as still choosing, which is the state one round trip early, not a guess.
    //
    // How long we will draw a clashing peer as "still choosing" before giving
    // up and showing the clash for real. A yield is one round trip; anything
    // longer means the peer is NOT going to move — an older build with no
    // exclusivity, or one that could find no free seat — and at that point
    // hiding their car stops being early and starts being a lie. Their row
    // would sit blank for ever while they sat in a car we refused to draw.
    const YIELD_GRACE_MS = 2000;
    const clashSince = new Map();          // peer id -> { at, timer, seat } (owned re-render timer; seat "team:driver")
    function clashDrop(id) {
      const rec = clashSince.get(id);
      if (rec && rec.timer) clearTimeout(rec.timer);
      clashSince.delete(id);
    }
    function clashClear() {
      for (const rec of clashSince.values()) if (rec.timer) clearTimeout(rec.timer);
      clashSince.clear();
    }

    function willYield(id) {
      if (outranked(id)) return grace(id);
      clashDrop(id);                       // no clash, or this peer wins it
      return false;
    }

    function outranked(id) {
      const mine = _peers.get(id);
      if (!mine || !mine.team) return false;
      const rank = peerRank(id);
      const same = (p) =>
        p && p.team === mine.team && (p.driver || 0) === (mine.driver || 0);
      for (const other of peerIds()) {
        if (other !== id && same(_peers.get(other)) && peerRank(other) < rank) return true;
      }
      return same(localProfile()) && seatRank() < rank;
    }

    // True only while the yield is still plausibly in flight. Also arms one
    // re-render at the deadline, so a peer that never moves stops being hidden
    // without needing another event to arrive — otherwise the row would stay
    // blank until something unrelated happened to repaint it.
    // A peer still outranked but now on ANOTHER seat is a new clash: it gets the full grace again (#11623).
    function grace(id) {
      const now = performance.now();
      const p = _peers.get(id);
      const seat = p.team + ":" + (p.driver || 0);
      const prev = clashSince.get(id);
      if (prev && prev.seat !== seat) clashDrop(id);
      if (!clashSince.has(id)) {
        // Owned re-render timer: clashDrop/clashClear clear the handle on
        // every teardown path, so a lobby closed into a race cannot fire
        // renderRoom later.
        const timer = setTimeout(() => {
          const rec = clashSince.get(id);
          if (rec) { rec.timer = null; renderRoom(); }
        }, YIELD_GRACE_MS + 50);
        clashSince.set(id, { at: now, timer, seat });
      }
      return now - clashSince.get(id).at < YIELD_GRACE_MS;
    }

    const ROOM_SEATS = MAX_GUESTS + 1;

    function renderRoom() {
      const e = els();
      if (!e.roomStep || e.roomStep.hidden) return;
      const host = role === "host";
      if (e.raceSummary) {
        const frag = document.createDocumentFragment();
        for (const [label, value] of raceRuleRows(G)) frag.appendChild(summaryRow(label, value));
        replace(e.raceSummary, frag);
      }
      if (e.editRace) e.editRace.hidden = !host;
      if (e.raceNote) {
        e.raceNote.textContent = host ? ""
          : changedRuleNames.length ? "Host changed " + changedRuleNames.join(", ") + ". Review the rules and mark Ready again."
          : "The host chooses the circuit and conditions. If they leave, their rivals continue as AI.";
        e.raceNote.hidden = host;
      }
      const ids = [...peerIds()];
      const seated = 1 + ids.length;
      if (e.playerCount) e.playerCount.textContent = seated + "/" + ROOM_SEATS;
      const refocus = e.roster ? LobbyRoster.holdFocus(e.roster) : null;
      if (e.roster) {
        const rows = document.createDocumentFragment();
        rows.appendChild(rosterSeatRow(localProfile(), selfReady, null));
        // Iterated over peerIds(), not _peers: somebody who has said READY but
        // whose profile has not arrived is still in the room, and showing nothing
        // for them is how you get a START that will not enable with no visible
        // reason why. That ordering is not hypothetical — it is the bug the
        // READY specs caught.
        ids.forEach((k) => rows.appendChild(rosterSeatRow(
          willYield(k) ? null : (_peers.get(k) || null),
          !!_ready.get(k),
          k)));
        replace(e.roster, rows);
      }
      if (e.inviteMore) {
        e.inviteMore.hidden = !host;
        const full = sessions.size >= MAX_GUESTS;
        e.inviteMore.setAttribute("aria-disabled", String(full));   // native disabled drops focus (#14823); inviteAnother() refuses
        e.inviteMore.textContent = full ? "ROOM FULL (4 PLAYERS)" : "INVITE ANOTHER";
      }
      if (e.ready) {
        e.ready.textContent = selfReady ? "NOT READY" : "READY";
        Dom.paintPressed(e.ready, selfReady);
      }
      if (e.start) {
        e.start.hidden = !host;
        e.start.setAttribute("aria-disabled", String(starting || !(selfReady && peersReady())));   // startFromRoom() refuses
        e.start.title = "";
      }
      if (refocus) refocus([e.ready, e.editCar]);   // last: the fallbacks are painted
    }

    function hostRemoveRow(el, id) {
      if (role !== "host") return el;
      const b = document.createElement("button");
      b.type = "button";
      b.className = "vs-roster-remove";
      b.dataset.rosterRemove = id;
      b.textContent = "Remove";
      const v = _verify.get(id);
      b.setAttribute("aria-label", v
        ? "Remove this player — do it if their screen does not show " + v
        : "Remove this player from the room");
      if (hostEvictingIds.has(id)) b.disabled = true;
      b.addEventListener("click", () => removeGuest(id));
      el.appendChild(b);
      return el;
    }

    // The verification code on a DIRECT connection's row.
    function verifyRow(el, id) {
      const v = _verify.get(id);
      if (!v) return el;
      const ok = _verified.has(id), tag = span("", ok ? v + " ✓" : v);
      tag.dataset.verify = v;
      tag.title = "Verification code: it must match the code on their screen";
      el.appendChild(tag);
      if (!ok) el.appendChild(LobbyRoster.verifyButton(id, v, confirmCode));
      // The host's Remove button is hostRemoveRow's — one per row, which also
      // covers "their screen shows a different code" (a middleman).
      return el;
    }
    function removeGuest(id) {
      const t = role === "host" ? transports.get(id) : null;
      if (!t) return false;
      hostEvictingIds.add(id);
      t._hostEvict = true;
      const sess = sessions.get(id);
      if (sess) {
        try { sess.sendEvent(NetPlay.EV.LEFT, { evicted: true }); } catch (e) { /* leaving */ }
      }
      Log.info("net", "host removed " + id);
      // ACK BEFORE CLOSE: shutdown("local") lingers only ~500 ms for the SCTP
      // queue, so a LEFT sent and closed in one breath can still miss a slow
      // guest, who then reads "The host left the room". The guest closes on
      // LEFT { evicted } — that close is the ack; EVICT_GRACE_MS is the
      // fallback for a guest that never answers.
      if (!sess) { try { t.close(); } catch (e) { /* its close handler is the cleanup */ } return true; }
      if (t._evictTimer) return true;
      t._evictTimer = setTimeout(() => {
        t._evictTimer = null;
        try { t.close(); } catch (e) { /* its close handler is the cleanup */ }
      }, EVICT_GRACE_MS);
      renderRoom();
      return true;
    }

    function startFromRoom() {
      if (role !== "host" || !session || starting) return false;
      // "Everyone", not "both" — the sentence has to survive a third player.
      if (!(selfReady && peersReady())) { say("Everyone needs to be ready.", true); return false; }
      // Re-publish so a custom circuit body (or any mid-room rule change) is on
      // the wire before GO. publishSettings returns false when a custom design
      // will not encode — do not start a race the guest cannot build.
      if (!publishSettings()) { renderRoom(); return false; }
      if (!(selfReady && peersReady())) { renderRoom(); say("Everyone needs to review the updated race settings.", true); return false; }
      starting = true; if (els().start) els().start.setAttribute("aria-disabled", "true");   // cleared when the build settles, on quali BACK, or by teardown
      broadcast(NetPlay.EV.GO, { revision: settingsRevision });
      beginRace();
      return true;
    }

    // SEAL THE ROOM before the race owns the connections. close() only clears the
    // lobby's own timers, so the room-code subscription reopened by onConnected()
    // (codeHost({quiet:true}) — a fresh pending transport plus live relay sockets)
    // survived into the race for the whole HOST_TIMEOUT_MS (~120 s). A second guest
    // arriving on that still-live code drove onJoiner -> onConnected mid-race:
    // the lobby's 25 ms pump restarted alongside NetPlay, a session NetPlay never
    // adopts was built, and onConnected()'s setNetRoom(true) sent later garage /
    // race-settings exits back to the hidden #vsfriend dialog. Nobody can join a
    // race that has already started, so stop advertising one.
    function sealRoom() {
      codeReopen = null; codeParked = null; codeRotateDue = false;     // no silent reopen on some later, unrelated connect
      clearTimeout(codeReopenTimer); codeReopenTimer = null;   // incl. one already in flight
      stopCodeWait();        // cancel the poll loop AND close the Nostr room
      dropPending();         // and the half-built invite transport it minted
    }

    function qualifyingFailed() {
      cancel();
      if (G.quitToMenu) G.quitToMenu();
      if (G.announce) G.announce("COULD NOT START QUALIFYING — BACK TO MENU", 4, "info");
    }

    function beginRace() {
      // BOTH peers start the sim stream from its seed: the guest was rewound by
      // applySettings, but the host sat wherever its earlier races left it, so
      // makeCars/gridUp (a lane and a skill roll per car, a grid jitter) drew
      // different AI fields on the two screens. Re-setting the seed resets the
      // stream only (simSeed keeps _simSeed, which luckSeed reads).
      G.seed = G.seed;
      if (soloDuel === null) soloDuel = !!G.duel;
      G.duel = false;   // qualifying and the race both use the full room grid
      if (role === "host" && paceOk(G.PACE)) holdPace(G.PACE);   // what the guests were just sent
      qualiAborted = hostGoing = gridWait = false; hostGrid = null;
      if (G.raceQuali && qn().openQualiForNet) {
        friendQualifying = true;
        say("Qualifying…");
        let opened;
        const live = liveCode(), rotateDue = codeRotateDue;
        sealRoom();
        if (role === "host") { codeParked = live; codeRotateDue = rotateDue; }   // BACK from the sheet reopens it (#14538); finishStart seals it
        if (rs().setNetRoom) rs().setNetRoom(false);
        try {
          GameModes.setFlow(G, "gp");
          opened = qn().openQualiForNet(finishStart);   // calls back when TO THE GRID is pressed
        } catch (e) {
          qualifyingFailed();
          return;
        }
        close();         // the sheet is the screen now — but the SESSION stays open
        // Prepare failure leaves friendQualifying true; cancel if sheet stays hidden.
        const generation = operationGeneration;
        const stillOpening = () => operationCurrent(generation) && friendQualifying;
        Promise.resolve(opened).then(() => {
          const sheet = $("quali");
          if (stillOpening() && sheet && sheet.hidden) qualifyingFailed();
        }, () => { if (stillOpening()) qualifyingFailed(); });
        return;
      }
      finishStart();
    }

    // The senders are NetPlay's too (qualiReporters): same wire shape in both
    // phases, gated here on the lobby still holding a session.
    const { reportQuali, reportQualiLive } = NetPlay.qualiReporters(
      (type, data) => broadcast(type, data), () => !!session);

    async function finishStart(friendGrid) {
      if (!session) {   // all connections closed: q-go already closed the sheet, a silent return was a blank screen (H3-8)
        const wasGuest = role === "guest";
        cancel(); if (G.quitToMenu) G.quitToMenu();
        if (G.announce) G.announce(wasGuest ? "THE HOST LEFT — BACK TO MENU" : "EVERYONE LEFT — BACK TO MENU", 4, "info");
        return;
      }
      // THE HOST'S GRID IS THE GRID: our sheet can lack a lap (#16372 n1). Sent once: wait for it, unless it went by unusable (other rules).
      if (role === "guest" && friendQualifying && !friendGrid && !hostGoing) { gridWait = true; showRoomAgain("You are done. The race starts when the host finishes qualifying."); return; }
      const gen = beginOperation(), startingSessions = new Set(sessions.values());
      // A peer can leave this room during the build; an empty room still needs
      // its normal cleanup. Any surviving session must belong to this start.
      const current = () => operationCurrent(gen) && (!session || startingSessions.has(session));
      const held = !friendGrid && hostGrid && hostGrid.revision === settingsRevision ? hostGrid.grid : null;
      hostGrid = null; gridWait = hostFailed = false; buildGen = gen; say("Starting race…");
      sealRoom();      // idempotent: the quali branch may already have run it
      if (rs().setNetRoom) rs().setNetRoom(false);
      try {
        // A friend race is a one-off Grand Prix, never a championship round
        // or a time trial. flow/session are the authority (js/game.js).
        GameModes.enter(G, "race");
        // startRace is ASYNC: without the await netPlay.start() ran before makeCars()/gridUp(), on no cars
        // or on the OLD car objects makeCars() then replaced (owns() never matched).
        const outcome = await G.startRace({ friend: true, grid: held || friendGrid, held: !!held, live: () => sessions.size > 0 });
        starting = false; if (buildGen === gen) buildGen = 0;
        if (!current()) return; // cancel/re-entry owns a different room, including failure cleanup
        // Every failed exit ends the lobby's hold on qualifying: left true,
        // Quali.persistOrder skipped saving for the rest of the page session.
        // startRaceBody also resolves `false` (save conflict, build failed, context lost, state changed): the
        // same exit, or netPlay.start/hostStart would run over the menu and strand a netStart.
        if (outcome === false || (outcome && outcome.kind === "canceled")) { cancel(); return; }
        // Everyone left during the build: the race runs solo with no NetPlay.start, so arm the guest's
        // own-rules restore on NetPlay's local stop (the quit that ends this race) and drop the room (#7711).
        if (!sessions.size) {
          friendQualifying = false; clearInterval(pumpTimer); pumpTimer = null;
          if (role === "guest" && G.announce) G.announce("HOST LEFT — RIVALS NOW AI", 4, "info"); teardown(); role = null;
          if (G.netPlay && G.netPlay.setOnStop) G.netPlay.setOnStop(restoreOwnRules);
          close(); return;
        }
        if (hostFailed) { hostStartFailed(); return; }
        if (role === "host") {
          const grid = friendQualifying && G.cars?.length
            ? G.cars.slice().sort((a, b) => a.gridPos - b.gridPos).map((c) => c.driverId) : null;
          broadcast(QGO, grid ? { revision: settingsRevision, grid } : null);
        }
      } catch (e) {
        starting = false; if (buildGen === gen) buildGen = 0;
        if (!current()) return;
        say("Could not start the race: " + (e && e.message), true);
        friendQualifying = false;   // keep the room and its message up, but stop gating quali saves
        // beginRace hid the lobby — quit rather than idle an open session.
        const screen = els().screen;
        if (!sessions.size || (screen && screen.hidden)) {   // or everyone left mid-build: no room to go back to
          cancel(); if (G.quitToMenu) G.quitToMenu();
          // say() wrote into the hidden lobby: tell the player on the menu they land on (H30).
          if (G.announce) G.announce("COULD NOT START THE RACE — BACK TO MENU", 4, "info");
        } else { if (role === "host") { broadcast(QABORT, null); freePace(); } renderRoom(); }   // room still up: un-grey START (#10474), and bring the guests back to theirs
        return;
      }
      const started = G.netPlay.start({
        sessions: [...sessions.entries()].map(([id, s]) => ({ id, session: s })),
        session, role,
        peerProfile: firstPeer(),
        peerMods: modsFromProfile(firstPeer()),
        peers: [..._peers.entries()].map(([id, p]) => ({ id, profile: p, mods: modsFromProfile(p) })),
        onHostFailed: hostStartFailed, onStop: restoreOwnRules,   // the guest's own rules come back when the race ends
      });
      friendQualifying = false;
      clearInterval(pumpTimer);          // the game loop pumps it from here on
      pumpTimer = null;
      session = null;                    // owned by NetPlay now
      sessions.clear();
      if (!started.ok) {
        raceHeld = false; say(started.message || "Could not start the session.", true);
        // q-go already cleared qualiNetDone, so quitToMenu would not cancel.
        cancel();
        if (G.quitToMenu) G.quitToMenu();
        return;
      }
      raceHeld = true; if (role === "host") G.netPlay.hostStart();
      close();
    }

    function broadcast(type, data) {
      let ok = false;
      for (const s of allSessions()) { try { ok = s.sendEvent(type, data) || ok; } catch (e) { /* a dead session must not stop the rest */ } }
      return ok;
    }

    async function host() {
      const gen = beginOperation();
      resetSteps();
      show("hosting");   // answer the tap before the ICE_WAIT_MS credential wait
      // INVITE ANOTHER -> HOST A RACE after a code join: the reopened room code
      // stayed advertised (six relay sockets, the dead offer reposted every
      // 5 s) while this generation ignored its answers — a friend told the
      // code sat on Connecting... and got a NAT error. codeHost does the same.
      stopCodeWait(); codeReopen = null;
      clearTimeout(codeReopenTimer); codeReopenTimer = null;
      await readyIce();
      if (!operationCurrent(gen)) return cancelledResult();
      if (!newTransport("host")) return NetBytes.ERR(NetBytes.CODE.NO_TRANSPORT, noConnectionMsg());
      const pending = transport;
      say("Preparing invite… (this can take a few seconds)");
      // createInvite rethrows (createOffer on a connection CLOSE tore down): typed, as makeAnswer, not the shell's rejection overlay.
      let res;
      try { res = await NetHandshake.createInvite(pending, localProfile()); }
      catch (err) { res = NetBytes.ERR(NetBytes.CODE.INVITE_FAILED, "Could not create an invite (" + ((err && err.message) || err) + "). Tap HOST A RACE to try again."); }
      if (!operationCurrent(gen) || transport !== pending) return cancelledResult();
      // No invite handed out (#12500): close the half-built WebRTC transport, as codeHost does; keep a pc-less one (__apex.lobbyFake, harnesses): watchForOpen connects it.
      if (!res.ok) { say(res.message || "Could not create an invite.", true); if (pending.pc) dropPending(); return res; }
      const e = els();
      if (e.invite) e.invite.value = res.code;
      const scannable = drawQr(res.code);
      say(scannable
        ? "Send them the link, or have them scan the code."
        : "Send that invite code to your friend.");
      return res;
    }

    async function inviteAnother() {
      if (role !== "host") return NetBytes.ERR(NetBytes.CODE.NOT_HOST);
      if (sessions.size >= MAX_GUESTS) {
        say("That is four players — the grid is full.", true);
        return NetBytes.ERR(NetBytes.CODE.ROOM_FULL);
      }
      // Stop the reopened code room (as host() does) rather than orphan it: a stale generation
      // reposts its offer but drops every answer. CLOSE brings the same code back.
      codeParked = liveCode();
      codeReopen = null; invalidateOperations();
      stopCodeWait(); dropPending();
      clearTimeout(codeReopenTimer); codeReopenTimer = null;
      resetSteps();        // the consumed invite/QR/answer, and a camera left running from the last sub-step
      show("pick");
      if ($("vs-join")) $("vs-join").hidden = true;
      if ($("vs-code-join")) $("vs-code-join").hidden = true;
      say("Invite another player — a link or a room code, whichever suits.");
      return { ok: true, step: "pick" };
    }

    // THE JOIN IN FLIGHT, so makeAnswer() can wait for its transport. join()
    // builds nothing until readyIce() settles (up to ICE_WAIT_MS), and a guest
    // who opened an invite link has the code pre-filled — one tap on MAKE
    // ANSWER inside that window would find `transport` null and report "That
    // attempt has ended" with nothing wrong (rtc-e2e / rtc-e2e-3p fire the two
    // back to back through __apex.lobbyJoin).
    let joinP = null;
    async function join() {
      const gen = beginOperation();
      resetSteps();
      show("joining");
      const said = sayGen;
      const p = (async () => {
        await readyIce();
        if (!operationCurrent(gen)) return cancelledResult();
        // Typed, like every sibling: a bare `return` handed an awaiting caller
        // `undefined` where host()/codeHost()/codeJoin() all return a result.
        if (!newTransport("guest")) return NetBytes.ERR(NetBytes.CODE.NO_TRANSPORT, noConnectionMsg());
        // Not over something said meanwhile: a MAKE ANSWER error inside the ICE wait was wiped by this prompt.
        if (sayGen === said) say("Paste the invite code they sent you.");
        return { ok: true };
      })();
      joinP = p;
      try { return await p; } finally { if (joinP === p) joinP = null; }
    }

    // ONE ANSWER PER INVITE. The paste event and the MAKE ANSWER button both
    // route here, and a paste-then-click (or a double tap) ran acceptInvite
    // twice on the same RTCPeerConnection: the second setRemoteDescription
    // threw out of an async click handler with nothing on screen. Mirror of
    // acceptAnswer's signalingState check (NetHandshake.acceptAnswer): a
    // connection that has already taken an offer is past "stable".
    let answering = null;        // the transport an answer is being built for
    function inviteError(message, result) {
      say(message, true);
      const body = $("vs-body");
      if (body) body.scrollTop = body.scrollHeight;
      return result;
    }
    async function makeAnswer(codeIn) {
      const e = els();
      // The button reads the box, and the box holds whatever got there — a
      // link, or a code inside a message — when no paste event ran (a keyboard
      // clipboard chip, drag-drop). Resolve as deliver() does, before pairing.
      const readingGen = operationGeneration;
      const resolved = resolveCode(codeIn != null ? codeIn : (e.inviteIn ? e.inviteIn.value : ""));
      const code = typeof resolved === "string" ? resolved : await resolved;
      if (!operationCurrent(readingGen)) return cancelledResult();
      if (e.inviteIn) e.inviteIn.value = code;
      if (!code.trim()) return inviteError("Paste their invite code first.", NetBytes.ERR(NetBytes.CODE.EMPTY));
      // Shape first, connection second: a typo is refused as a typo even while
      // join() is still waiting on the ICE prefetch (the transport arrives up
      // to ICE_WAIT_MS after the tap). Transport-first reports "That attempt
      // has ended" for junk and races every slow network.
      const peek = NetHandshake.peekCode ? NetHandshake.peekCode(code) : { ok: true };
      if (!peek.ok) return inviteError(peek.message, NetBytes.ERR(peek.error, peek.message));
      // A join still waiting on the relay credentials is not "no connection":
      // wait for the transport it is about to build (joinP, above join()).
      if (!transport && joinP) {
        // Observe the join's generation without superseding the join itself.
        // CLOSE or another route may replace its transport while ICE settles.
        const joiningGen = operationGeneration;
        say("Preparing your answer…", false, true);
        await joinP;
        if (!operationCurrent(joiningGen)) return cancelledResult();
      }
      if (!transport) { say(noConnectionMsg(), true); return NetBytes.ERR(NetBytes.CODE.NO_TRANSPORT); }
      const pending = transport;
      const pc = pending.pc;
      if (answering === pending || (pc && (pc.signalingState !== "stable" || pc.remoteDescription))) {
        say("That invite was already answered — send them the answer code below.", true);
        return NetBytes.ERR(NetBytes.CODE.ALREADY_ANSWERED);
      }
      const gen = beginOperation();
      answering = pending;
      say("Reading invite…");
      let res;
      try {
        res = await NetHandshake.acceptInvite(pending, code, localProfile());
      } catch (err) {
        res = NetBytes.ERR(NetBytes.CODE.ANSWER_FAILED,
          "Could not build an answer (" + ((err && err.message) || err) + "). Tap JOIN A FRIEND and try again.");
      } finally {
        if (answering === pending) answering = null;
      }
      if (!operationCurrent(gen) || transport !== pending) return cancelledResult();
      if (!res.ok) { say(res.message || "That invite could not be read.", true); return res; }
      NetHandshake.consumeInviteUrl(); if (res.peer) _peers.set(PEER_ONE, LobbyRoster.cleanCodeProfile(res.peer));
      if (e.answer) e.answer.value = res.code;
      if (e.answerHint) e.answerHint.hidden = false;
      if (e.answerActions) e.answerActions.hidden = false;
      if (e.answerRaw) e.answerRaw.hidden = false;
      // Step 2's placeholder prose is replaced by step 2 itself.
      if (e.answerWait) e.answerWait.hidden = true;
      drawAnswerQr(res.code);
      waitForOpen();
      say("Send that answer code back, then wait for the race to start.");
      return res;
    }

    // One answer read per connection, as `answering`: a paste + ACCEPT inside the decode window
    // began a second generation, cancelling the first (which owned waitForOpen) while the
    // second failed on a pc already past have-local-offer, leaving no watcher on a live pc.
    let taking = null;
    async function acceptAnswer(codeIn) {
      if (taking && taking === transport) { say("That answer is already being read.", true); return NetBytes.ERR(NetBytes.CODE.ALREADY_ACCEPTING); }
      const e = els();
      const readingGen = operationGeneration;
      const resolved = resolveCode(codeIn != null ? codeIn : (e.answerIn ? e.answerIn.value : ""));
      const code = typeof resolved === "string" ? resolved : await resolved;
      if (!operationCurrent(readingGen)) return cancelledResult();
      if (e.answerIn) e.answerIn.value = code;
      if (!code.trim()) { say("Paste their answer code first.", true); return NetBytes.ERR(NetBytes.CODE.EMPTY); }
      const peek = NetHandshake.peekCode ? NetHandshake.peekCode(code) : { ok: true };   // shape before connection, as makeAnswer
      if (!peek.ok) { say(peek.message, true); return NetBytes.ERR(peek.error, peek.message); }
      if (!transport) { say(noConnectionMsg(), true); return NetBytes.ERR(NetBytes.CODE.NO_TRANSPORT); }
      const pending = transport;
      const id = pendingId;
      // Real attempt only — empty CONNECT must not stale a host invite in flight.
      const gen = beginOperation();
      say("Reading answer…");
      taking = pending;
      let res;
      try { res = await NetHandshake.acceptAnswer(pending, code); } finally { if (taking === pending) taking = null; }
      if (!operationCurrent(gen) || transport !== pending || pendingId !== id) return cancelledResult();
      if (!res.ok) { say(res.message || "That answer could not be read.", true); return res; }
      // Under the id of the connection this answer belongs to, NOT a fixed
      // key. As PEER_ONE, accepting a second guest overwrote the first and
      // ALSO left a phantom "peer" entry that no session ever answers for —
      // so peersReady() could never be true and START was unreachable. Found
      // by tools/net/rtc-e2e-3p, which is the only thing that can see it.
      if (res.peer) _peers.set(id || PEER_ONE, LobbyRoster.cleanCodeProfile(res.peer));
      waitForOpen();
      return res;
    }

    // Same handshake, same codes on the wire — a relay carries the two strings
    // instead of a human. ALWAYS SHOWN: with no private Worker URL set the
    // public Nostr relay pool is the courier (NetRendezvous), so there is no
    // unconfigured state to hide behind. It never replaces the link/QR flow:
    // everything else in this game is static files that cannot break, and this
    // one depends on servers somebody else keeps alive. When it fails it must
    // fall back, not fail the lobby.

    function stopCodeWait() {
      if (codeWait) codeWait.cancelled = true;
      codeWait = null;
      if (codeRoom && codeRoom.stop) { try { codeRoom.stop(); } catch (e) { /* already gone */ } }
      codeRoom = null;
    }

    function showCodeStep(mode, headline, hint) {
      const e = els();
      show("code");
      if (e.codeHead) e.codeHead.textContent = headline;
      if (e.codeHint) e.codeHint.textContent = hint || "";
      if (e.codeShow) e.codeShow.hidden = mode !== "show";
      if (e.codeInputWrap) e.codeInputWrap.hidden = mode !== "input";
      const privateRelay = NetRendezvous.usingPrivateRelay();
      if (e.codeIn) {
        e.codeIn.maxLength = privateRelay ? 64 : 12;   // 8 letters plus the spaces or dashes a reader types
        e.codeIn.placeholder = privateRelay ? "Paste their 32-character token" : "ABCD2345";
        e.codeIn.setAttribute("aria-label", privateRelay ? "Private room token" : "Room code");
      }
      if (e.codeValue) e.codeValue.setAttribute("data-private", String(privateRelay));
    }

    // Paint the eight-letter (or private) code into #vs-code-value and arm
    // SHARE/COPY only when the invite is live on the relay. A code shown
    // earlier during createInvite left guests burning JOIN_TIMEOUT on an
    // empty topic while the host still said "Preparing…".
    function paintHostCode(code) {
      const e = els();
      if (e.codeValue) e.codeValue.textContent = code || "";
      if (e.codeShow) e.codeShow.hidden = !code;
      for (const id of ["vs-code-share", "vs-code-copy"]) {
        const b = $(id);
        if (b) b.disabled = !code;
      }
    }

    // HOST: make a code, publish the invite under it, wait for the answer.
    // opts.code   reopen the SAME room after a guest connected (see onJoiner)
    // opts.quiet   do not repaint the code step — we are already past it
    async function codeHost(opts) {
      opts = opts || {};
      const gen = beginOperation();
      codeOpening = opts.quiet ? { code: opts.code, gen } : null;
      resetSteps(); stopCodeWait();
      await readyIce();
      if (!operationCurrent(gen)) return cancelledResult();
      if (!newTransport("host")) return NetBytes.ERR(NetBytes.CODE.NO_TRANSPORT, noConnectionMsg());
      const initialTransport = transport;
      const code = opts.code || NetRendezvous.makeCode();
      if (!code) { say("This browser cannot create a secure room token. Use the invite link instead.", true); dropPending(); return NetBytes.ERR(NetBytes.CODE.CRYPTO); }
      // The room is CLOSED while our own ICE runs and reopened afterwards (see
      // onJoiner), so this path runs twice per guest. The second time we are
      // already in the waiting room and must not drag the player back to the
      // code screen.
      if (!opts.quiet) {
        const privateRelay = NetRendezvous.usingPrivateRelay();
        showCodeStep("show", privateRelay ? "Your private room token" : "Your room code",
          privateRelay ? "Copy or share this token with your friend, who needs the same private relay configured. Keep it private." : "Read this to your friend.");
        // Keep SHARE/COPY dark and the digits blank until createInvite AND the
        // first offer publish both succeed — never hand out a dead code.
        paintHostCode("");
        say("Preparing… (this can take a few seconds)");
      }

      let invite;   // typed on a throw, as host()
      try { invite = await NetHandshake.createInvite(initialTransport, localProfile()); }
      catch (err) { invite = NetBytes.ERR(NetBytes.CODE.INVITE_FAILED, "Could not create an invite (" + ((err && err.message) || err) + "). Tap NEW CODE to try again."); }
      if (!operationCurrent(gen) || transport !== initialTransport) return cancelledResult();
      if (!invite.ok) { say(invite.message || "Could not create an invite.", true); dropPending(); return invite; }

      codeWait = { cancelled: false };

      if (!NetRendezvous.usingPrivateRelay()) {
        // SURVIVES A REOPEN of the same code. A guest re-posts its sealed answer
        // 3x over ~3.6 s (nostr.js), and a room reopened 250 ms after that guest
        // connected started with an empty set — it took the repost against the
        // NEW offer, closed the room for an attempt that could never connect,
        // and the next friend with the code found nothing. A fresh room starts clean.
        if (!opts.quiet || !_answersSeen || _answersSeen.code !== code) _answersSeen = { code, set: new Set() };
        const answersSeen = _answersSeen.set;
        // Two different answer strings can both pass the transport guard and
        // both enter acceptAnswer: decode/localBuild are awaited BEFORE the
        // have-local-offer check, and stopCodeWait runs only after a success.
        // A second arrival during that await must not start a second
        // negotiation, and must not be blacklisted — the guest will retry.
        let answerInFlight = false;
        const sub = await NetRendezvous.hostRoom({
          code, token: codeWait,
          mine: invite.code,
          onFail: (r) => {
            if (!operationCurrent(gen)) return;
            if (!r || r.error === "cancelled" || r.error === "stopped") return;
            // An ADVISORY is a warning about a room that is still running —
            // say it, but do not forget the room, or the next rotate()/stop()
            // has nothing to act on and the code silently stops working.
            if (r.advisory) { say(r.message, true); return; }
            codeRoom = null;
            // Before dropPending clears pollTimer: empty room + armed watcher
            // still needs the INVITE ANOTHER expiry copy (not failureMsg TURN).
            const watcherArmed = !!pollTimer;
            // Drop the half-built invite transport/PC for THIS attempt. Leaving
            // it after expiry (or a courier fail) leaked the RTCPeerConnection,
            // kept status().pending true, and blocked a retry from the same guest.
            // Connected guests live in `transports`/`sessions` — dropPending()
            // does not touch them.
            dropPending();
            // onConnected() reopens the code for the next arrival; its expiry
            // (HOST_TIMEOUT_MS ≈ 120 s) later is not a failure of a room that is already full.
            // A quiet room is the waiting room (rotated after a remove): host copy,
            // never nostr's guest "Check the letters…" (H3-7; closed PR #3535).
            if (r.error === "expired" && (sessions.size || watcherArmed || opts.quiet)) {
              const msg = "The room code has expired — INVITE ANOTHER makes a new one.";
              tagFailReason("expired", msg);
              say(msg);
              return;
            }
            // Nobody in, nothing watching: take the dead code down, in host copy
            // (nostr's is the GUEST's "Check the letters…") (#2200).
            if (r.error === "expired" && !opts.quiet) {
              const msg = "The room code expired — tap NEW CODE for another.";
              paintHostCode(""); tagFailReason("expired", msg); say(msg, true);
              return;
            }
            if (r.error === "expired" || r.error === "no_relay") {
              tagFailReason(r.error, r.message);
              say(r.message || "The room service went away. Use the invite link or QR instead.", true);
              return;
            }
            say(r.message || "The room service went away. Use the invite link or QR instead.", true);
          },
          onTick: () => {
            if (!operationCurrent(gen)) return;
            say(sessions.size
              ? "In the room: " + (sessions.size + 1) + ". Still open (code " + code + ")"
              : "Waiting for them to join… (code " + code + ")");
          },
          // The first arrival gets the invite already prepared; everyone after
          // gets a fresh transport and a fresh offer.
          // Only called to REPLACE an offer somebody has taken, never per
          // arrival — minting is a whole RTCPeerConnection plus an ICE gather,
          // and doing that on every join is what got us rate-limited.
          mintOffer: async () => {
            if (!operationCurrent(gen) || sessions.size >= MAX_GUESTS) return null;      // stale/full
            await readyIce();
            if (!operationCurrent(gen)) return null;
            if (!newTransport("host")) return null;
            const pending = transport;
            const more = await NetHandshake.createInvite(pending, localProfile());
            if (!operationCurrent(gen) || transport !== pending) return null;
            return more.ok ? more.code : null;
          },
          onJoiner: async (_who, answer) => {
            if (!operationCurrent(gen)) return;
            if (answersSeen.has(answer)) return;
            // MARK IT SEEN ONLY ONCE IT CAN BE ACTED ON. Recording it before
            // the guard below meant an answer that arrived a moment too early
            // — between transports, or before pendingId was set — was dropped
            // AND blacklisted, so the guest's retries all matched
            // answersSeen and were ignored. The host then waited for an answer
            // it had already thrown away, which on a LAN, where ICE cannot be
            // at fault, presents as a permanent "Connecting…".
            if (!transport || !pendingId) return;   // nothing awaiting an answer
            if (answerInFlight) return;
            answerInFlight = true;
            answersSeen.add(answer);
            const pending = transport;
            const id = pendingId;
            const acc = await NetHandshake.acceptAnswer(pending, answer);
            if (!operationCurrent(gen) || transport !== pending || pendingId !== id) {
              answerInFlight = false;
              return;
            }
            if (!acc.ok) {
              // A rejected answer must not stay blacklisted either: the guest
              // may repost the same string against a transport that is by then
              // ready for it.
              // EXCEPT wrong_offer: guest 2's repost of an answer to offer A (dropped
              // in flight above) landing after the reopen minted offer B. No later
              // transport can take it, so it stays seen and silent, like guest 1's.
              answerInFlight = false;
              if (acc.error !== "wrong_offer") answersSeen.delete(answer);
              if (acc.error !== "already_answered" && acc.error !== "wrong_offer") say(acc.message || "That answer could not be read.", true);
              return;
            }
            if (acc.peer) _peers.set(id, LobbyRoster.cleanCodeProfile(acc.peer));
            // CLOSE THE ROOM WHILE THIS ANSWER NEGOTIATES, REOPEN ONCE IT IS UP.
            //
            // Historically this got Trystero's own RTCPeerConnection out of
            // the way of ours (measured: its connection starved every one of
            // our 36 candidate pairs on iOS Safari). The direct exchange has
            // no such connection any more — only our WebSockets — but the
            // close still carries the invariant the whole lobby is built on:
            // ONE NEGOTIATION IN FLIGHT. The room's next joiner would call
            // mintOffer -> newTransport(), and newTransport() REPLACES the
            // pending RTCPeerConnection, i.e. the one this answer is mid-ICE
            // on. So: close the six relay sockets now, let ICE run alone,
            // and onConnected() reopens the same code (codeReopen, 250 ms,
            // generation-guarded) with a fresh offer for the next arrival.
            codeReopen = code;
            stopCodeWait();
            waitForOpen();
          },
        });
        if (!operationCurrent(gen)) {
          if (sub && sub.stop) { try { sub.stop(); } catch (e) { /* cancellation is already complete locally */ } }
          return cancelledResult();
        }
        // directExchange can resolve !ok (UNSUPPORTED, NO_MODULE, CRYPTO) without
        // ever calling onFail, so onFail's dropPending never ran: the invite
        // transport stayed open and status().pending stayed true (#12495).
        if (!sub.ok) { say(sub.message || "Could not open that room.", true); stopCodeWait(); dropPending(); return sub; }
        codeRoom = sub; codeRoomCode = code; codeOpening = null;
        if (!opts.quiet) { codeParked = null; codeRotateDue = false; }   // a new code replaces a parked one
        // First publish path returned ok — safe to share the code now.
        if (!opts.quiet) {
          paintHostCode(code);
          say("Waiting for them to join…");
        }
        return { ok: true, code, subscribed: true };
      }

      // PRIVATE RELAY: a mailbox with two slots, so one guest. Unchanged.
      // Reveal once the invite exists; swap() posts the offer as its first step.
      if (!opts.quiet) {
        paintHostCode(code);
        say("Waiting for them to join…");
      }
      const got = await NetRendezvous.swap({
        code, mine: invite.code, slot: "offer", want: "answer",
        token: codeWait,
        onTick: () => {
          if (operationCurrent(gen)) say("Waiting for them to join… (code " + code + ")");
        },
      });
      if (!operationCurrent(gen) || transport !== initialTransport) return cancelledResult();
      if (!got.ok) {
        if (!opts.quiet) paintHostCode("");
        if (got.error !== "cancelled") say(got.message, true);
        dropPending();
        return got;
      }
      const acc = await NetHandshake.acceptAnswer(initialTransport, got.payload);
      if (!operationCurrent(gen) || transport !== initialTransport) return cancelledResult();
      if (!acc.ok) { say(acc.message || "That answer could not be read.", true); dropPending(); return acc; }
      if (acc.peer) _peers.set(pendingId || PEER_ONE, LobbyRoster.cleanCodeProfile(acc.peer));
      waitForOpen();
      return { ok: true, code };
    }

    // GUEST: fetch the invite the host published, answer it under the same code.
    async function codeJoin(codeIn) {
      const gen = beginOperation();
      stopCodeWait();
      const e = els();
      const raw = codeIn != null ? codeIn : (e.codeIn ? e.codeIn.value : "");
      const code = NetRendezvous.normalise(raw);
      if (!NetRendezvous.valid(code)) {
        say(NetRendezvous.usingPrivateRelay()
          ? "Private rooms need a new 32-character token. Ask the host to share a new token, or use the invite link."
          : "That is not a room code — eight letters and numbers (six from an older version).", true);
        return NetBytes.ERR(NetBytes.CODE.BAD_CODE);
      }
      await readyIce();
      if (!operationCurrent(gen)) return cancelledResult();
      if (!newTransport("guest")) return NetBytes.ERR(NetBytes.CODE.NO_TRANSPORT, noConnectionMsg());
      let pending = transport;   // replaced when a newer offer is answered (reply, below)
      say("Looking for that room…");
      codeWait = { cancelled: false };
      // Start watching at answer time: 5.2 s of reposts nearly exhaust the host's 6 s timeout.
      let answered = null, watching = false;
      const watch = () => { if (!watching) { watching = true; waitForOpen(); } };
      const pid = pendingId;   // onConnected() nulls pendingId once it adopts the transport
      // Never overwrite a live room status with "Looking…" (build 14296).
      let found = false;
      const done = await NetRendezvous.swap({
        code, slot: "answer", want: "offer", token: codeWait,
        // Relays can replay consumed offers. Answer newer ones until connected.
        reanswer: true,
        onFail: (r) => { if (r && r.advisory && operationCurrent(gen) && !transports.has(pid)) say(r.message, true); },
        onTick: () => {
          if (!operationCurrent(gen) || found || watching || transports.has(pid)) return;
          say("Looking for that room… (code " + code + ")");
        },
        reply: async (inviteCode) => {
          if (!operationCurrent(gen) || transport !== pending) return null;
          if (answered && answered.ok) {
            // Nostr keeps publishing the first answer if a re-answer fails. Keep
            // its transport and watcher until a replacement is ready to publish.
            const old = pending;
            const keep = () => transports.has(pid) || old.status === NetTransport.STATUS.OPEN || old.stats?.()?.connection === "connected";
            if (keep()) return null;
            const fresh = makeTransport({ role: "guest", name: "guest" });
            if (!fresh) return null;
            replacing.add(old);
            let res;
            try {
              res = await NetHandshake.acceptInvite(fresh, inviteCode, localProfile());
              if (!res.ok || !operationCurrent(gen) || transport !== old || keep()) return null;
              pending = newTransport("guest", fresh);
            } finally {
              replacing.delete(old);
              if (pending !== fresh) { try { fresh.close(); } catch (_) { /* already closed */ } }
            }
            if (res.peer) _peers.set(PEER_ONE, LobbyRoster.cleanCodeProfile(res.peer));
            answered = res;
            waitForOpen();   // the watcher on the dropped transport ended with it
            return res.code;
          }
          found = true;
          say("Found it — answering…");
          // Use the full ICE gather here. readyIce already bounds the credentials wait.
          const res = await NetHandshake.acceptInvite(pending, inviteCode, localProfile());
          if (!operationCurrent(gen) || transport !== pending) return null;
          if (!res.ok) { answered = res; return null; }
          if (res.peer) _peers.set(PEER_ONE, LobbyRoster.cleanCodeProfile(res.peer));
          answered = res;
          watch();
          return res.code;
        },
      });
      // `transport !== pending` is also SUCCESS now: onConnected() may have adopted it.
      if (!operationCurrent(gen)) return cancelledResult();
      if (transport !== pending && !transports.has(pid)) return cancelledResult();
      // The 12 s deadline may race a repost. An adopted connection already succeeded.
      if (!done.ok && done.error === "expired" && transports.has(pid)) {
        watch();
        return { ok: true, code };
      }
      if (!done.ok) {
        const why = (done.error === "reply_failed" && answered && !answered.ok) ? answered : done;
        if (why.error === "expired" || why.error === "no_relay") tagFailReason(why.error, why.message);
        if (why.error !== "cancelled") say(why.message || "Could not join that room.", true);
        if (transport === pending) dropPending();   // its RTCPeerConnection, not left open until GO/CLOSE (#2200)
        return why;
      }
      watch();
      if (transport === pending) say("Joining…");   // not over a "Connected." that already landed
      return { ok: true, code };
    }

    // There is no "no relay" state to report. NetRendezvous.configured() is
    // unconditionally true BY DESIGN — with no private Worker URL set, room
    // codes fall back to the public Nostr relay pool, which needs no account
    // and nothing deployed (js/net/rendezvous.js, and pinned by
    // tests/unit/net-rendezvous.test.mjs). Two guards here tested that function and
    // therefore could never fire, and the message they would have shown —
    // "Room codes need a relay deployed" — was the opposite of true. Both are
    // deleted rather than rewritten: an unreachable branch that lies is worse
    // than no branch. Real relay failures surface from exchange() as typed
    // errors (all_rejected, timeout) and are reported where they happen.

    // A PHONE THAT HOSTS FALLS ASLEEP, which is why "desktop hosts → phone
    // joins" works while the reverse, unguarded, does not (reported from a
    // real pair of devices). Hosting means WAITING — you tap NEW CODE, put the
    // phone down, and spend half a minute getting the other machine into the
    // lobby. In that time the screen locks, the mobile browser suspends the
    // page, the relay WebSocket dies, and the friend's answer arrives at a
    // page that is asleep. The guest never has this problem, because joining
    // is the one moment the phone is guaranteed to be in somebody's hand.
    //
    // So the lobby holds a SCREEN WAKE LOCK while it is open. Browsers
    // release the lock on every hide (that is spec), so it is re-acquired on
    // return; close() and cancel() drop it. Where the API is missing (older
    // iOS) this is a silent no-op — it degrades to no lock, never to an error.
    let wake = null;
    let wakeWanted = false;
    let wakeRequest = null;
    let wakeGeneration = 0;
    function releaseWake(lock) {
      try {
        const released = lock && lock.release();
        if (released && typeof released.catch === "function") released.catch((e) => { Log.debug("net", "wake lock release rejected:", e && e.message); });
      } catch (e) { /* missing/released wake locks degrade to the sleeping behavior */ }
    }
    function holdWake() {
      wakeWanted = true;
      try {
        if (!navigator.wakeLock || wake || wakeRequest) return;
        const gen = ++wakeGeneration;
        let pending = null;
        pending = Promise.resolve(navigator.wakeLock.request("screen")).then((l) => {
          if (wakeRequest === pending) wakeRequest = null;
          if (!wakeWanted || gen !== wakeGeneration) {
            // The lobby closed (or closed and reopened) while permission was in
            // flight. A late sentinel belongs to that old request and must never
            // survive into the new screen.
            releaseWake(l);
            if (wakeWanted) holdWake();
            return;
          }
          wake = l;
          l.addEventListener("release", () => { if (wake === l) wake = null; });
        }).catch((e) => { if (wakeRequest === pending) wakeRequest = null; Log.debug("net", "screen wake lock refused:", e && e.message); });
        wakeRequest = pending;
      } catch (e) { /* no wake-lock API: degrade to the sleeping behaviour */ }
    }
    function dropWake() {
      wakeWanted = false;
      wakeGeneration++;
      const held = wake;
      wake = null;
      releaseWake(held);
    }
    let lobbyListenersWired = false;   // wire() runs twice (game.js, lazy-bundles); create() once, so no guard below (#10158 m3)
    if (typeof document !== "undefined" && document.addEventListener) {
      document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible" && wakeWanted) holdWake(); });
    }

    // Title sheets that own the top layer. ensureNet().then(open) must not
    // unhide #vsfriend after How to Play (or Career / Select / …) already
    // opened — both are dialog.screen, last showModal wins. Same race class as
    // DataHub.open's blockingLayer (js/data/hub.js): one static selector, no
    // dynamic getElementById loop. Omit #vsfriend (we open it); include #datahub.
    // #overlay is the title we open FROM; pause stacks stay out so mid-race
    // help is untouched.
    const BLOCKING_SEL = (
      "#howtoplay,#career,#career-offers,#career-history,#career-guide,#select," +
      "#teampicker,#carsetup,#photo-studio,#season-setup,#track-detail," +
      "#race-settings,#customize,#trackdesigner,#standings,#quali,#spotifypanel," +
      "#lighting,#camtune,#flyby,#freecam,#garrival,#duel-picker,#datahub,#bench"
    );
    function blockingTitleSheet() {
      if (typeof document.querySelectorAll !== "function") return null;
      const nodes = document.querySelectorAll(BLOCKING_SEL);
      for (let i = 0; i < nodes.length; i++) {
        if (nodes[i] && !nodes[i].hidden) return nodes[i];
      }
      return null;
    }

    function open() {
      const block = blockingTitleSheet();
      if (block) {
        Log.info("net", "lobby open skipped — #" + (block.id || "?") + " is up");
        return false;
      }
      invalidateOperations(); dropEls();
      holdWake();
      Log.info("net", "lobby open");
      try { if (NetTransport.prefetchIce) NetTransport.prefetchIce(); } catch (e) { /* the relay race degrades to STUN-only */ }
      const e = els();
      if (!e.screen) return false;
      _peers.clear(); _ready.clear(); selfReady = false; clashClear(); myRank = Infinity;
      show("pick");
      // inviteAnother() hides these; a fresh open must always offer all four
      // routes again, or a player who once invited a second guest can never
      // JOIN anybody afterwards.
      if ($("vs-join")) $("vs-join").hidden = false;
      if ($("vs-code-join")) $("vs-code-join").hidden = false;
      resetSteps();
      const raw = document.querySelector("#vs-hosting .vs-raw");
      if (raw) raw.open = false;
      say("");
      e.screen.hidden = false; if (typeof Screens !== "undefined" && Screens.scrollTop) Screens.scrollTop(e.screen);   // reopen at the top (G577)
      return true;
    }

    // BACK from the qualifying sheet: the session is still ours (NetPlay has
    // not adopted it) and the peers are still in the room. Do NOT open() —
    // that wipes _peers — and do NOT cancel() — that tears the RTC down.
    // Just put the waiting room back on screen and mark netRoom so garage /
    // race-settings return here instead of starting a solo GP.
    function releaseFriendQualiUI() {
      friendQualifying = false;
      starting = false;
      qualiAborted = true; gridWait = false; hostGrid = null; if (role === "host") freePace();   // back in the room: the host may change it
      if (qn().takeGoCallback) qn().takeGoCallback();
      else if (qn().resetSoft) qn().resetSoft();
      try {
        if (typeof Screens !== "undefined" && Screens.go) Screens.go("quali", true);
      } catch (e) { /* Screens absent in isolated tests */ }
      showRoomAgain("Qualifying cancelled.");
    }
    function showRoomAgain(msg) {
      const quali = $("quali");
      if (quali) quali.hidden = true;
      if (qn().refreshQualiGate) qn().refreshQualiGate();
      if (rs().setNetRoom) rs().setNetRoom(true);
      const e = els();
      if (e.screen) e.screen.hidden = false;
      show("room");
      renderRoom();
      if (role === "host" && codeParked) reopenRoom(transports.size < MAX_GUESTS);
      say(msg);
    }
    function abortQuali() {
      releaseFriendQualiUI();
      if (role === "guest" || role === "host") broadcast(QABORT, null);
      Log.info("net", "lobby abortQuali");
      return true;
    }

    function close() {
      invalidateOperations(); consumeHandledInvite();
      stopPoll();
      Log.info("net", "lobby close");
      stopScan();
      // Keep wake during friend quali (session stays open while lobby is hidden).
      if (!friendQualifying) dropWake();
      const e = els();
      if (e.screen) e.screen.hidden = true;
      dropEls();
    }

    // Abandoning the lobby must tear the half-built connection down, or a
    // stale RTCPeerConnection sits there gathering candidates forever.
    // Shared with the empty-room BACK (#11832 A3); quali flags drop BEFORE teardown() (its onClose reads friendQualifying).
    function dropQualiFlags() { friendQualifying = false; qualiAborted = false; gridWait = false; hostGrid = null; }
    function resetSeat() { _peers.clear(); _ready.clear(); selfReady = false; clashClear(); myRank = Infinity; restoreOwnRules(); }
    function cancel() {
      dropQualiFlags(); stopScan();
      stopCodeWait();
      codeReopen = null; codeParked = null;
      clearTimeout(codeReopenTimer); codeReopenTimer = null;
      teardown(); role = null; resetSeat();
      // THE ROOM FLAG DIES WITH THE ROOM: only a race start cleared netRoom, so after CLOSE a solo START re-showed this dialog.
      if (rs().setNetRoom) rs().setNetRoom(false);
      close();
    }

    function wire() {
      const on = (id, fn) => { const b = $(id); if (b) b.onclick = fn; };
      // TILT NEEDS A TAP. A friend race starts from the NETWORK (startRace with
      // no gesture), where iOS's motion permission cannot be asked
      // (DeviceOrientationEvent.requestPermission needs transient activation —
      // https://w3c.github.io/deviceorientation/) and the solo RACE! button's
      // enableTilt() never runs: a tilt player raced with no steering. Every
      // lobby button that leads to a race asks here, inside its own click.
      const tiltToo = (fn) => (...a) => {
        if (G.getSteerMode && G.getSteerMode() === "tilt" && G.enableTilt) G.enableTilt();
        return fn(...a);
      };
      on("vs-host", tiltToo(host));
      on("vs-join", tiltToo(join));
      // Called with NO argument on purpose. Both take an optional code so a
      // test can drive the handshake without scraping textareas — and wiring
      // them as bare handlers passes the CLICK EVENT as that code, which is not
      // null, so the textarea is ignored and code.trim() throws on a MouseEvent.
      // The visible symptom is the opposite of a crash: pasting junk silently
      // does nothing instead of explaining itself.
      on("vs-make-answer", () => makeAnswer());
      on("vs-accept", () => acceptAnswer());
      on("vs-copy-invite", () => copy(($("vs-invite") || {}).value || ""));
      on("vs-copy-answer", () => copy(($("vs-answer") || {}).value || ""));
      on("vs-share-invite", shareInvite);
      on("vs-share-answer", shareAnswer);
      on("vs-scan-invite", () => scan("invite"));
      on("vs-scan-answer", () => scan("answer"));
      on("vs-paste-invite", () => pasteInto("invite"));
      on("vs-paste-answer", () => pasteInto("answer"));
      on("vs-scan-cancel", () => { stopScan(); say(""); });
      on("vs-edit-race", () => { if (role === "host" && rs().openRaceSetup) rs().openRaceSetup(); });
      // Withdraw READY BEFORE the garage opens (#1919): the garage edits G.driverIdx
      // live, and a host seeing our old profile as READY could start with it.
      // Exit (roomChanged("car")) re-announces; READY again is the player's call.
      on("vs-edit-car", () => {
        if (!G.openGarageFrom) return;
        if (selfReady) setReady(false);
        G.openGarageFrom("vsfriend");
      });
      on("vs-ready", tiltToo(() => setReady(!selfReady)));
      on("vs-invite-more", inviteAnother);
      on("vs-code-host", tiltToo(() => codeHost()));   // never the click event as opts
      on("vs-code-join", () => {
        invalidateOperations();
        const privateRelay = NetRendezvous.usingPrivateRelay();
        showCodeStep("input", privateRelay ? "Paste their private room token" : "Enter their code",
          privateRelay ? "Paste all 32 characters shared by your friend. Both players need the same private relay configured." : "Eight letters and numbers (six from an older version).");
        const box = $("vs-code-in");
        if (box) { box.value = ""; box.focus(); }
      });
      on("vs-code-go", tiltToo(() => codeJoin()));
      on("vs-code-copy", () => copy(($("vs-code-value") || {}).textContent || ""));
      on("vs-code-share", () => {
        const c = ($("vs-code-value") || {}).textContent || "";
        return handOff({ title: "Apex 26", text: "Race me on Apex 26 — " + (NetRendezvous.usingPrivateRelay() ? "private room token " : "room code ") + c }, c);
      });
      on("vs-start", () => (starting || !(selfReady && peersReady()) ? startFromRoom : tiltToo(startFromRoom))());   // a refused press asks for no tilt
      // In a room, a sub-step steps back to the room: abandon the half-built
      // invite, keep the guests. A camera never outlives the step that opened it.
      const backToRoom = () => {
        codeParked = liveCode(); codeReopen = null;   // incl. a NEW CODE nobody has answered yet (#14538)
        invalidateOperations(); stopScan(); dropPending(); stopCodeWait();
        if (codeParked) reopenRoom(transports.size < MAX_GUESTS);
        show("room"); renderRoom(); say("");
      };
      const leaveRoom = () => {
        cancel();
        // Honor a deferred invite only when it still matches the current link.
        const waiting = deferredInvite; deferredInvite = null;
        if (deferredInviteButton) deferredInviteButton.hidden = true;
        if (waiting && NetHandshake.inviteFromUrl() === waiting) openFromUrl();
      };
      on("vs-close", () => {
        const e = els();
        if (transports.size > 0 && e.roomStep && e.roomStep.hidden) { backToRoom(); return; }
        leaveRoom();
      });
      // Build BACK beside CLOSE. show() owns its visibility.
      const close = $("vs-close");
      if (!backBtn && close && close.parentNode) {
        backBtn = document.createElement("button");
        backBtn.type = "button"; backBtn.id = "vs-back"; backBtn.className = "bigbtn alt"; backBtn.textContent = "BACK";
        backBtn.hidden = true;
        close.parentNode.insertBefore(backBtn, close);
      }
      if (!deferredInviteButton && close?.parentNode) {
        deferredInviteButton = document.createElement("button");
        deferredInviteButton.type = "button"; deferredInviteButton.id = "vs-open-incoming";
        deferredInviteButton.className = "bigbtn alt"; deferredInviteButton.hidden = true;
        deferredInviteButton.textContent = "LEAVE ROOM AND OPEN INVITE";
        deferredInviteButton.onclick = () => {
          if (deferredInvite && deferredInvite === NetHandshake.inviteFromUrl()) leaveRoom();
        };
        close.parentNode.insertBefore(deferredInviteButton, close);
      }
      if (backBtn) backBtn.onclick = () => {
        if (transports.size > 0) { backToRoom(); return; }
        invalidateOperations(); dropQualiFlags(); stopScan(); stopCodeWait();
        codeReopen = null; codeParked = null;
        teardown(); role = null; resetSeat(); resetSteps();
        // An emptied room's INVITE ANOTHER hid the JOIN routes and left the
        // room flag up; with nobody connected the pick is a fresh start, as open().
        if (rs().setNetRoom) rs().setNetRoom(false);
        if ($("vs-join")) $("vs-join").hidden = false;
        if ($("vs-code-join")) $("vs-code-join").hidden = false;
        // No room is left, so a link deferred while hosting opens now (#12526 R2).
        const waiting = deferredInvite; deferredInvite = null;
        show("pick"); say("");
        if (waiting && NetHandshake.inviteFromUrl() === waiting) openFromUrl();
      };
      if (!lobbyListenersWired) {
        lobbyListenersWired = true;
        const onPaste = (id, kind) => { const box = $(id); if (box) box.addEventListener("paste", () => setTimeout(() => deliver(kind, box.value), 0)); };
        onPaste("vs-invite-in", "invite"); onPaste("vs-answer-in", "answer");
        document.addEventListener("visibilitychange", () => { if (document.hidden) stopScan(); });
        if (typeof window !== "undefined" && window.addEventListener) window.addEventListener("hashchange", openFromUrl);
      }
      if (!NetScan.supported()) {
        for (const id of ["vs-scan-invite", "vs-scan-answer"]) {
          const b = $(id);
          if (b) b.hidden = true;
        }
      }
      const si = $("vs-share-invite");
      if (si && !canShare()) si.textContent = "COPY LINK";
      const sa = $("vs-share-answer");
      if (sa && !canShare()) sa.hidden = true;
      openFromUrl();
      return true;
    }

    // THE ONE WAY IN FROM A `#vs=` LINK, at boot and on hashchange. The fragment
    // stays until the invite is accepted or the lobby closes (consumeInviteUrl
    // in makeAnswer/close), exactly as at boot. Idempotent: the same code on an
    // open lobby is not re-run, and a live room or a running race is never torn
    // down by a link — the fragment waits for the player instead.
    function openFromUrl() {
      const code = NetHandshake.inviteFromUrl();
      if (!code) {
        deferredInvite = null;
        if (deferredInviteButton) deferredInviteButton.hidden = true;
        return false;
      }
      const e = els();
      if (code === urlInvite && e.screen && !e.screen.hidden) return false;
      const racing = typeof UiLayers !== "undefined" && UiLayers && UiLayers.inRace && UiLayers.inRace();
      // Guest code-wait: a newer #vs= invite cancels relay poll + pending pc (#14660).
      if (role === "guest" && codeWait && !session && !transports.size) {
        invalidateOperations(); stopCodeWait(); dropPending();
      }
      // A HOST with an offer out (or a room code posted) is "in a room" too: a
      // link tapped into the running app (Android link capture, or the host
      // checking their own copied link) must not join() through it:
      // newTransport would drop the pending offer and the friend's answer
      // would fail as "too late".
      const hosting = role === "host" && (!!transport || !!codeRoom);
      if (racing || session || transports.size > 0 || hosting) {
        Log.info("net", "lobby invite link ignored: " + (racing ? "racing" : "in a room"));
        if (!racing && e.screen && !e.screen.hidden) {
          deferredInvite = code;
          if (deferredInviteButton) deferredInviteButton.hidden = false;
          say(transports.size ? "A friend's invite arrived. Open it when you are ready to leave this room."
            : "A friend's invite link arrived — CLOSE this room to join it.");
        }
        return false;
      }
      deferredInvite = null;
      // open() can refuse (title sheet already up); do not join() into a hidden lobby.
      // A refused link was not handled: urlInvite stays put so CLOSE keeps it (#12526 R1).
      if (!open()) return false;
      urlInvite = code;
      join();
      const box = $("vs-invite-in");
      if (box) box.value = code;
      return true;
    }

    return {
      wire, open, cancel, abortQuali, host, join, makeAnswer, acceptAnswer,
      shareInvite, shareAnswer, openFromUrl,
      scan, stopScan,
      codeHost, codeJoin,
      watchForOpen: waitForOpen,
      roomChanged, setReady, startFromRoom, removeGuest,
      verifyCodes: () => Object.fromEntries(_verify),
      confirmCode, unverifiedCodes: () => unverified().length,
      // Mint a further invite without disturbing the room. Host only, capped.
      inviteAnother,
      peerSeats,
      reportQuali, reportQualiLive,
      qualifying: () => friendQualifying, screenOpen: () => !!(els().screen && !els().screen.hidden), // update door (#9174)
      roomState: () => ({
        open: !!(els().roomStep && !els().roomStep.hidden),
        role, selfReady, qualiAborted, peerReady: peersReady(), peer: firstPeer(),
        peers: [..._peers.values()],
      }),
      localProfile, modsFromProfile, setTransportFactory,
      failureMsg,
      sdp: () => {
        const t = transport || [...transports.values()][0];
        const pc = t && t.pc;
        if (!pc) return null;
        const types = (s) => NetSdp.candidateLines(s)
          .map((l) => l.split(" ").slice(4, 8).join(" "));
        const local = pc.localDescription && pc.localDescription.sdp;
        const remote = pc.remoteDescription && pc.remoteDescription.sdp;
        return {
          ice: pc.iceConnectionState, conn: pc.connectionState,
          localTypes: types(local), remoteTypes: types(remote),
          local, remote,
          _pc: pc,
        };
      },
      status: () => ({
        role, statusText,
        // How many are actually IN, not whether a handshake is in flight.
        connected: transports.size > 0,
        guests: transports.size,
        pending: !!transport,
        wire: transport && transport.stats ? transport.stats()
          : ([...transports.values()][0] || {}).stats ? [...transports.values()][0].stats() : null,
      }),
    };
  }

  return { create };
})();
Object.freeze(NetLobby);
