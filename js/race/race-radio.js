/* Apex 26 — RACE RADIO: the race engineer's situational awareness and the TV
 * commentator, on the one radio card (js/game.js announce()).
 *
 * WHAT WAS THERE. The engineer (js/race/engineer.js) knew the TYRES and the pit
 * plan and nothing else; the race around the player — who passed whom, whether
 * the car ahead is coming back, how many laps are left, a safety car — reached
 * the banner as a flag chip or not at all. And the announcer spoke once, over
 * the loading screen, then left the race in silence.
 *
 * THE SHAPE, from how Crew Chief (the open-source sim-racing engineer) and
 * Valve's dynamic dialogue do it:
 *
 *   FACTS  js/race/race-facts.js: a timing loop, held passes, edge events.
 *   RULES  below: each one is a situation, a tier and a phrasebook pool. Event
 *          rules fire on an edge ("you gained a place"); state rules are
 *          re-checked twice a second ("the gap ahead is closing").
 *   QUEUE  per channel, newest-per-rule. A pending line EXPIRES (ttl) and is
 *          DROPPED the moment it stops being true (`still`) — a "defend" call
 *          for a car that has already dropped back is a lie, not a message.
 *   GATE   tier 5 (flags, the result, the last lap) always goes; below that,
 *          the card must be free, the chatter level must allow it, the spacing
 *          since the last line must have run out, and the driver must NOT be
 *          braking or loaded up in a corner — the rule real engineers keep and
 *          Crew Chief's "don't talk in corners" option is named after.
 *   WORDS  js/race/radio-lines.js deals the phrasing from a deck, so no line
 *          repeats until its pool has been used up.
 *
 * TWO CHANNELS. The ENGINEER talks to the driver ("info", or "race" at tier 5).
 * The COMMENTATOR talks to the viewer ("comm", the lowest priority): by default
 * only while a TV camera is up, the HUD is in broadcast mode, or the player's
 * own race is over — the moments the player is watching rather than driving.
 * The Commentary setting can turn it on for every camera, or off.
 *
 * READ-ONLY on the sim: it reads the G façade and writes nothing but announce()
 * calls and its own settings, so it can never move a car (docs/PHYSICS.md).
 */
