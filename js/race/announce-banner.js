/* Apex 26 — AnnounceBanner: the race-radio card, its floor and its queue.
   Moved out of game.js (#1654). showAnnounce / announce / the drain keep
   their statement order; game.js keeps a hoisted announce() wrapper. */
const AnnounceBanner = (function () {
  "use strict";

  const ANN_PRI = { comm: 1, coach: 1, practice: 2, info: 2, warning: 3, "penalty-warn": 4, box: 4, race: 4, "penalty-hit": 5 };   // penalty-warn over warning: a 5 s give-back window must not wait out the SC call
  // THE FLOOR. Every card gets ANN_MIN_S on screen, whatever its caller asked for
  // and whatever arrives next. Callers passed durations from 1.4 s up, and 1.4 s
  // is not a message — it is a flash you notice after it has gone. The floor is
  // enforced at BOTH ends, which is the half easy to miss: showAnnounce lengthens
  // a short card, and announce() below refuses to let even a HIGHER priority evict
  // a card still inside its floor. A penalty therefore waits behind a wear report
  // instead of blinking it away — bounded by the longest duration any caller
  // passes, and a penalty the (deps.player()) could not read is worth less than one that
  // arrives a beat late.
  const ANN_MIN_S = 3;
  // THE QUEUE, which _annQueue now IS rather than holds. One slot meant a THIRD
  // message in a burst was dropped, and so was a second of EQUAL priority — a lap
  // crossing that set a record and earned a medal showed one of them and silently
  // ate the other. Two slots, highest priority first and arrival breaking ties,
  // so a burst plays out in the order it mattered. Two and not more on purpose:
  // under the floor above a third would arrive six seconds after the thing it
  // describes, by which time it is a lie, not a message.
  const ANN_QUEUE_MAX = 2;
  // …and when a burst of warnings or penalties queues ahead of them anyway (the
  // +3 depth below), an INFO-or-lower card that has waited ANN_STALE_MS is dropped
  // at the drain rather than read out as a lie ("UP TO P5" after losing it).
  // Warnings, box calls and penalties always play. The age is RACE time (tick's dt):
  // tick does not run while paused, so a long pause no longer drops the queue (#5068).
  const ANN_STALE_MS = 8000;
  // THE RADIO. A banner is a radio message: the WHO line names the channel it
  // came in on — race control for a penalty or a warning, the coach for a tip,
  // otherwise the driver's own pit-wall channel under their name — the words sit
  // under it in quotes, and the car NUMBER sits on the plate beside both
  // (css/hud.css #announce-num), the way a broadcast captions team radio, not as
  // dim micro type at the end of the WHO line. Every channel here is
  // addressed TO the (deps.player()), so the one number serves all three.

  // car -> the number its card prints when that is not c.num: a real race's driver (RealRace.label, #16425).
  // Not a field on the car: a late one can drop it to dictionary mode (js/race/car-fields.js).
  const nums = new WeakMap();

  function create(deps) {
    let announceT = 0, _annPri = 0, _annFloor = 0;
    const _annQueue = [];
    function radioWho(kind) {
      const p = deps.player();
      if (typeof Captions === "object" && Captions.radioWho) return Captions.radioWho(kind, p);
      let who = { control: "RACE CONTROL", coach: "COACH", announcer: "COMMENTARY" }[RadioVoice.SPEAKERS[kind]];
      if (who) return who;
      try { who = RealRacePace.carSurname(p); } catch { who = ""; } who ||= p?.name?.split(" ").pop() || p?.code;
      return who ? who.toUpperCase() + " · RADIO" : "RADIO";
    }
    const radioNum = (p = deps.player()) => String(nums.get(p) ?? p?.num ?? "");
    function showAnnounce(msg, dur, kind, quiet) {
      kind = kind || "race";
      const els = deps.els();
      _annPri = ANN_PRI[kind] || 2;
      els.announceText.textContent = msg;
      els.announceWho.textContent = radioWho(kind);
      els.announceNum.textContent = radioNum();   // "" collapses the plate to a 3px stripe
      if (kind === "comm") els.announceNum.textContent = "";   // the broadcaster is not talking to the (deps.player())'s car
      els.announce.className = "";
      if (kind && kind !== "race") els.announce.dataset.kind = kind;
      else delete els.announce.dataset.kind;
      els.announce.hidden = false;
      if ((deps.history())) (deps.history()).delivered(msg, { kind, who: els.announceWho.textContent, quiet });
      if (typeof Captions !== "undefined" && Captions.onRadio) {
        Captions.onRadio({ who: els.announceWho.textContent, text: msg, kind, quiet });
      }
      // SCREEN READERS hear the card through #announce-live, an always-present polite
      // region (a region filled while hidden and unhidden in one step is missed by NVDA,
      // JAWS, VoiceOver: tetralogical.com/blog/2024/05/01). LiveRegion (js/ui/live-region.js)
      // is its ONE writer — it owns the clear-then-write beat, so a repeated line is still
      // a change and a flag or HUD line in the same tick cannot overwrite this; a QUIET
      // card (the caller's flag) is never spoken. game.js never times its own write
      // (hud-readouts.test.mjs pins that): without the module, a plain set.
      const said = els.announceWho.textContent + ": " + msg;
      if (!quiet) {
        if (typeof LiveRegion !== "undefined") LiveRegion.say(said, kind);
        else if (els.announceLive) els.announceLive.textContent = said;
      }
      // A card of small type takes a beat longer to read than a billboard did, and
      // ANN_MIN_S is the floor under every caller's number — the shortest asked for
      // was 1.4 s, which nobody reads at racing speed.
      announceT = Math.max(ANN_MIN_S, (dur || 1.6) + 0.5);
      _annFloor = ANN_MIN_S;
      // THE ONLY PLACE THE RADIO SPEAKS. showAnnounce is the one place a line
      // reaches the screen, so hooking it inherits the whole ANN_PRI / _annQueue
      // policy for free: a line the cinematic camera dropped never arrives here and
      // is never spoken, a queued line is spoken when its turn comes, and a preempt
      // interrupts. There is no second priority table anywhere in the voice.
      // announceT — the card's ACTUAL life, not a second copy of the expression
      // above — is the utterance's whole budget.
      const _annCh = RadioVoice.SPEAKERS[kind] || "radio";
      const _annLead = (deps.state()) === "race" || (deps.state()) === "count" ? GameAudio.radioLeadS(_annCh) : 0;
      if (quiet) return;   // a refresh of the card already up: no second voice, squelch or screen-reader line
      (deps.radioVoice()).say(msg, announceT, kind, _annLead);
      // ...and the RADIO around it — click, hiss, squelch (engine.js radioSting).
      // On the CARD, not the utterance: the spoken radio ships off, and here it
      // inherits this function's ANN_PRI queue instead of needing a second one.
      // Gated on the session for the same reason plan() is: showAnnounce also draws
      // menu cards, and a squelch under "SAVE CONFLICT" on the title screen claims
      // a radio that is not running.
      if ((deps.state()) === "race" || (deps.state()) === "count") GameAudio.radioSting(_annCh, announceT);
    }

    function announce(msg, dur, kind, still, quiet) {   // still(): false once a queued line is no longer true; quiet: card only
      kind = kind || "race";
      const pri = ANN_PRI[kind] || 2;
      if ((deps.hudProfile()) !== "broadcast") {
        const camId = (deps.camModes())[(deps.camMode())].id;
        if (camId === "heli" || camId === "side" || camId === "cinematic" || camId === "low" || camId === "overhead"
            || camId === "rival" || camId === "pitwall" || camId === "drone" || camId === "trackside" || camId === "tv") {
          // The cinematic cameras drop the two quiet channels so a film shot is not
          // captioned. That is a LOOK choice, and it must not silence the engineer:
          // the engineer's REPORTS are "info", so before this returned a verdict a
          // (deps.player()) who pressed the camera button stopped hearing them for the rest
          // of the session — the call was consumed unseen and a wear step, once
          // advanced, never re-crosses. The PIT CALL is "box" and is not on this
          // list at all: a camera angle is a look, and a look must not cost a stop.
          if (kind === "info" || kind === "coach") return false;
        }
      }
      // `_annFloor > 0` is the other half of the floor: a card still inside its
      // three seconds is not evicted even by something that outranks it — the
      // arrival queues at the head instead and takes over when that floor runs out
      // (the drain in tickBody). Without this clause the floor would only be a promise to
      // callers, not to the (deps.player()), because the very next penalty would break it.
      if (announceT > 0 && (pri <= _annPri || _annFloor > 0)) {
        // Into the queue, highest priority first, arrival breaking ties. Taking a
        // slot means the line still gets its turn, so that counts as accepted;
        // being pushed off the end means it is gone and the caller must offer it
        // again (RaceEngineer does, on its next tick).
        // A slot once given is NEVER taken back: evicting an accepted line told its
        // caller "said" for words nobody heard (RaceEngineer spends the wear step,
        // race-radio its cooldowns and the told position). A full queue refuses a
        // newcomer that outranks nothing waiting; one that does (a warning behind
        // two reports) queues deeper instead of pushing an accepted line out.
        // Full: refuse (callers re-offer); never pop a card already told "true".
        const low = _annQueue.length ? _annQueue[_annQueue.length - 1].pri : 0;
        const cap = pri > low ? ANN_QUEUE_MAX + 3 : ANN_QUEUE_MAX;
        if (_annQueue.length >= cap) return false;
        let at = _annQueue.length;
        while (at > 0 && _annQueue[at - 1].pri < pri) at--;
        _annQueue.splice(at, 0, { msg, dur, kind, pri, still, quiet, age: 0 });
        return true;
      }
      showAnnounce(msg, dur, kind, quiet);
      return true;
    }

    // A queued card whose moment passed (still() false, or a stale report). A STALE report was told "true"
    // and its caller already spent state on it, so the drop hands that back through `still.onDrop` (an
    // optional property, riding the one hook G.announce forwards): the engineer re-offers its wear step and
    // the radio un-spends its once line (#11846 R1). still() false is the caller's own verdict: no hand-back.
    const dead = (q) => {
      if (q.still && !q.still()) { q.still.onInvalid?.(); return true; }
      if (q.pri > ANN_PRI.info || q.age * 1000 <= ANN_STALE_MS) return false;
      if (q.still && typeof q.still.onDrop === "function") q.still.onDrop("stale");
      return true;
    };
    function tick(dt) {
      for (let i = 0; i < _annQueue.length; i++) _annQueue[i].age += dt;
      if (announceT > 0) {
        announceT -= dt;
        // Prune the dead head BEFORE it may preempt: a stale card must not hide the live one and leave a blank (#10912 G187).
        if (_annFloor > 0 && (_annFloor -= dt) <= 0) {
          while (_annQueue.length && dead(_annQueue[0])) _annQueue.shift();
          if (_annQueue.length && _annQueue[0].pri > _annPri) announceT = 0;
        }
        if (announceT <= 0) {
          const e = deps.els();
          e.announce.hidden = true;
          e.announce.className = "";
          delete e.announce.dataset.kind;
          _annPri = 0; _annFloor = 0;
          while (_annQueue.length) {
            const q = _annQueue.shift();
            if (dead(q)) continue;
            showAnnounce(q.msg, q.dur, q.kind, q.quiet); break;
          }
        }
      }
    }
    function clear() {
      announceT = 0; _annPri = 0; _annFloor = 0; _annQueue.length = 0;
      const e = deps.els();
      if (e && e.announce) e.announce.hidden = true;
    }
    return { announce, tick, clear, get t() { return announceT; } };
  }

  return { create, nums };
})();
Object.freeze(AnnounceBanner);