var RaceRadio = (function () {
  "use strict";

  const LV = RaceControl.LEVEL;   // flag levels by name (#7930 m5); eval-time read: race-control.js is FULL and race-radio.js lazy, so FULL loads first
  const CHAT = Object.freeze(["off", "key", "normal", "chatty"]);
  const COMM = Object.freeze(["off", "tv", "on"]);
  // Minimum seconds between two engineer lines, by chatter level. Tier 5 ignores it.
  const GAP_S = Object.freeze([Infinity, 18, 9, 5]);
  // Between two commentary lines. 6 s read as a line every breath on ALWAYS
  // (a 22-car soak, 2026-09-24: ~60 lines in six minutes); a broadcast booth
  // leaves room. Colour (battles, the gap, a charge) waits half as long again.
  const COMM_GAP_S = 10;
  const AFTER_ENG_S = 2.5;      // commentary lets an engineer line breathe
  const EVAL_S = 0.5;           // state rules are re-checked this often
  const SETTLE_S = 10;          // no gap talk in the opening seconds: the field is still sorting itself out
  const POS_HOLD_S = 8;         // a position call waits this long after the last one, then says the net change
  const TITLE_EVERY_S = 2;      // the title sum runs this often, in the last round only
  const TITLE_HOLD_S = 8;       // the place that wins the title holds this long before it is said…
  const TITLE_GAP_S = 60;       // …and a new one waits this long after the last
  const RETRY_S = 0.25;         // a card announce() refused retries this often, not every tick (#11721)
  const REPASS_TV_S = 120;      // a TV "returns the favour" needs the reverse pass this recent (#11721)
  const TV_CAMS = Object.freeze(["heli", "side", "cinematic", "low", "overhead", "trackside", "rival", "pitwall", "drone", "tv"]);
  // THE CORNER RULE. Braking, or leaning on the tyres through a corner, is
  // where the driver has no attention to spare: below tier 5 the line waits for
  // the straight. Fractions of the car's own lateral limit (G.LAT_MAX).
  const LOAD_BRAKE = 0.15, LOAD_LAT = 0.5;

  /** Card duration for a line — matches RadioVoice.cardDurS (courtesy lead + speech budget). */
  function durFor(text, kind) {
    kind = kind || "info";
    const sp = RadioVoice.SPEAKERS[kind] || "radio";
    let lead = kind === "comm" ? 0 : null;
    if (lead == null && typeof GameAudio !== "undefined" && GameAudio.radioLeadS) {
      lead = GameAudio.radioLeadS(sp === "control" ? "control" : "radio");
    }
    if (lead == null) lead = sp === "control" ? RadioVoice.CONTROL_LEAD_S : RadioVoice.RADIO_LEAD_S;
    return RadioVoice.cardDurS({ msg: text, kind, lead });
  }

  function create(G, opts) {
    Log.info("race", "RaceRadio.create");
    const o = opts || {};
    const facts = RaceFacts.create();
    let lines = RadioLines.create(o.seed || 1);
    const store = G.store;
    const readSetting = (k, list, def) => {
      const v = store && store.get ? store.get(k, def) : def;
      return list.indexOf(v) >= 0 ? v : def;
    };
    let chat = readSetting("radioChat", CHAT, "normal");
    let comm = readSetting("commentary", COMM, "tv");

    let battleOn = !!(store && store.get && store.get("battleEarcon", false));
    let /** @type {ReturnType<typeof BattleEarcon.create> | null} */ battle = null;
    function battleService() {
      // AUDIO is lazy: constructing the race need not load or unlock sound.
      if (!battle && typeof BattleEarcon !== "undefined" && typeof GameAudio !== "undefined") battle = BattleEarcon.create(GameAudio);
      return battle;
    }
    function stopBattleEarcon() { if (battle) battle.stop(); }
    function battleEarcon() { return battleOn; }
    function setBattleEarcon(on) {
      battleOn = !!on;
      if (store && store.set) store.set("battleEarcon", battleOn);
      stopBattleEarcon();
      const b = battleOn && battleService();
      if (b && G.soundOn) b.prepare();   // readiness only: decoding never plays
      return battleOn;
    }
    function battleSafe() {
      const p = G.player;
      if (!p || !live || watch || G.state !== "race" || G.paused || !last
          || last.caution !== LV.GREEN || last.finished || last.retired || last.pitting
          || Math.abs((G.raceT || 0) - last.t) > 0.5 || underLoad(p)
          || (spotter && spotter.occupied()) || G.announceBusy
          || (G.radio && G.radio.busy && G.radio.busy())
          || (G.announcer && G.announcer.speaking && G.announcer.speaking())) return false;
      for (const c of queue.eng.values()) if (c.tier >= 5 && !(c.wait && c.wait())) return false;   // a line still waiting for the line is not about to speak
      return !(typeof GameAudio !== "undefined" && GameAudio.radioVoicesLive && GameAudio.radioVoicesLive() > 0);
    }

    let live = false, evalT = 0, titleT = 0, t = 0, lastCars = null, last = null;
    // A REAL RACE WATCH (js/race/real-replay.js setWatching): every car is a
    // puppet, so the replay's own highlights are the news (replayEvent) and the
    // facts only colour it (battles, the lead gap). Hooks: nameOf(car) — the
    // REAL driver's name (a seat car can wear another roster name) — and
    // radioBusy() — a team radio clip is playing.
    let watch = null, timeline = 0, commentaryGeneration = 0, engineerGeneration = 0;
    let m = null;
    const queue = { eng: new Map(), tv: new Map() };
    const log = [], drops = [];
    const refused = new WeakSet();   // queue entries whose announce-refused row is already logged (#9438)
    const retryAt = new WeakMap();   // queue entry -> t of its next announce attempt after a refusal (#11721)
    function drop(c, reason) {
      if (drops.length > 200) drops.shift();
      drops.push({ t: +t.toFixed(1), ch: c.ch, id: c.id, reason });
    }

    function freshMemory() {
      return {
        said: new Map(),          // rule/cooldown key -> t last said
        once: new Set(),          // once-per-race keys
        passedBy: new Map(),      // car -> t it passed the player
        tvPairs: new Map(),       // "a>b" pass told on TV -> t it happened (a re-pass must be recent, #11721)
        charged: new Set(),       // cars already called "on a charge"
        laps: [],                 // the player's recent valid lap times
        defending: null,          // the car the last defend call named
        title: { place: 0, since: 0, told: 0, at: -1 },   // the place that wins the title, and the last one told
        energyCallLap: -1,        // last lap an energy-chess engineer call went out (#13574)
        heard: null,              // the place the driver was last told: see hear()
        wasPit: false,            // the player was in the pit lane last tick
        lastLapAsked: false,      // game.js has asked for the last-lap call this race (#14778)
        lastLapOwed: false,       // …and again, after a red flag: the leader's TV line is still to come
        pitLap: -9,               // the lap the player was last in the pit lane (in-lap / out-lap are not pace)
        cautionLap: -9,           // …and last ran under a caution: a lap that ends green was mostly neutralised
        toGo: null,               // the player's laps to go at the last crossing: a milestone is a crossing, not a value (#16068)
        bestPos: 99,
        eng: -99, tv: -99,        // t of the last line on each channel
      };
    }

    function reset() {
      stopBattleEarcon();
      timeline++;
      facts.reset();
      lines = RadioLines.create((o.seed || 1) + ((G.raceRound | 0) * 7919));
      queue.eng.clear(); queue.tv.clear();
      if (typeof HudRelEnergy !== "undefined") HudRelEnergy.reset();
      m = freshMemory(); evalT = 0; t = 0; last = null; live = false; log.length = 0; drops.length = 0;
    }
    reset();

    // A replay cut changes the facts and clock, not the race. Drop pending
    // copy and cooldowns from the old timeline without repeating once-only news.
    function resetTimeline() {
      stopBattleEarcon();
      if (!watch) return;
      timeline++;
      if (G.radio && G.radio.halt) G.radio.halt();
      facts.reset(); queue.eng.clear(); queue.tv.clear();
      m.said.clear(); m.eng = m.tv = -Infinity; m.toGo = null;
      evalT = 0; t = G.raceT || 0;
      last = facts.observe(G, 0).f;
    }

    // game.js finalLap() asks this once each time the leader starts the last lap: a second ask means a red
    // flag re-ran it, so both last-lap lines may be said again (#14778). RaceFacts' leaderLap is a
    // high-water mark, silent on a re-run: update() raises it for the lap owed here.
    function callsLastLap() {
      if (m.lastLapAsked) { m.once.delete("last"); m.once.delete("tvLast"); m.lastLapOwed = true; }
      m.lastLapAsked = true;
      return live && lvl() >= 1;
    }

    const gapT = RadioLines.gapText, timeT = RadioLines.timeText;
    const S = (c) => (watch && watch.nameOf && c ? watch.nameOf(c) || RadioLines.surname(c) : RadioLines.surname(c));
    const lvl = () => CHAT.indexOf(chat);
    // After a safety car passing stays off until the player's own line (#16707): no "GO GO GO", no "ATTACK" before it.
    const held = () => RaceControl.lineHeld(G.player), open = (f) => f.caution === LV.GREEN && !held();
    const inPits = (c) => SportingRegs.inPit(c);   // the one in-pits predicate (#7930 m9)
    const cool = (key, cd) => !(m.said.has(key) && t - m.said.get(key) < cd);
    /** A `still` for a line that names a position: dropped once the player's
     *  place (or whatever `and` checks) is no longer what it says — the line
     *  waited behind others and would otherwise be read out stale. */
    const samePos = (pos, and) => () => { const g = f2(); return (g.rawPos || g.pos) === pos && (!and || and()); };

    // The place the driver was last TOLD. `outs` counts the places handed over since by cars
    // that retired ahead: they are not passes, but the driver has not heard them either. A line
    // the banner drops unread marks its entry `dropped`, and told() falls back to the one before.
    function hear(pos) { m.heard = { pos, outs: 0, was: m.heard, dropped: false }; }
    function told() {
      let h = m.heard, outs = h.outs;
      while (h.dropped && h.was) { h = h.was; outs += h.outs; }
      return { pos: h.pos, outs };
    }

    /** Offer a line. `c` = { id, ch, tier, chat, key, vars, ttl, cd, cdKey, once, still, onSaid, hold, wait }.
     *  Returns true when the line was queued (false: chat level, once or cooldown refused it). */
    function offer(c) {
      if (c.driving) {
        const still = c.still;
        c.still = () => { const f = f2(); return f.started && !f.finished && !f.retired && !f.pitting
          && open(f) && (!still || still()); };
      }
      if (c.ch === "eng" && (c.chat || 2) > lvl()) return false;
      const cdKey = c.cdKey || c.id;
      if (c.once && m.once.has(c.once)) return false;
      if (c.cd && !cool(cdKey, c.cd)) return false;
      c.cdKey = cdKey;
      c.born = t; c.exp = t + (c.ttl || 6);
      queue[c.ch].set(c.id, c);
      return true;
    }

    function best(ch) {
      let out = null;
      for (const [id, c] of queue[ch]) {
        if (ch === "eng" && (c.chat || 2) > lvl()) { queue[ch].delete(id); continue; }
        if (c.wait && c.wait() && c.still()) { const card = c; card.exp = t + card.ttl; continue; }   // its time to live starts when the wait ends (a card, not a car)
        if (t > c.exp) { drop(c, "expired"); queue[ch].delete(id); continue; }
        if (c.still && !c.still()) { drop(c, "stale"); queue[ch].delete(id); continue; }
        if (c.hold && m.said.has(c.cdKey) && t - m.said.get(c.cdKey) < c.hold) continue;   // waits, is not dropped
        if (!out || c.tier > out.tier || (c.tier === out.tier && c.born > out.born)) out = c;
      }
      // Refused by announce: the card retries at its own pace, not every tick, and
      // nothing lower jumps it while it waits (#11721).
      return out && retryAt.get(out) > t ? null : out;
    }

    function speak(c, kind) {
      if (c.id === "last" && c.ch === "eng") refreshLastLap(c, f2());
      else if (isYellow(c)) refreshYellow(c, f2());
      const text = lines.pick(c.key, c.vars, true);   // peek: only a line that is shown counts as heard
      if (!text) { queue[c.ch].delete(c.id); return false; }
      // Accepted cards may wait across a seek or the start of another race.
      const gen = timeline, field = G.cars, watching = watch, cg = commentaryGeneration, eg = engineerGeneration, still = c.still;
      // A card can spend several seconds behind the display floor. Check the
      // current camera, workload and last-lap battle when its turn actually comes.
      let defer = false;
      const valid = () => {
        defer = false;
        if (gen !== timeline || field !== G.cars || watch !== watching || (still && !still())) return false;
        const f = f2();
        if (c.ch === "tv") return cg === commentaryGeneration && tvLive(f);
        if (eg !== engineerGeneration || (c.chat || 2) > lvl()) return false;
        if (c.id === "last") {
          if (f.finished || f.retired) return false;
          const now = {};
          refreshLastLap(now, f);
          defer = now.key !== c.key || now.vars.pos !== c.vars.pos || now.vars.gap !== c.vars.gap
            || (c.key === "eng.lastAttack" && now.vars.ahead !== c.vars.ahead)
            || (c.key === "eng.lastDefend" && now.vars.behind !== c.vars.behind);
        } else if (isYellow(c) && c.vars.sector !== yellowSector()) defer = true;   // the worst sector moved: say the new one
        else if (c.tier < 5) defer = underLoad(G.player) || (spotter && spotter.occupied()) || filmShot();
        return !defer;
      };
      let heard = null;   // the entry this line's onSaid adds, if it names a place
      valid.onInvalid = () => { if (defer) valid.onDrop("defer"); else if (heard) heard.dropped = true; };
      // Refused (camera drop or a full card queue): tier 5 and every engineer
      // line stay queued and retry until ttl — dropping here was the
      // announce-refused storm on chatty + commentary, and "LAST LAP" is a once
      // line that must not be lost for the race. TV colour is shed.
      if (!G.announce(text, durFor(text, kind), kind, valid)) {
        if (c.ch === "eng" || c.tier >= 5) {
          if (!refused.has(c)) { refused.add(c); drop(c, "announce-refused"); }   // once per queued line; the retry stays
          retryAt.set(c, t + RETRY_S);   // a refusal re-runs pick/durFor/valid; never every tick (#11721)
          return false;
        }
        drop(c, "announce-refused");
        queue[c.ch].delete(c.id);
        return false;
      }
      queue[c.ch].delete(c.id);
      lines.commit();
      // The banner may still prune this card as a stale report after the floor of the ones ahead (#11846 R1):
      // un-spend what is spent here and queue the line once more, so a once line ("10 TO GO") is not lost.
      const mem = m, at = t, prevSaid = m.said.get(c.cdKey), prevCh = m[c.ch];
      valid.onDrop = (reason) => {
        if (mem !== m || gen !== timeline) return;   // a new race or a replay cut: the line is history
        drop(c, "banner-stale");
        if (heard) heard.dropped = true;
        if (c.once) m.once.delete(c.once);
        if (m.said.get(c.cdKey) === at) { if (prevSaid === undefined) m.said.delete(c.cdKey); else m.said.set(c.cdKey, prevSaid); }
        if (m[c.ch] === at) m[c.ch] = prevCh;
        // Only a once line is queued again (a cooled line re-picks on its own): once only, never over a newer card.
        const card = c;   // a radio card, not a car (car-field-writes scans the receiver `c`)
        if (queue[card.ch].has(card.id)) return;
        if (reason === "defer") { queue[card.ch].set(card.id, card); return; }   // retain original expiry
        if (!card.once || card.requeued) return;
        card.requeued = true; card.born = t; card.exp = t + (card.ttl || 6);
        queue[card.ch].set(card.id, card);
      };
      m.said.set(c.cdKey, t);
      if (c.once) m.once.add(c.once);
      m[c.ch] = t;
      const wasHeard = m.heard;
      if (c.onSaid) c.onSaid();
      if (m.heard !== wasHeard) heard = m.heard;
      // The result is the last word: whatever else was queued is now history.
      if (c.id === "result" && c.ch === "eng") queue.eng.clear();
      log.push({ t: +t.toFixed(1), ch: c.ch, id: c.id, tier: c.tier, text });
      if (log.length > 40) log.shift();
      return true;
    }

    function camId() {
      const cams = typeof CamModes !== "undefined" && CamModes.CAM_MODES;
      const cm = cams && cams[G.camMode];
      return cm ? cm.id : "";
    }
    const filmShot = () => TV_CAMS.indexOf(camId()) >= 0 && G.hudPrefs?.hudProfile !== "broadcast";
    function tvLive(f) {
      if (comm === "off") return false;
      if (comm === "on" || watch) return true;   // a WATCH is a broadcast, whatever the director's shot
      return TV_CAMS.indexOf(camId()) >= 0 || G.hudPrefs?.hudProfile === "broadcast" || !!(f && (f.finished || f.retired));
    }

    function underLoad(p) {
      const lat = Math.abs(p.lateralAccel || 0), max = G.LAT_MAX || 30;
      return (p.brakeDemand || 0) > LOAD_BRAKE || lat > max * LOAD_LAT;
    }

    // Urgent last-lap calls may wait behind a full card queue. Keep the
    // reminder, but name the battle that exists when the retry is accepted.
    function refreshLastLap(c, f) {
      const pos = f.rawPos || f.pos;
      c.vars = { pos, ahead: S(f.ahead), behind: S(f.behind) };
      c.key = "eng.lastCalm";
      if (pos === 1) c.key = "eng.lastLead";
      else if (f.ahead && f.gapA != null && f.gapA < 1.5 && !held()) {
        c.key = "eng.lastAttack"; c.vars.gap = gapT(f.gapA);
      } else if (f.behind && f.gapB != null && f.gapB < 1.5) {
        c.key = "eng.lastDefend"; c.vars.gap = gapT(f.gapB);
      }
    }

    // ── ENGINEER: events ────────────────────────────────────────────────────
    function engineerEvent(e, f, p) {
      // A driver who has taken the flag or retired is off the radio: only their
      // own result is still to come. (Solo that is 2.2 s; in VS FRIEND it is
      // the rest of the race, which must not hear safety cars and "UP TO P5".)
      if ((f.finished || f.retired) && e.type !== "finish" && !(e.type === "retire" && e.car === p)) return;
      const pos = f.rawPos || f.pos;
      switch (e.type) {
        case "playerLap": {
          if (p.finished) break;                        // the flag has its own call; nothing after it
          if (e.lap === 2 && f.gridPos) {
            const d = f.gridPos - pos;
            if (!m.heard) hear(f.gridPos);
            offer({ id: "lap1", ch: "eng", tier: 3, chat: 1, once: "lap1",
              key: d > 0 ? "eng.lap1Up" : d < 0 ? "eng.lap1Down" : "eng.lap1Same", vars: { pos, n: d }, ttl: 12, still: samePos(pos),
              onSaid: () => hear(pos) });
          }
          // The lap the player is first lapped on takes two off the count: 11 then 9 still crossed 10. A red flag's re-run lap counts again.
          const was = Math.max(m.toGo || 0, f.toGo + 1), mark = f.toGo == null ? 0 : [2, 3, 5, 10].find((n) => f.toGo <= n && n < was);
          m.toGo = f.toGo;
          if (f.toGo === 1 && f.laps > 1) {
            const lap = e.lap;   // a red flag's rewind takes the lap back: the queued line is no longer true (#14778)
            offer({ id: "last", ch: "eng", tier: 5, chat: 1, once: "last", ttl: 10, still: () => (G.player?.lap || 0) >= lap });
          } else if (mark && f.toGo < f.laps) {
            offer({ id: "toGo", ch: "eng", tier: 3, chat: mark === 10 ? 3 : 2, once: "toGo" + mark,
              key: "eng.toGo", vars: { left: f.toGo, pos }, ttl: 15, still: samePos(pos) });
          } else if (e.lap > 2 && f.gapA != null && f.gapB != null) {
            offer({ id: "status", ch: "eng", tier: 1, chat: 3, cd: 50, key: "eng.status",
              vars: { pos, gapA: gapT(f.gapA), gapB: gapT(f.gapB) }, ttl: 12, still: samePos(pos) });
          }
          break;
        }
        case "lap": {
          if (e.car !== p || p.finished) break;
          m.laps.push(e.time); if (m.laps.length > 4) m.laps.shift();
          if (f.fastest && f.fastest.car === p && f.fastest.time === e.time && f.lap > 2) {
            offer({ id: "fastest", ch: "eng", tier: 3, chat: 1, cd: 45, key: "eng.fastest", vars: { time: timeT(e.time) }, ttl: 12 });
          } else if (e.pb && f.lap > 2) {
            offer({ id: "pb", ch: "eng", tier: 2, chat: 2, cd: 70, key: "eng.pb", vars: { time: timeT(e.time) }, ttl: 12 });
          } else if (f.best > 0 && e.time > f.best + 1.5 && f.caution === LV.GREEN && f.lap > 3 && f.lap - m.pitLap > 1 && f.lap - m.cautionLap > 1) {
            offer({ id: "slow", ch: "eng", tier: 2, chat: 3, cd: 120, key: "eng.slow",
              vars: { time: timeT(e.time), delta: gapT(e.time - f.best) }, ttl: 10 });
          } else if (m.laps.length >= 3) {
            const r = m.laps.slice(-3);
            if (Math.max.apply(null, r) - Math.min.apply(null, r) < 0.35) {
              offer({ id: "steady", ch: "eng", tier: 1, chat: 3, cd: 240, key: "eng.steady", vars: {}, ttl: 10 });
            }
          }
          break;
        }
        case "playerPos": {
          if (f.pitting || p.finished) break;
          m.bestPos = Math.min(m.bestPos, e.prev);
          if (!m.heard) hear(f.gridPos || e.prev);
          // NET CHANGE SINCE THE LAST CALL. A car swallowed by the field on lap
          // one changes place every second; an engineer does not read out each
          // one — they wait a beat and say "P18, lost five". So one "pos" line
          // is pending at a time (newest wins), it waits POS_HOLD_S after the
          // last position call, and it says the difference from what the
          // driver was last TOLD. Whether it is a move at all is judged from `par`, that
          // place less the ones retirements gave: those are never called as a pass.
          const known = told(), par = known.pos - known.outs, n = known.pos - e.pos;
          const onSaid = () => hear(e.pos);
          const base = { id: "pos", ch: "eng", tier: 3, chat: 1, ttl: 10, hold: POS_HOLD_S, cdKey: "pos", onSaid,
            still: () => (f2().rawPos || f2().pos) === e.pos };
          if (e.pos === par) { queue.eng.delete("pos"); break; }   // no place won or lost on track
          if (e.pos === 1) { offer(Object.assign(base, { tier: 4, key: "eng.lead", vars: {} })); break; }
          if (e.pos < par) {
            const passed = f.behind;
            if (n >= 2) { offer(Object.assign(base, { key: "eng.gainMany", vars: { pos: e.pos, n } })); break; }
            if (!passed || inPits(passed)) break;       // a stop ahead is not a move
            const back = m.passedBy.has(passed) && t - m.passedBy.get(passed) < 300;
            // Forget the swap only once the repass line is queued: a refused offer keeps it (#11721).
            if (offer(Object.assign(base, { key: back ? "eng.repass" : "eng.gain", vars: { pos: e.pos, passed: S(passed) } })) && back) m.passedBy.delete(passed);
          } else {
            const by = f.ahead;
            if (by && !inPits(by)) m.passedBy.set(by, t);
            if (n <= -2) offer(Object.assign(base, { key: "eng.lostMany", vars: { pos: e.pos, n: -n } }));
            else if (by && !inPits(by)) {
              offer(Object.assign(base, { key: par === 1 ? "eng.leadLost" : "eng.lost", vars: { pos: e.pos, by: S(by) } }));
            }
            if (e.pos - Math.min(m.bestPos, f.gridPos || 99) >= 3) {
              if (f.toGo == null || f.toGo >= 4) offer({ id: "hurt", ch: "eng", tier: 1, chat: 2, cd: 300, key: "eng.hurt", vars: {}, ttl: 20 });
            }
          }
          break;
        }
        case "retire": {
          if (e.car === p) {
            const knockedOut = e.why === "eliminated";   // LAST OUT: the car is fine, the place is the news
            offer({ id: "result", ch: "eng", tier: 5, chat: 1, once: "result", key: knockedOut ? "eng.eliminated" : "eng.out",
              vars: knockedOut ? { pos: e.pos || pos } : {}, ttl: 10 });
            break;
          }
          // AHEAD only: the retired car's place against the player's, both from the
          // order before this tick's rank() (a same-tick pass cannot flip it). The place
          // counts as given (`outs`), so the playerPos event that lands a second later nets to
          // zero instead of reading as a pass; it counts as TOLD only once the call is said.
          if (!(e.pos > 0) || !(e.ppos > 0) || e.pos >= e.ppos) break;
          if (!m.heard) hear(f.gridPos || e.ppos);
          m.heard.outs++;
          if (e.why === "dns") break;   // never started: the place is given, but there is no retirement to call (#16394)
          offer({ id: "rivalOut", ch: "eng", tier: 3, chat: 2, key: "eng.rivalOut", vars: { name: S(e.car), pos }, ttl: 10, still: samePos(pos),
            onSaid: () => hear(pos) });
          break;
        }
        case "pitIn": {
          if (e.car === f.ahead && f.gapA != null && f.gapA <= 4 && !f.pitting && open(f)
              && offer({ id: "rivalPit", ch: "eng", tier: 3, chat: 2, cd: 60, key: "eng.rivalPit", vars: { name: S(e.car) }, ttl: 8 })) break;
          friendCall("friendPit", e.car, f);   // wherever they are
          break;
        }
        case "friendOff": friendCall("friendOff", e.car, f); break;
        case "mistake": {
          // Nearby rival only — a midfield lock-up the player cannot use is noise.
          if (f.pitting || !open(f)) break;
          const near = e.car === f.ahead || e.car === f.behind;
          const gap = e.car === f.ahead ? f.gapA : e.car === f.behind ? f.gapB : null;
          if (!near || gap == null || gap > 3.5) break;
          offer({ id: "rivalErr", ch: "eng", tier: 2, chat: 2, cd: 45,
            cdKey: "rivalErr:" + S(e.car), key: "eng.rivalErr",
            vars: { name: S(e.car) }, ttl: 6 });
          break;
        }
        case "caution": {
          const L = e.level;
          if (L === LV.RED) offer({ id: "flag", ch: "eng", tier: 5, chat: 1, key: "eng.red", vars: {}, ttl: 8, still: () => f2().caution === LV.RED });
          else if (L === LV.SC) offer({ id: "flag", ch: "eng", tier: 5, chat: 1, key: "eng.sc", vars: {}, ttl: 8, still: () => f2().caution === LV.SC });
          else if (L === LV.VSC) offer({ id: "flag", ch: "eng", tier: 5, chat: 1, key: "eng.vsc", vars: {}, ttl: 8, still: () => f2().caution === LV.VSC });
          else if (L === LV.YELLOW && e.prev === LV.GREEN) {
            const call = { id: "flag", ch: "eng", tier: 4, chat: 2, ttl: 6, still: () => f2().caution === LV.YELLOW };
            refreshYellow(call, f);
            offer(call);
          }
          else if (L === LV.GREEN && e.prev > LV.GREEN && e.prev < LV.RED) {
            const big = e.prev >= LV.VSC || held();
            offer({ id: "flag", ch: "eng", tier: big ? 5 : 3, chat: big ? 1 : 3, key: "eng.green", vars: {}, ttl: 6,
              still: () => f2().caution === LV.GREEN, wait: held });
          }
          break;
        }
        case "hit": {
          if (e.rose && e.sev >= 0.5) offer({ id: "hit", ch: "eng", tier: 3, chat: 2, cd: 40, key: "eng.hit", vars: {}, ttl: 6 });
          break;
        }
        case "finish": {
          if (e.car !== p) break;
          const fp = e.pos || pos, grid = f.gridPos || fp;
          const podium = (G.cars ? G.cars.length : 0) > 3;   // P2 of a two-car duel is not a podium
          const key = fp === 1 ? "eng.win" : fp <= 3 && podium ? "eng.podium" : grid - fp >= 5 ? "eng.recover"
            : fp <= paidPlaces() && podium ? "eng.points" : "eng.finish";   // "good points" means nothing in a duel
          offer({ id: "result", ch: "eng", tier: 5, chat: 1, once: "result", key, vars: { pos: fp, grid }, ttl: 12 });
          break;
        }
      }
    }

    /** VS FRIEND: news of a friend (another player's car), at any distance. */
    function friendCall(id, c, f) {
      if (!c.human || c === G.player || f.pitting) return;
      offer({ id: id + ":" + S(c), ch: "eng", tier: 3, chat: 2, key: "eng." + id, vars: { name: S(c) }, ttl: 8,
        still: () => !!c.human && !c.retired && !f2().finished && !f2().retired });
    }

    /** THE TITLE, in a championship's last Grand Prix: the lowest place that wins it as the others run now. An
     *  answer must hold TITLE_HOLD_S before it is said; 0 (no place wins it) and last place (any does) say nothing. */
    function titleCall(p) {
      const s = G.season;
      if (!G.seasonMode || !s || SeasonCal.stage(s) !== "race"
          || s.round !== SeasonCal.rounds(s) - 1) return;
      const order = facts.order(), T = m.title;
      for (const c of G.cars) if (order.indexOf(c) < 0) order.push(c);
      let fast = null, best = Infinity, home = 0;   // the fastest lap as endRace picks it; the cars already home hold their places
      for (const c of G.cars) { if (c.finished && !c.retired) home++; if (!c.retired && !c.dsq && c.best < best) { best = c.best; fast = c.driverId; } }
      const at = SeasonCal.titlePlace(s, order, p.driverId, fast), place = at > home && at < facts.order().length ? at : 0;
      if (place !== T.place) { T.place = place; T.since = t; }
      // A line the banner dropped unread gives its `said` stamp back (speak), so it was never told.
      const told = m.said.get("titlePlace") === T.at ? T.told : 0;
      if (!place || place === told || t - T.since < TITLE_HOLD_S) return;
      offer({ id: "titlePlace", ch: "eng", tier: 3, chat: 1, cd: TITLE_GAP_S, key: "eng.title", vars: { pos: place }, ttl: 12,
        still: () => T.place === place && !f2().finished && !f2().retired, onSaid: () => { T.told = place; T.at = t; } });
    }

    /** The flagged sector as the HUD names it (1-3), or null when race control gives none. */
    function yellowSector() {
      const s = G.cautionInfo ? G.cautionInfo().sector : -1;
      return s >= 0 ? s + 1 : null;
    }
    const isYellow = (call) => call.key === "eng.yellow" || call.key === "eng.yellowAny";
    /** The yellow call for the sector flagged NOW: race control moves the sector without a new caution event. */
    function refreshYellow(call, f) {
      const sector = yellowSector();
      call.key = sector ? "eng.yellow" : "eng.yellowAny"; call.vars = { sector, pos: f.rawPos || f.pos };
    }

    /** How many places the race being run pays. The finish is spoken before SeasonCal.award(), so
     *  never lastLeg(). Read at call time: a unit VM has neither global. */
    function paidPlaces() {
      if (typeof SeasonCal === "undefined") return 10;
      if (typeof SessionKind !== "undefined" && SessionKind.read(G).sprint) return SeasonCal.SPRINT_POINTS.length;
      return G.seasonMode ? SeasonCal.pointsTable().length : 10;
    }

    // ── ENGINEER: situations, re-checked twice a second ─────────────────────
    function engineerState(f, p) {
      if (f.finished || f.retired || f.pitting || !f.started || t < SETTLE_S) return;
      const green = open(f);
      if (t >= titleT || t < titleT - TITLE_EVERY_S) { titleT = t + TITLE_EVERY_S; titleCall(p); }
      // The last lap has its own call — except in a one-lap race, which is
      // all last lap and would otherwise have no attack or defend call at all.
      const racing = f.toGo == null || f.toGo > 1 || f.laps <= 1;
      // A car that has taken the flag is not someone to attack or defend from.
      const a = f.ahead && !f.ahead.finished ? f.ahead : null, b = f.behind && !f.behind.finished ? f.behind : null;
      if (a && green && racing && f.gapA != null) {
        if (f.gapA < 1.0) {
          const armed = !!p.otArmed;
          offer({ driving: true, id: "attack", ch: "eng", tier: 3, chat: 2, cd: 40, cdKey: "attack:" + S(a),
            key: armed ? "eng.attackOt" : "eng.attack", vars: { gap: gapT(f.gapA), ahead: S(a) }, ttl: 5,
            still: () => { const g = f2(); return g.ahead === a && g.gapA != null && g.gapA < 1.2 && !a.finished && !inPits(a) && (!armed || !!p.otArmed); } });
        } else if (f.gapA < 6 && f.rateA != null && f.rateA < -0.2) {
          const laps = Math.ceil((f.gapA - 0.5) / -f.rateA);
          const catchable = f.toGo != null && laps >= 2 && laps < f.toGo - 1;
          offer({ driving: true, id: "closing", ch: "eng", tier: 2, chat: 2, cd: 75, cdKey: "closing:" + S(a),
            key: catchable ? "eng.catchIn" : "eng.closing",
            vars: { gap: gapT(f.gapA), ahead: S(a), rate: gapT(-f.rateA), laps }, ttl: 8,
            still: () => f2().ahead === a && f2().rateA != null && f2().rateA < -0.2 });
        } else if (f.gapA < 6 && f.rateA != null && f.rateA > 0.3) {
          offer({ driving: true, id: "pulling", ch: "eng", tier: 1, chat: 3, cd: 120, cdKey: "pulling:" + S(a), key: "eng.pulling",
            vars: { gap: gapT(f.gapA), ahead: S(a), rate: gapT(f.rateA) }, ttl: 8, still: () => f2().ahead === a && f2().rateA != null && f2().rateA > 0.3 });
        // "Out of reach" is an END-of-race verdict: the last 3 laps of a long
        // race, the last third of a short one — in a 3-lap sprint "3 to go"
        // is lap one, and "BRING HOME P22" 38 s after the lights is nonsense.
        } else if (f.toGo != null && f.toGo <= Math.min(3, Math.ceil(f.laps / 3)) && f.gapA > 4 && (f.rateA == null || -f.rateA * f.toGo < f.gapA)) {
          offer({ driving: true, id: "reach", ch: "eng", tier: 1, chat: 3, once: "reach", key: "eng.outOfReach",
            vars: { gap: gapT(f.gapA), ahead: S(a), pos: f.pos }, ttl: 8, still: samePos(f.pos, () => f2().ahead === a) });
        }
      }
      if (b && green && racing && f.gapB != null) {
        if (f.gapB < 1.0) {
          // "Good defending" follows a defend call the driver actually HEARD.
          offer({ driving: true, id: "defend", ch: "eng", tier: 3, chat: 1, cd: 35, cdKey: "defend:" + S(b), key: "eng.defend",
            vars: { gap: gapT(f.gapB), behind: S(b) }, ttl: 5, onSaid: () => { m.defending = b; },
            still: () => { const g = f2(); return g.behind === b && g.gapB != null && g.gapB < 1.2 && !b.finished && !inPits(b); } });
        } else if (f.gapB < 3 && f.rateB != null && f.rateB < -0.25) {
          offer({ driving: true, id: "threat", ch: "eng", tier: 2, chat: 2, cd: 90, cdKey: "threat:" + S(b), key: "eng.threat",
            vars: { gap: gapT(f.gapB), behind: S(b), rate: gapT(-f.rateB) }, ttl: 8, still: () => f2().behind === b && f2().rateB != null && f2().rateB < -0.25 });
        } else if (m.defending === b && f.gapB > 2.0) {
          m.defending = null;
          offer({ driving: true, id: "clear", ch: "eng", tier: 2, chat: 2, key: "eng.clear", vars: { gap: gapT(f.gapB), behind: S(b) }, ttl: 8,
            still: () => f2().behind === b && f2().gapB > 2 });
        } else if (f.pos === 1 && f.gapB > 3 && f.toGo != null && f.toGo <= Math.ceil(f.laps / 2)) {
          offer({ driving: true, id: "manage", ch: "eng", tier: 1, chat: 2, cd: 150, key: "eng.manage", vars: { gap: gapT(f.gapB), behind: S(b) }, ttl: 10,
            still: samePos(1, () => f2().behind === b) });
        }
      }
      if (f.energy != null && green) {
        if (f.energy < 0.1 && (p.speed || 0) > G.vTop() * 0.25) {
          offer({ driving: true, id: "batt", ch: "eng", tier: 2, chat: 2, cd: 100, key: "eng.battLow", vars: {}, ttl: 8, still: () => f2().energy != null && f2().energy < 0.1 });
        } else if (f.energy > 0.97 && a && f.gapA != null && f.gapA < 1.5 && racing) {
          offer({ driving: true, id: "batt", ch: "eng", tier: 1, chat: 3, cd: 120, key: "eng.battFull", vars: { ahead: S(a) }, ttl: 6, still: () => f2().ahead === a && f2().energy > 0.97 && f2().gapA != null && f2().gapA < 1.5 });
        }
      }
      const intel = G.rivalEnergyIntel;
      if (intel !== "off" && typeof HudRelEnergy !== "undefined" && green && racing
          && G.cars && G.track && typeof HudRelative !== "undefined") {
        const nb = HudRelEnergy.roadNeighbours(G.cars, p, G.track.total, HudRelative.relDist);
        const roadAhead = nb.ahead;
        if (roadAhead && (p.lap | 0) !== m.energyCallLap) {
          HudRelEnergy.track(roadAhead);
          if (HudRelEnergy.classify(roadAhead) === "low") {
            const lap0 = p.lap | 0;
            if (offer({ driving: true, id: "rivalE", ch: "eng", tier: 2, chat: 2, cd: 45, key: "eng.rivalEnergyLow",
              vars: { name: S(roadAhead) }, ttl: 8,
              still: () => {
                const g = f2();
                if ((g.lap | 0) !== lap0) return false;
                const n2 = HudRelEnergy.roadNeighbours(G.cars, p, G.track.total, HudRelative.relDist);
                return n2.ahead === roadAhead && HudRelEnergy.classify(roadAhead) === "low";
              } })) m.energyCallLap = lap0;
          }
        }
      }
    }

    // ── COMMENTARY: events ──────────────────────────────────────────────────
    // In a WATCH the replay reports what happened (replayEvent); the facts' own
    // start / passes / stops / laps / flag are the puppets', not the race's.
    const WATCH_SKIP = { start: 1, pass: 1, fastest: 1, retire: 1, pitIn: 1, finish: 1, mistake: 1 };
    function tvEvent(e, f) {
      if (watch && WATCH_SKIP[e.type]) return;
      switch (e.type) {
        case "start":
          offer({ id: "start", ch: "tv", tier: 4, once: "tvStart", key: "tv.start", vars: { leader: S(e.leader) }, ttl: 6 });
          break;
        case "pass": {
          // "Returns the favour" only for a recent reverse pass, not one 20 minutes ago (#11721).
          const prev = m.tvPairs.get(S(e.b) + ">" + S(e.a)), back = prev != null && t >= prev && t - prev < REPASS_TV_S;
          m.tvPairs.set(S(e.a) + ">" + S(e.b), t);
          // Under a safety car or VSC a place changing is a pit stop, a
          // retirement or a car waved through, never a "great move".
          if (f.caution >= LV.VSC) break;
          const vars = { a: S(e.a), b: S(e.b), pos: e.pos };
          // One lead change per 30 s, and only if it is still true when said: two
          // cars swapping P1 corner after corner read as eight "CHANGE AT THE
          // FRONT" calls in three minutes (a full-race soak, 2026-09-24).
          if (e.pos === 1) offer({ id: "lead", ch: "tv", tier: 4, cd: 30, key: "tv.leadChange", vars, ttl: 7,
            still: () => { const o = facts.order(); return o[0] === e.a; } });
          else if (e.pos <= 6 || e.a.isPlayer || e.b.isPlayer) {
            // One call per PAIR per 40 s: two cars trading a place corner after
            // corner are one story, not seven "returns the favour" lines.
            offer({ id: "pass", ch: "tv", tier: 3, cd: 40, cdKey: "pass:" + [S(e.a), S(e.b)].sort().join("|"),
              key: back ? "tv.repass" : "tv.pass", vars, ttl: 5 });
          }
          const grid = facts.gridOf(e.a);
          if (grid && grid - e.pos >= 5 && e.pos <= 10 && !m.charged.has(e.a)) {
            m.charged.add(e.a);
            offer({ id: "charge", ch: "tv", tier: 2, key: e.a.newEngine ? "tv.engineCharge" : "tv.charge", vars: { a: S(e.a), pos: e.pos, grid }, ttl: 12 });
          }
          break;
        }
        case "fastest":
          if (f.lap > 2 && e.prev) offer({ id: "fastest", ch: "tv", tier: 2, cd: 40, key: "tv.fastest", vars: { a: S(e.car), time: timeT(e.time) }, ttl: 10 });
          break;
        case "retire":
          if (e.why === "dns") break;   // as the engineer (#16394)
          offer({ id: "retire", ch: "tv", tier: 3, key: e.why === "eliminated" && e.pos > 0 ? "tv.eliminated" : "tv.retire",
            vars: { a: S(e.car), pos: e.pos, why: RadioLines.why(e.why) }, ttl: 12 });
          break;
        case "mistake": {
          if (f.caution >= LV.VSC) break;
          // Booth colour for top cars, or anyone in the player's battle.
          if (e.pos > 6 && e.car !== f.ahead && e.car !== f.behind) break;
          offer({ id: "mistake", ch: "tv", tier: 2, cd: 40,
            cdKey: "mistake:" + S(e.car), key: "tv.mistake",
            vars: { a: S(e.car) }, ttl: 5 });
          break;
        }
        case "pitIn":
          if (e.pos > 0 && e.pos <= 5) offer({ id: "pit", ch: "tv", tier: 2, key: "tv.pit", vars: { a: S(e.car), pos: e.pos }, ttl: 8 });
          break;
        case "caution":
          if (e.level === LV.RED) offer({ id: "flag", ch: "tv", tier: 4, key: "tv.red", vars: {}, ttl: 8, still: () => f2().caution === LV.RED });
          else if (e.level === LV.SC) offer({ id: "flag", ch: "tv", tier: 4, key: "tv.sc", vars: {}, ttl: 8, still: () => f2().caution === LV.SC });
          else if (e.level === LV.VSC) offer({ id: "flag", ch: "tv", tier: 4, key: "tv.vsc", vars: {}, ttl: 8, still: () => f2().caution === LV.VSC });
          else if (e.level === LV.GREEN && e.prev >= LV.VSC && e.prev < LV.RED) offer({ id: "flag", ch: "tv", tier: 4, key: "tv.green", vars: {}, ttl: 6, still: () => f2().caution === LV.GREEN });
          break;
        case "finish":
          if (e.pos === 1) {
            const second = facts.order().filter((c) => c !== e.car)[0];
            const g = second ? facts.gap(e.car, second) : null;
            const close = g != null && g < 1.0;
            offer({ id: "win", ch: "tv", tier: 5, once: "tvWin", key: close ? "tv.closeWin" : "tv.win",
              vars: { a: S(e.car), gap: gapT(g) }, ttl: 10 });
          }
          break;
        case "leaderLap": {
          // A driver still racing on the leader's lap hears their own last lap
          // from the engineer (and the FINAL LAP card) at their own crossing a
          // moment later — the commentator saying it too was the same news twice.
          const p = G.player, len = (G.track && G.track.total) || 0;
          const onLeadLap = p && !RaceControl.isOut(p) && len > 0 && (f.leader.prog || 0) - (p.prog || 0) < len;
          if (f.leaderToGo === 1 && f.laps > 1) {
            if (!onLeadLap) offer({ id: "arc", ch: "tv", tier: 3, once: "tvLast", key: "tv.lastLap", vars: { a: S(f.leader), gap: gapT(f.leadGap) }, ttl: 10 });
          } else if ([10, 5, 3].indexOf(f.leaderToGo) >= 0 && f.leaderToGo < f.laps) {
            offer({ id: "arc", ch: "tv", tier: 2, once: "tvToGo" + f.leaderToGo, key: "tv.toGo",
              vars: { left: f.leaderToGo, a: S(f.leader), gap: gapT(f.leadGap) }, ttl: 12 });
          }
          break;
        }
      }
    }

    // ── COMMENTARY: situations ──────────────────────────────────────────────
    function tvState(f) {
      if (f.caution >= LV.VSC) return;
      for (const bt of facts.battles()) {
        if (t - bt.since < 8 || !(bt.pos <= 10 || bt.a.isPlayer || bt.b.isPlayer)) continue;
        const key = S(bt.a) + "|" + S(bt.b);
        offer({ id: "battle", ch: "tv", tier: 2, cd: 45, cdKey: "battle:" + key,
          key: "tv.battle", vars: { a: S(bt.a), b: S(bt.b), gap: gapT(bt.gap), pos: bt.pos }, ttl: 6 });
        break;
      }
      if (f.leader && f.second && !f.leader.finished && f.leadGap != null && f.leadGap > 1.5) {
        offer({ id: "leadGap", ch: "tv", tier: 1, cd: 75, key: "tv.lead",
          vars: { a: S(f.leader), b: S(f.second), gap: gapT(f.leadGap) }, ttl: 10 });
      }
    }

    const f2 = () => last || {};

    // The spotter (js/race/spotter.js) rides this tick: car left / right / clear,
    // from the recorded voice only. Never in a WATCH: a replay has no engineer,
    // and the spotter is the engineer's voice calling cars round a puppet.
    const spotter = typeof Spotter !== "undefined" ? Spotter.create(G) : null;
    // PERF-HUNT-2 S8: game.js flushes once per display frame (G._s8Stamp). A
    // second update with the same stamp is a no-op; tests that omit the stamp
    // keep the per-call behaviour. Spotter rides this same once-per-frame tick.
    let _s8Done = null;
    function update(dt) {
      const stamp = G._s8Stamp;
      if (stamp != null && stamp === _s8Done) return;
      if (!Number.isFinite(dt) || dt <= 0) return;
      if (stamp != null) _s8Done = stamp;
      if (spotter) spotter.update(dt, !!watch);
      // RADIO CHECK (js/input/input.js): consumed on every tick, raced or not, so
      // a press in a menu cannot fire at the next green light.
      const asked = typeof Input !== "undefined" && Input.consumeRadio ? Input.consumeRadio() : false;
      const racing = G.state === "race" && !G.timeTrial && !G.practice && G.cars && G.cars.length > 1;
      if (!racing) {
        // A solo session never reaches the new-race check below. Release the
        // old grid and its pending calls once, preserving a same-grid restart.
        if (lastCars && G.cars !== lastCars) { reset(); lastCars = null; }
        live = false;
        return;
      }
      // A NEW RACE. game.js only ticks this inside a race, so the gap between
      // two races is never seen as "not racing": a new race is recognised by
      // its new field (makeCars builds a new array) or by the clock going back.
      // A red flag keeps both, and keeps the memory with them.
      const now = G.raceT || 0;
      // NOT on `!live`: a red flag's restart countdown is "not racing" too, and
      // resetting there forgot the grid, every once-only line and the told
      // place — and read the re-grid as a lap of passes.
      if (G.cars !== lastCars) { reset(); lastCars = G.cars; }
      else if (now + 1 < t) {
        // Explicit seeks reset both directions; retain this fallback for a
        // replay clock replaced without the transport's discontinuity hook.
        if (watch) resetTimeline();
        else reset();
      }
      live = true;
      t = now;
      const { f, ev } = facts.observe(G, dt);
      if (!f) return;
      last = f;
      // Not an early return: this tick's events are one-shot, and a safety car
      // deployed on the tick the driver asked must still be offered.
      if (asked) request();
      const p = G.player;
      // OUT OF THE PITS, the driver is told their place again from scratch:
      // positions are not called during a stop, so the next pass was measured
      // from the pre-stop place — gaining one from P7 read as "DOWN 4 TO P6".
      if (m.wasPit && !f.pitting) { hear(f.rawPos || f.pos); queue.eng.delete("pos"); }
      m.wasPit = !!f.pitting;
      if (f.pitting) m.pitLap = f.lap;
      if (f.caution > LV.GREEN) m.cautionLap = f.lap;
      if (m.lastLapOwed && f.leaderToGo === 1) {
        m.lastLapOwed = false;
        if (!ev.some((e) => e.type === "leaderLap")) ev.push({ type: "leaderLap", car: f.leader, lap: f.leader.lap });
      }
      evalT -= dt;
      // Facts and driver requests stay current every tick. Between rule evaluations,
      // an empty queue and no event leave nothing for either channel to schedule.
      if (!ev.length && evalT > 0 && !queue.eng.size && !queue.tv.size) return;
      const tv = tvLive(f);
      for (const e of ev) {
        if (!watch) engineerEvent(e, f, p);   // a replay has no engineer
        if (tv) tvEvent(e, f);
      }
      if (evalT <= 0) {
        evalT = EVAL_S;
        if (!watch) engineerState(f, p);
        if (tv) tvState(f);
      }
      if (!tv) queue.tv.clear();
      if (lvl() === 0 || watch) queue.eng.clear();
      pump(f, p, tv);
    }

    // Pick at most one line per tick: the engineer's best if it may speak now,
    // else the commentator's.
    function pump(f, p, tv) {
      // A VS FRIEND race keeps running under the pause menu; the radio waits.
      if (G.paused) return;
      if (watch && watch.radioBusy && watch.radioBusy()) return;   // never over a real team radio clip
      if (watch && watch.paused && watch.paused()) return;   // the replay's own pause is not G.paused (#5557)
      const traffic = spotter && spotter.occupied();
      const e = best("eng");
      if (e) {
        const urgent = e.tier >= 5;
        const kind = e.id === "flag" ? "warning" : urgent || e.tier >= 4 ? "race" : "info";
        // announceBusy only means a card is on screen — announce() still queues.
        // Gating here was the announce-refused storm: lines never reached the queue.
        const ok = urgent
          || (!traffic && t - m.eng >= GAP_S[lvl()] * (e.tier >= 3 ? 0.5 : 1) && !underLoad(p) && !(f.pitting && e.tier < 4));
        // In a TV camera an "info" card is dropped by announce() (a film shot is
        // not captioned); the commentator speaks there instead, so hold it.
        if (ok && (urgent || !filmShot()) && speak(e, kind)) return;
      }
      if (!tv || traffic) return;
      const c = best("tv");
      if (!c) return;
      const urgent = c.tier >= 4;
      if (G.announceBusy && !urgent) return;
      if (!urgent && (t - m.tv < (c.tier <= 2 ? COMM_GAP_S * 1.5 : COMM_GAP_S) || t - m.eng < AFTER_ENG_S)) return;
      speak(c, "comm");
    }

    /** The driver asks for a status check — the one line that answers on demand. */
    function request() {
      const f = last;
      if (!live || !f || watch) return "";
      if (battleOn) {
        const b = battleService();
        if (!G.soundOn) stopBattleEarcon();
        else {
          if (!battleSafe()) { stopBattleEarcon(); return ""; }
          const key = typeof BattleEarcon !== "undefined" ? BattleEarcon.select(f) : "";
          if (b && !b.ready()) b.prepare();   // this request still uses spoken status
          const volume = 0.3 * Math.max(0, Math.min(1, +(store && store.get ? store.get("volRadio", 0.8) : 0.8) || 0));
          if (key && b && b.play(key, volume)) return "";   // a finite motif, no extra sentence
        }
      }
      // Peek, then commit only if the card is shown: a refused reply must not burn a phrase variant.
      const pooled = f.ahead && f.gapA != null && f.behind && f.gapB != null;
      const text = pooled
        ? lines.pick("eng.status", { pos: f.pos, gapA: gapT(f.gapA), gapB: gapT(f.gapB) }, true)
        : f.ahead && f.gapA != null ? "P" + f.pos + ". " + gapT(f.gapA) + " TO " + S(f.ahead)
        : f.behind && f.gapB != null ? "P" + f.pos + ". " + gapT(f.gapB) + " TO " + S(f.behind) + " BEHIND"
        : "P" + f.pos;
      if (!G.announce(text, durFor(text, "race"), "race")) return "";
      if (pooled) lines.commit();
      return text;
    }

    /** A replay highlight as commentary (js/race/real-replay.js fire): h = {kind,
     *  pos, dur, level}, a / b the cars in it (b: the car passed). The same lines,
     *  tiers and cooldowns as a live race's. True when a line was offered. */
    function replayEvent(h, a, b) {
      if (!watch || !live || comm === "off" || !h) return false;
      // There is no spoken ending pool: retain the replay's recorded caption
      // while the caution is still active. Actual clearance is a later event.
      if (h.kind === "ending") return false;
      // The flags: the same "flag" slot the caution edge uses, so a WATCH whose
      // own caution follows the script says it once.
      if (h.kind === "sc") {
        const level = h.level >= LV.RED ? LV.RED : h.level === LV.VSC ? LV.VSC : LV.SC;
        const key = level === LV.RED ? "tv.red" : level === LV.VSC ? "tv.vsc" : "tv.sc";
        offer({ id: "flag", ch: "tv", tier: 4, key, vars: {}, ttl: 8, still: () => f2().caution === level });
        return true;
      }
      if (h.kind === "green") { offer({ id: "flag", ch: "tv", tier: 4, key: "tv.green", vars: {}, ttl: 6, still: () => f2().caution === LV.GREEN }); return true; }
      if (!a) return false;
      switch (h.kind) {
        case "pass": {
          if (!b) return false;
          const vars = { a: S(a), b: S(b), pos: h.pos || 0 };
          if (h.pos === 1) offer({ id: "lead", ch: "tv", tier: 4, cd: 30, key: "tv.leadChange", vars, ttl: 7 });
          else offer({ id: "pass", ch: "tv", tier: 3, cd: 40, cdKey: "pass:" + [vars.a, vars.b].sort().join("|"), key: "tv.pass", vars, ttl: 5 });
          return true;
        }
        case "pit": {
          const pos = facts.order().indexOf(a) + 1 || h.pos || 0;
          offer({ id: "pit", ch: "tv", tier: 2, key: "tv.pit", vars: { a: S(a), pos }, ttl: 8 });
          return true;
        }
        case "out":
          offer({ id: "retire", ch: "tv", tier: 3, key: "tv.retire", vars: { a: S(a), why: RadioLines.why(outWhy(a)) }, ttl: 12 });
          return true;
        case "fastest":
          if (!(h.dur > 0)) return false;
          offer({ id: "fastest", ch: "tv", tier: 2, cd: 40, key: "tv.fastest", vars: { a: S(a), time: timeT(h.dur) }, ttl: 10 });
          return true;
      }
      return false;
    }
    /** A WATCH starts (hooks {nameOf, radioBusy}) or ends (null). */
    function setWatching(hooks) {
      stopBattleEarcon();
      timeline++;
      watch = hooks || null;
      queue.tv.clear(); queue.eng.clear();
    }

    function setChat(v) {
      if (CHAT.indexOf(v) < 0) return chat;
      // OFF discards both internal offers and accepted cards waiting to display.
      if (v === "off" && chat !== "off") { engineerGeneration++; queue.eng.clear(); }
      chat = v; if (store && store.set) store.set("radioChat", v);
      return chat;
    }
    function setComm(v) {
      if (COMM.indexOf(v) < 0) return comm;
      if (v === "off" && comm !== "off") { commentaryGeneration++; queue.tv.clear(); }
      comm = v; if (store && store.set) store.set("commentary", v);
      return comm;
    }

    return {
      update, request, reset, resetTimeline, setChat, setComm, replayEvent, setWatching,
      battleEarcon, setBattleEarcon, stopBattleEarcon,
      /** Commentary will speak in a WATCH (not OFF): the replay's captions stand down for it. */
      commentates: () => comm !== "off",
      chat: () => chat, comm: () => comm,
      /** The engineer will call the player's last lap (any chat level but OFF,
       *  in a race): game.js's plain FINAL LAP card stands down for it. */
      callsLastLap,
      /** …and the player's result at the flag (the same gate): the plain FINISH!
       *  card stands down too. Queued behind it, the call reached the front just
       *  as the results screen took over (2.2 s after the flag) and radio-voice,
       *  which speaks only in a race, dropped it unheard. */
      callsResult: () => live && lvl() >= 1,
      spotter: () => !!(store && store.get && store.get("spotter", false) !== false),
      setSpotter(b) { if (store && store.set) store.set("spotter", !!b); return !!b; },
      trafficBusy: () => !!(spotter && spotter.occupied()),
      /** Which sides a car is alongside (1 left, 2 right, 3 both): the HUD's visual spotter. */
      trafficSide: () => (spotter ? spotter.side() : 0),
      debug: () => ({ live, chat, comm, tv: live && tvLive(last), watch: !!watch, t: +t.toFixed(1),
        pending: { eng: Array.from(queue.eng.keys()), tv: Array.from(queue.tv.keys()) },
        facts: last && { pos: last.pos, n: last.n, lap: last.lap, toGo: last.toGo,
          ahead: S(last.ahead), gapA: last.gapA, rateA: last.rateA, behind: S(last.behind), gapB: last.gapB, rateB: last.rateB,
          leader: S(last.leader), leadGap: last.leadGap, caution: last.caution },
        log: log.slice(), drops: drops.slice(),
        dropCounts: drops.reduce((m, d) => { m[d.reason] = (m[d.reason] || 0) + 1; return m; }, {}) }),
    };
  }

  /** A replayed retirement's cause code: the car's planned dnfWhy when the race set one (real-race.js
   *  parks a scripted DNF as "mechanical" when driven), else "mechanical" — one cause in both modes (#10507). */
  function outWhy(c) { return (c && c.dnfWhy) || "mechanical"; }

  return Object.freeze({ create, durFor, outWhy });
})();
Object.freeze(RaceRadio);
