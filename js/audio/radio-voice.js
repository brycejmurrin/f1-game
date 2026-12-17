/* The radio banner, spoken aloud by the browser's own speech synthesiser. */
"use strict";
// WHY THIS IS NOT PART OF GameAudio. Every line of js/audio/engine.js is a node
// in an AudioContext graph — master → limiter → destination, sfxBus → master,
// the per-frame music duck. speechSynthesis has NO node. It cannot be connected,
// cannot be ducked by the limiter, is not silenced by master.gain = 0, and has a
// completely different unlock and failure surface. Housing it in GameAudio would
// assert a routing that does not exist, and that misconception is the single
// most load-bearing fact about this feature.
var RadioVoice = (function () {
  // The three channels js/game.js radioWho already partitions `kind` into. The
  // VOICE carries the channel, which is why speakable() below drops the WHO
  // line: reading "RACE CONTROL. Plus five second penalty" spends a second of a
  // three-second card on something the card already shows in colour.
  const SPEAKERS = Object.freeze({
    warning: "control", warn: "control", "penalty-warn": "control", "penalty-hit": "control",
    coach: "coach", practice: "coach",
    info: "radio", box: "radio", race: "radio",
    // IN-RACE COMMENTARY (js/race/race-radio.js) speaks in the ANNOUNCER's
    // voice and obeys the ANNOUNCER's switch, not TEAM RADIO's (see say()): it
    // is the same broadcaster who opened the show over the flyby.
    comm: "announcer",
  });
  // Prosody per channel: flat and official, calm and explanatory, quick and
  // clipped. It is the differentiator of last resort: where getVoices() comes
  // back empty (Chrome's first read, a synth with nothing installed) the
  // platform picks one voice for everything and prosody carries the channel
  // alone. iOS is NOT that case — it returns a PARTIAL list (the preinstalled
  // voices; downloaded ones are missing, bugs.webkit.org/show_bug.cgi?id=290497)
  // — so there each channel gets its own voice from VOICE_LADDER below.
  // THE DEFAULT VOICE PER CHANNEL, when the player has not picked one: ONE
  // ladder table for all four channels (#7934 m3), each rung a predicate over a
  // {name, lang} voice, first match wins. The old default was the first three
  // voices of the alphabetised English list, which on an iPhone is Aaron /
  // Albert / Arthur — Albert being one of Apple's novelty voices — so race
  // control could come out of a joke voice.
  //
  // THE THREE RACE CHANNELS CASCADE: a voice one took is skipped by the next
  // (control, then coach, then radio), so the three stay three voices wherever
  // the list allows, and a novelty voice is never a default while any other is
  // listed.
  //   control: flat, official, British — Race Control reads like the FIA.
  //   coach:   calm and explanatory — a clear US/AU voice.
  //   radio:   the race engineer, quick — a second British/Irish/AU male.
  // THE ANNOUNCER walks its own ladder alone (it never speaks over a race line,
  // so it shares voices freely) and returns null when nothing English is
  // listed: js/audio/announcer.js then lets the platform choose.
  // Names cover Apple (iOS/macOS preinstalled), Google (Chrome) and Microsoft
  // (Edge/Windows) English voices. tests/data/voice-ladder-golden.json pins the
  // pick of every channel on each platform's list.
  const NOVELTY = /^(albert|bad news|bahh|bells|boing|bubbles|cellos|deranged|good news|hysterical|jester|junior|kathy|organ|pipe organ|ralph|superstar|trinoids|whisper|wobble|zarvox|fred|grandma|grandpa)\b/i;
  const byName = (re) => (v) => re.test(v.name || "");
  const byNameOrLang = (re) => (v) => re.test(v.name || "") || re.test(v.lang || "");
  const GB = (v) => /^en[-_]?GB/i.test(v.lang || "");
  const VOICE_LADDER = Object.freeze({
    control: Object.freeze([byName(/^daniel\b/i), byName(/^google uk english male/i), byName(/\b(ryan|george)\b/i), byName(/^(arthur|oliver|malcolm)\b/i), byNameOrLang(/^en[-_]gb/i)]),
    coach: Object.freeze([byName(/^samantha\b/i), byName(/^google us english/i), byName(/\b(aria|jenny|zira)\b/i), byName(/^(karen|moira|tessa|nicky|ava|allison|susan)\b/i), byNameOrLang(/^en[-_](us|au)/i)]),
    radio: Object.freeze([byName(/^(arthur|oliver|gordon|aaron|rishi|tom|evan|nathan)\b/i), byName(/^google uk english/i), byName(/\b(thomas|guy|david|mark)\b/i), byName(/^daniel\b/i), byNameOrLang(/^en[-_](gb|ie|au|in)/i)]),
    // DANIEL, by name, and the chain behind him. The request was "the Daniel
    // voice or the British guy": Daniel is Apple's en-GB male and exists only on
    // macOS/iOS, so on every other platform the name is worthless and the
    // LANGUAGE is what carries the character. A player's explicit pick in
    // settings always outranks the whole list.
    announcer: Object.freeze([
      // APPLE'S DOWNLOADABLE VARIANTS OF THE SAME VOICE. The compact "Daniel" is
      // what ships; Enhanced and Premium are the same character at a quality the
      // compact one cannot reach, and a player who has downloaded one should
      // hear it rather than the version that happens to sort first.
      (v) => /^daniel\b/i.test(v.name) && /\((enhanced|premium)\)/i.test(v.name),
      // MICROSOFT'S NEURAL VOICES — the top quality tier of the curated
      // cross-platform list (readium/speech), and en-GB male is Ryan or Thomas.
      // "Online" is in the NAME, which is exactly why these were unreachable
      // while this channel inherited the radio's localService filter.
      (v) => /\b(ryan|thomas)\b/i.test(v.name) && /\(natural\)/i.test(v.name) && GB(v),
      (v) => /\(natural\)/i.test(v.name) && GB(v) && !/\b(sonia|libby|maisie)\b/i.test(v.name),
      byName(/^google uk english male/i),   // Chrome's own, also remote
      (v) => /^daniel\b/i.test(v.name) && GB(v),
      byName(/^daniel\b/i),
      byName(/^(arthur|oliver|george|malcolm)\b/i),   // other en-GB males across platforms
      (v) => GB(v) && !/female/i.test(v.name),
      GB,
      (v) => /^en/i.test(v.lang || ""),
    ]),
  });
  const LADDER_ORDER = ["control", "coach", "radio"];
  /** First voice in `pool` (not in `taken`) that a rung of `channel`'s ladder
   *  matches, rung order first; null when no rung matches. */
  function ladderVoice(channel, pool, taken) {
    const all = (Array.isArray(pool) ? pool : []).filter(Boolean);
    for (const rung of VOICE_LADDER[channel] || []) {
      const hit = all.find((v) => !(taken && taken.has(v)) && rung(v));
      if (hit) return hit;
    }
    return null;
  }
  /** Pure over the list (the test hands it any platform's voices): the voice a
   *  channel gets with no stored pick. A race channel never gets a novelty
   *  voice while any other is listed; the announcer's own ladder sees the whole
   *  list. Null only for an empty list. */
  function pickChannelVoice(speaker, list) {
    const all = (Array.isArray(list) ? list : []).filter(Boolean);
    if (!all.length) return null;
    const plain = all.filter((v) => !NOVELTY.test(v.name || ""));
    const pool = plain.length ? plain : all;
    if (LADDER_ORDER.indexOf(speaker) < 0) return ladderVoice(speaker, all) || pool[0];
    const taken = new Set();
    for (const sp of LADDER_ORDER) {
      const hit = ladderVoice(sp, pool, taken) || pool.find((v) => !taken.has(v)) || pool[0];
      if (sp === speaker) return hit;
      taken.add(hit);
    }
    return pool[0];
  }
  const TONE = Object.freeze({
    control: { pitch: 0.9, rate: 1.05 },
    coach: { pitch: 1.0, rate: 0.95 },
    radio: { pitch: 1.05, rate: 1.15 },
    // The PRE-RACE ANNOUNCER (js/audio/announcer.js). A fourth channel here and
    // nowhere in SPEAKERS on purpose: SPEAKERS maps a race-time `kind` onto a
    // voice, and the announcer has no kind — it never goes through say(). What
    // it does share is the tune: a channel in this table is a channel the
    // settings panel can give a voice, a pitch and a rate, and that is exactly
    // what "let the player pick the announcer's voice" needs.
    //
    // SLOWEST AND LOWEST of the four. The other three talk over a race and are
    // budgeted against a card that is already fading; this one reads a scripted
    // paragraph over a still screen, where an unhurried delivery is the whole
    // character. 0.92 is under the coach's 0.95 and well under the engineer's.
    announcer: { pitch: 0.95, rate: 0.92 },
  });
  /* PLAYER TUNING sits OVER those defaults rather than replacing them, which is
   * what makes "reset" a delete and not a second table to keep in step. A tune
   * is {name, pitch, rate}: `name` picks a system voice, the other two scale
   * nothing — they ARE the pitch and rate, in the same units as TONE.
   *
   * Every field is optional and every field is clamped, because this comes out
   * of localStorage: a hand-edited store, a save from a future build, or a
   * voice that existed on the machine the save was made on and does not exist
   * here. None of those may silence a channel — the written card is the game's
   * floor and the voice is the extra. */
  // One real line per channel for the settings preview — each the shape that
  // channel actually carries, so the sample exercises the same speakable()
  // path (a penalty's "+5s", the coach's plain prose, the pit call's caps).
  const SAMPLE = Object.freeze({
    control: "Car 44, track limits — +5s penalty",
    coach: "Brake a little earlier here and get the car straight",
    radio: "P3. Nice move",
    announcer: "Welcome to Apex 26. This is Silverstone, home of the British Grand Prix",
  });
  /* WHICH CHANNELS MAY USE A NETWORK VOICE — a correctness rule, one way and a
   * preference the other, so it is a table rather than a flag at the call site.
   *
   * A remote voice is synthesised over the network and its lead-in is UNBOUNDED.
   * For the three race channels that settles it: a line budgeted against a card
   * that is already fading cannot wait on a round trip, and arriving late is the
   * one failure this module exists to prevent.
   *
   * The ANNOUNCER has no card. It reads a scripted paragraph over the loading
   * flyby, on a still screen, cut off by its own budget — so the rule that
   * justifies the filter simply does not apply to it, and applying it anyway was
   * costing the thing the channel is FOR. Chrome's own voices are all remote,
   * and every top-tier Microsoft voice is literally named "… Online (Natural)",
   * so `localService` was not filtering out the risky voices; it was filtering
   * out the good ones and leaving whatever low-quality local voice survived.
   * On Chrome and Edge desktop that emptied the list outright, and the
   * announcer's whole preference chain (VOICE_LADDER.announcer) matched
   * nothing at all. */
  const REMOTE_OK = Object.freeze({ announcer: true });
  /* EVERY RACE CHANNEL HAS A RECORDED VOICE (js/audio/voice-pack.js), and with
   * RADIO VOICE: RECORDED a race never touches speech synthesis: a line no pack
   * can say whole stays written on its card. Speech synthesis is synchronous IPC
   * on the main thread, and on iPhone Safari each line held the game up (and
   * took the audio session from the race) — every commentary, race control and
   * coach line went that way while only the engineer had clips
   * (docs/notes/VOICE-LAG-IPHONE-2026-10-01.md). SYSTEM keeps every line on
   * speech synthesis, for a player who chose a system voice. */
  const PACK_VOICE = Object.freeze({ radio: "george", announcer: "fable", control: "emma", coach: "heart" });

  let primed = false;   // module scope: survives re-create; LAZY_AUDIO may bind after the first gesture

  const PITCH_MIN = 0.5, PITCH_MAX = 1.6;
  const RATE_MIN = 0.6;
  const RATE_MAX = 1.35;
  // Seconds held back for the engine's lead-in. Remote voices are excluded
  // outright (see voicesFor), so what is left is a local engine's startup —
  // tens of milliseconds — and this covers it with room.
  const LEAD_RESERVE_S = 0.25;
  const SPOTTER_DECODE_LEAD_S = 0.6;   // lead behind a spotter clip whose decode has not settled (remaining() = Infinity)
  const WORDS_PER_S = 2.4;   // deliberately SLOW: under-estimating speech is the safe direction
  // js/game.js showAnnounce: announceT = max(ANN_CARD_MIN_S, (dur || 1.6) + ANN_CARD_PAD_S).
  const ANN_CARD_PAD_S = 0.5;
  const ANN_CARD_MIN_S = 3;
  // Courtesy-figure length: read from its one home, js/audio/radio-fx.js leadS (the
  // table GameAudio.radioLeadS plays from), so a retune cannot desync the voice (#10298).
  // The literals serve only a VM that loads this file without radio-fx (the boot stub has
  // no leadS); tests/unit/radio-voice.test.mjs pins them to leadS, so they cannot drift either.
  const _radioFx = (function () { try { return GameAudioRadioFx; } catch (e) { return null; } })();
  const _leadS = (ch, solo) => (_radioFx && typeof _radioFx.leadS === "function" ? _radioFx.leadS(ch) : solo);
  const RADIO_LEAD_S = _leadS("radio", 0.425);
  const CONTROL_LEAD_S = _leadS("control", 0.25);
  // Recorded voice hard-stop slack (speakPack deadline, ms).
  const PACK_STOP_TAIL_S = 0.4;
  // Tokens that must keep their capitals. Everything else is lowercased before
  // speaking, because several engines spell a short all-caps token letter by
  // letter — "B-O-X" instead of "box". Invisible on Chrome/Windows and ruinous
  // on some Linux and macOS voices, which is exactly why it is a pure function
  // with a test rather than something a player discovers.
  //
  // AN EXPLICIT LIST, never a length rule. "any three capitals is a driver code"
  // was the obvious shortcut and it is wrong on the most important line in the
  // game: BOX is three capitals, and the rule spelled the pit call out letter by
  // letter. A real initialism is a closed set; a heuristic over ALL-CAPS copy is
  // a guess about every word that will ever be written here.
  const KEEP_CAPS = /^(DRS|ERS|VSC|SC|MGU|PB|P\d{1,2})$/;

  function channelLevel(speaker, tune) {
    const level = tune && tune[speaker] && tune[speaker].level;
    return Number.isFinite(level) ? Math.max(0, Math.min(1, level)) : 1;
  }

  /** The prosody a channel actually speaks with: the shipped default, with any
   *  stored tune laid over it and clamped. Pure — no store, no synth. */
  function toneFor(speaker, tune) {
    const base = TONE[speaker] || TONE.radio;
    const t = tune && tune[speaker];
    if (!t) return { pitch: base.pitch, rate: base.rate };
    const num = (v, lo, hi, fb) => (Number.isFinite(+v) ? Math.min(hi, Math.max(lo, +v)) : fb);
    return {
      pitch: num(t.pitch, PITCH_MIN, PITCH_MAX, base.pitch),
      rate: num(t.rate, RATE_MIN, RATE_MAX, base.rate),
    };
  }

  /** The words only, normalised for a speech engine. Pure; tested directly. */
  function speakable(msg) {
    let s = String(msg == null ? "" : msg);
    s = s.replace(/[—–]/g, ", ").replace(/…/g, " ");
    s = s.replace(/\s+,/g, ",");   // the dash above leaves " , " — several engines pause twice on it
    s = s.replace(/\+(\d+)s\b/gi, "plus $1 seconds");
    s = s.replace(/\b(\d+)s\b/gi, "$1 seconds");
    s = s.replace(/(\d)\/(\d)/g, "$1 of $2");
    s = s.replace(/(\d)\s*%/g, "$1 percent");   // "TYRES AT 40%": engines disagree on "%", the voice pack records the word
    // The caps pass runs BEFORE the P-number split, not after: splitting first
    // leaves a bare "P" that no longer matches KEEP_CAPS, and the position gets
    // read as the letter "p".
    s = s.replace(/[A-Z][A-Z0-9]*/g, (w) => (KEEP_CAPS.test(w) ? w : w.toLowerCase()));
    s = s.replace(/\bP(\d+)\b/g, "P $1");
    return s.replace(/\s+/g, " ").trim();
  }

  /** Estimated seconds to speak `text` at `rate`. */
  const wordCount = (text) => (text ? String(text).split(/\s+/).filter(Boolean).length : 0);
  const estimate = (text, rate) => wordCount(text) / WORDS_PER_S / Math.max(0.1, rate);

  /* SQUELCH + BAND — the frame around an ENGINEER line (speaker `radio`).
   *
   * speechSynthesis has no node (see the file header), so this cannot EQ the
   * words. It is a short key-up / key-down static burst, band-limited like a
   * handheld, scheduled with the utterance. The CARD's click-hiss-squelch
   * (js/audio/radio-fx.js radioSting) is a different layer and stays there.
   *
   * TEAM RADIO off, volRadio 0, coach / control / announcer, the results
   * sheet and a pause: no burst. A spotter cut cancels the scheduled close
   * so it cannot fire over the call that replaced the line. */
  const { RADIO_LO, RADIO_HI } = _radioFx || { RADIO_LO: 300, RADIO_HI: 3400 };
  const SQUELCH_MS_MIN = 40, SQUELCH_MS_MAX = 80;

  function hashSeed(s) {
    if (typeof s === "number" && Number.isFinite(s)) return (s >>> 0) || 1;
    const str = String(s == null ? "" : s);
    let h = 2166136261;
    for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 16777619); }
    return h >>> 0 || 1;
  }
  const mulberry32 = (a) => M4.rng32(a);   // the shared mulberry32
  /** Light 300–3400 Hz band with tiny seeded jitter. Same seed → same params. */
  function radioBand(seed) {
    const rnd = mulberry32(hashSeed(seed));
    const lo = RADIO_LO + Math.round((rnd() - 0.5) * 40);
    const hi = RADIO_HI + Math.round((rnd() - 0.5) * 80);
    return { lo, hi, freq: Math.round(Math.sqrt(lo * hi)), q: +(0.32 + rnd() * 0.08).toFixed(3) };
  }
  function squelchMs(seed, lane) {
    const rnd = mulberry32(hashSeed(seed) ^ (lane === "close" ? 0x51ed : 0x0b1e));
    return SQUELCH_MS_MIN + Math.floor(rnd() * (SQUELCH_MS_MAX - SQUELCH_MS_MIN + 1));
  }
  function speakerOf(o) {
    if (o.speaker && TONE[o.speaker]) return o.speaker;
    return SPEAKERS[o.kind] || "radio";
  }
  /**
   * Pure: whether a key-up and key-down sit around this line. `reason` on
   * refusal, same shape as plan(). `seed` keeps the band and durations
   * deterministic for tests.
   */
  function squelchPlan(o) {
    const out = { play: false, reason: "", openMs: 0, closeMs: 0, atOpen: 0, atClose: 0, band: null, seed: 0, lite: !!o.mobile };
    if (!o.enabled) { out.reason = "off"; return out; }
    if (!o.soundOn) { out.reason = "master-off"; return out; }
    if (o.volume != null && !(+o.volume > 0)) { out.reason = "silent"; return out; }
    if (o.paused) { out.reason = "paused"; return out; }
    if (o.state !== "race" && o.state !== "count" && !o.preRace) { out.reason = "not-racing"; return out; }
    if (speakerOf(o) !== "radio") { out.reason = "not-radio"; return out; }
    const seed = o.seed == null ? hashSeed(o.text || o.msg || 1) : hashSeed(o.seed);
    const secs = Math.max(0, +o.secs || 0);
    out.play = true; out.reason = ""; out.seed = seed;
    out.band = radioBand(seed);
    out.openMs = squelchMs(seed, "open");
    out.closeMs = squelchMs(seed, "close");
    out.atOpen = 0;
    out.atClose = secs;
    return out;
  }
  // AudioHost (#7407 item 1 c): the engine hands its record (context, sfxBus, ctxGen, now, lowTier)
  // through registerLayer's bindHost hook; engine.js evals first in LAZY_AUDIO. A harness whose
  // GameAudio is a plain fake (no registerLayer) keeps reading that global. The voice API itself
  // (radioVoice, ducks, focus hold, sting) stays on GameAudio: tests and specs observe it there.
  let host = null;
  const voiceLayer = { order: 60, bindHost(h) { if (h) host = h; } };
  (function publishVoiceLayer() {
    const ga = typeof GameAudio !== "undefined" ? GameAudio : null;
    if (ga && typeof ga.registerLayer === "function") ga.registerLayer("radio-voice", voiceLayer);
    else if (ga && ga._stub) {   // the engine adopts the stub's queue at eval (adoptAudioLayers)
      const q = ga._layerQueue || (ga._layerQueue = []);
      for (let i = q.length - 1; i >= 0; i--) if (q[i] && q[i].name === "radio-voice") q.splice(i, 1);
      q.push({ name: "radio-voice", hooks: voiceLayer });
    }
  })();
  /** The engine's record once bound, else the GameAudio global (null before either exists). */
  function audioHost() {
    return host || (typeof GameAudio !== "undefined" && GameAudio ? GameAudio : null);
  }
  function lowTierDevice() {
    if (host && host.lowTier) return !!host.lowTier();
    return typeof GameAudioSignal !== "undefined" && GameAudioSignal && GameAudioSignal.lowTier ? GameAudioSignal.lowTier() : false;
  }

  /** The language the voices are filtered by: the SPOKEN-LANGUAGE setting ("auto" follows the
   *  UI language). Separate from the captions' language, and never part of any replay seed. */
  function spokenLang(pref, uiLang) {
    const p = String(pref || "auto");
    const base = (l) => String(l || "en").slice(0, 2).toLowerCase();
    return p === "auto" ? base(uiLang) : base(p);
  }
  /** False only when the platform lists voices and none speaks `lang`. An EMPTY list is Safari
   *  (it picks a voice itself), so "unknown" speaks; a populated list without the language is the
   *  caption-only path. */
  function hasVoiceFor(all, lang) {
    if (!all || !all.length) return true;
    return all.some((v) => v && String(v.lang || "").toLowerCase().startsWith(lang));
  }

  /**
   * The audible gate (#7934 member 7): BOTH the stored setting (`G.soundOn`) and
   * the mixer (`GameAudio.enabled()`) must be on. The engine starts enabled until
   * the saved mute is restored, and a host without `enabled()` (a stub, a test
   * double) answers by the stored setting alone. `ga` defaults to the live
   * GameAudio; it is a parameter so the table test can pass its own host.
   * It is the soundOn flag callers hand to canSpeak; each keeps its own extra gates.
   */
  function audioOn(G, ga = globalThis.GameAudio) {
    return !!(G && G.soundOn) && !(ga && ga.enabled && !ga.enabled());
  }

  /**
   * Pure: may a voice be heard right now? The one speech gate every speaking
   * path shares (#7934 member 1). `soundOn` (MASTER SOUND, plus GameAudio's
   * enabled where the caller folds it in) is always checked; every other flag
   * is checked only when its key is PRESENT, so each caller states exactly the
   * conditions it used to test by hand: `enabled` (the channel switch),
   * `volume` (> 0), `paused` (refused unless `allowPaused`), `hidden` (the tab).
   */
  function canSpeak(o) {
    if (!o || !o.soundOn) return false;
    if ("enabled" in o && !o.enabled) return false;
    if ("volume" in o && !(o.volume > 0)) return false;
    if (o.paused && !o.allowPaused) return false;
    return !o.hidden;
  }

  /**
   * THE WHOLE POLICY, as a pure function: no DOM, no speechSynthesis, no clock.
   * Every refusal carries a `reason`, which is what the node tests assert on.
   */
  function plan(o) {
    const kind = o.kind || "race";
    const out = { speak: false, reason: "", text: "", speaker: "radio", rate: 1, pitch: 1, volume: o.volume == null ? 1 : o.volume, budgetMs: 0, leadMs: 0 };
    if (!o.enabled) { out.reason = "off"; return out; }
    if (!o.soundOn) { out.reason = "master-off"; return out; }
    // Volume 0 is silence: no duck under a line nobody hears (#10911 G186).
    if (o.volume != null && !(o.volume > 0)) { out.reason = "muted"; return out; }
    if (!o.api) { out.reason = "no-api"; return out; }
    if (o.noVoice) { out.reason = "no-voice"; return out; }   // spoken language has no system voice: the card stays written
    // The radio is about something happening NOW at 300 km/h. The title
    // screen's "SAVE CONFLICT — reload career" card is not radio and must not
    // be read aloud at somebody browsing menus.
    // `preRace` is the ONE exemption: the engineer's radio check over the
    // loading flyby's last shot (js/ui/loading-screen.js), which is the race
    // about to start, asked for by name through sayPreRace() below.
    if (o.state !== "race" && o.state !== "count" && !o.preRace) { out.reason = "not-racing"; return out; }
    const speaker = SPEAKERS[kind] || "radio";
    out.volume *= channelLevel(speaker, o.tune);
    if (!(out.volume > 0)) { out.reason = "muted"; return out; }
    const tone = toneFor(speaker, o.tune);
    const text = speakable(o.msg);
    if (!text) { out.reason = "empty"; return out; }
    // THE CUE COMES FIRST, SO IT COMES OUT OF THE BUDGET. The radio frame opens
    // with a courtesy figure (js/audio/radio-fx.js radioSting) and the words
    // belong AFTER it, the way a broadcast plays it — not over the top of it,
    // which is what happened while the two started together. `lead` is that
    // figure's real length, handed in by the caller rather than duplicated
    // here, and the line has the card MINUS it to fit in.
    const lead = Math.max(0, +o.lead || 0);
    out.leadMs = lead * 1000;
    const budget = (o.life || 0) - LEAD_RESERVE_S - lead;
    let rate = tone.rate;
    if (estimate(text, rate) > budget) rate = RATE_MAX;
    if (estimate(text, rate) > budget) { out.reason = "too-long"; out.text = text; return out; }
    out.speak = true; out.text = text; out.speaker = speaker;
    out.rate = rate; out.pitch = tone.pitch; out.budgetMs = Math.max(0, budget) * 1000;
    out.secs = estimate(text, rate);   // the words' own length, for a caller that holds a bed under them
    return out;
  }

  /** Minimum announce card life (`announceT` in js/game.js) for a line to speak whole. */
  function cardLifeS(o) {
    const kind = o.kind || "race";
    const lead = Math.max(0, o.lead != null ? +o.lead : (kind === "comm" ? 0 : (SPEAKERS[kind] === "control" ? CONTROL_LEAD_S : RADIO_LEAD_S)));
    const text = speakable(o.msg);
    if (!text) return ANN_CARD_MIN_S;
    const budgetNeed = estimate(text, RATE_MAX);
    return Math.max(ANN_CARD_MIN_S, lead + LEAD_RESERVE_S + budgetNeed);
  }

  /** `dur` for announce() so max(ANN_CARD_MIN_S, dur + ANN_CARD_PAD_S) fits plan(). */
  function cardDurS(o) {
    return cardLifeS(o) - ANN_CARD_PAD_S;
  }

  /** A live instance's shape, with every method a no-op. */
  function stopBattleEarcons() {
    if (typeof BattleEarcon !== "undefined" && BattleEarcon.stopAll) BattleEarcon.stopAll();
  }
  function inert() {
    return Object.freeze({
      say: () => !1, sayPreRace: () => !1, stop: stopBattleEarcons, halt: stopBattleEarcons, flushDecoded: () => {}, unlock: () => {}, preview: () => !1, pack: null, volume: () => 0,
      setPackOn: () => {}, packOn: () => !1, prepare: () => {}, soundOn: () => {}, busy: () => !1, yieldToSpotter: () => !1,
      voiceList: () => [], tuneFor: (sp) => Object.assign(toneFor(sp, null), { name: "" }), setTune: () => false,
      recordedVoice: (sp) => PACK_VOICE[sp], recordedPack: (sp) => PACK_VOICE[sp], recordedVoices: () => [], setRecordedVoice: () => false,
      announcerPackOn: () => !1, recordedOn: () => !1, previewGeneration: () => 0, stopPreviewIfGeneration: () => !1,
      releaseRaceLoadGate: () => {}, setEnabled: () => {}, setVolume: (v) => v, available: () => false,
      debug: () => ({ available: false, enabled: false, voices: 0, last: null, asked: 0, started: 0, squelch: null }),
    });
  }

  function create(G) {
    const synth = typeof window !== "undefined" && window.speechSynthesis;
    const Utter = typeof window !== "undefined" && window.SpeechSynthesisUtterance;
    const api = !!(synth && typeof Utter === "function");
    const pack = typeof VoicePack !== "undefined" && audioHost() ? VoicePack.create(G, { host: () => host }) : null;
    if (!api && !pack) { Log.info("audio", "RadioVoice: no speechSynthesis — the radio stays written"); return inert(); }
    let enabled = !!G.store.get("radioVoice", false);
    let volume = G.store.get("volRadio", 0.8) ?? 0.8;
    // ONE store key holding all three channels, not nine flat ones: the repo
    // guards that a key means exactly one type (store-key-types), and a channel
    // is naturally a record. Absent keys and absent channels both mean "the
    // shipped default", so a fresh save and a reset are the same state.
    let tune = readTune();
    // The recorded voice. RECORDED (the default) tries the pack first; SYSTEM
    // keeps every line on speech synthesis, for a player who prefers the
    // voice they picked below.
    let packOn = G.store.get("radioPack", true) !== false;
    let previewGen = 0;
    const recordedVoices = (sp) => typeof VoicePack !== "undefined" && VoicePack.choices ? VoicePack.choices(sp) : [];
    const recordedVoice = (sp) => {
      const chosen = tune[sp] && tune[sp].pack;
      return recordedVoices(sp).some((v) => v.id === chosen) ? chosen : PACK_VOICE[sp];
    };
    // The PACK the chosen voice speaks this channel from (any voice, any channel).
    const recordedPack = (sp) => {
      const id = recordedVoice(sp);
      return typeof VoicePack !== "undefined" && VoicePack.packFor ? VoicePack.packFor(id, sp) || id : id;
    };
    // The pre-race presenter remains independent of the race-radio source.
    const announcerPackOn = () => {
      const t = tune.announcer || {};
      // Older saves have system tuning without a source field. Honour that
      // explicit choice when introducing recorded pre-race voices.
      const source = ["recorded", "system"].includes(t.source) ? t.source
        : t.name != null || t.pitch != null || t.rate != null ? "system" : "";
      return !!(pack && (source === "recorded" || !source && packOn));
    };
    // Which pack gate a speaker answers to: the commentator its OWN source, every engineer channel the radio's
    // `packOn` (#6903 row 2: the announcer used to follow the engineer toggle in a race).
    const packFor = (sp) => (sp === "announcer" ? announcerPackOn() : !!(pack && packOn));
    // `current` is the utterance THIS instance is speaking, and it exists because
    // every utterance shares one handler over module state (`deadline`, the music
    // duck). speechSynthesis fires a cancelled line's end/error ASYNCHRONOUSLY —
    // after the replacement has already started — so without an identity check
    // the dead line's callback cleared the LIVE line's hard stop and un-ducked
    // the music underneath it. That lands on exactly the lines that preempt:
    // a penalty cutting off the coach is the case this module was built for.
    let voices = null, voicesAny = null, deadline = null, last = null, current = null;
    // The speak waiting out the courtesy figure. A preempt during that window
    // must cancel it, or the line it interrupted arrives on top of the line
    // that interrupted it — the exact inversion `current` exists to prevent,
    // one step earlier in the chain.
    let pending = null, activeKind = "";
    /* DID THE ENGINE ACTUALLY START? `asked` counts the speaks we HANDED to the
     * platform; `started` counts the ones it actually began (onstart).
     *
     * They exist because the difference is invisible from anywhere else, and it
     * is the difference between two opposite bugs. asked 0 means WE refused —
     * plan() has a reason and `last` carries it. asked > 0 with started 0 means
     * the PLATFORM refused: every line was accepted without complaint and none
     * was ever voiced, which is what an unprimed iOS engine looks like from in
     * here. A refused speak is not an error, fires no event and logs nothing,
     * so without this counter the two cases are one silent symptom — which is
     * exactly how this defect survived three attempts to fix it from the
     * outside. The audio panel prints the verdict; see js/audio/panel.js. */
    let asked = 0, started = 0;
    const unrecorded = {};   // #5991: RECORDED misses, "speaker|text" -> times; each logged once
    let lastSquelch = null, squelchOpenT = null, squelchCloseT = null;
    let squelchEpoch = 0;   // a mute invalidates even a line still waiting for its speech task
    let squelchVoices = null;   // RadioSquelch.create(): the noise buffer and band-pass pool (js/audio/radio-squelch.js)
    function stopSquelch(cut) {
      if (squelchOpenT != null) { clearTimeout(squelchOpenT); squelchOpenT = null; }
      if (squelchCloseT != null) { clearTimeout(squelchCloseT); squelchCloseT = null; }
      if (lastSquelch && cut) lastSquelch.cut = true;
      if (squelchVoices) squelchVoices.stop();
    }
    // GameAudio's own context and SFX bus (#2189): master, limiter, SFX volume
    // and hide-time suspend all apply, on every device. No second AudioContext —
    // with GameAudio still the title stub (null) the card sting stands alone.
    function audioCtx() {
      const w = typeof window !== "undefined" ? window : null;
      if (w && w.RadioSquelchCtx) return w.RadioSquelchCtx;   // unit-test hook
      const a = audioHost();
      if (!a || typeof a.context !== "function") return null;
      try { return a.context() || null; } catch (e) { return null; }   // mid-teardown
    }
    function squelchDest(ctx) {
      let bus = null;
      const a = audioHost();
      try {
        if (a.context() === ctx && typeof a.sfxBus === "function") bus = a.sfxBus();
      } catch (e) { /* stub or hook context */ }
      return bus || ctx.destination || null;
    }
    function playBurst(band, durS) {
      if (!(volume > 0)) return false;
      const ctx = audioCtx();
      if (!ctx || !band || !(durS > 0)) return false;
      // Running only: a suspended context keeps currentTime still, so a burst
      // scheduled on it fires late, as a stray squelch on resume (radio-fx.js
      // radioVoice refuses the same way).
      if (ctx.state && ctx.state !== "running") return false;
      if (!squelchVoices) squelchVoices = RadioSquelch.create({ dest: squelchDest, lowTier: lowTierDevice });
      return squelchVoices.burst(ctx, band, durS, volume);
    }
    function fireSquelch(lane, q) {
      if (!q || q !== lastSquelch || q.cut || !q.play || !(volume > 0)) return;
      q.fired.push(lane);
      playBurst(q.band, (lane === "open" ? q.openMs : q.closeMs) / 1000);
    }
    function armSquelch(p) {
      if (p.squelchEpoch !== squelchEpoch || !(p.volume > 0)) return;
      stopSquelch(false);
      const q = squelchPlan({
        enabled, soundOn: !!G.soundOn, volume, speaker: p.speaker, kind: activeKind,
        state: G.state, preRace: !!p.preRace, paused: !!G.paused, mobile: lowTierDevice(),
        text: p.text, secs: p.secs, seed: hashSeed(p.text),
      });
      q.events = q.play ? ["open", "close"] : [];
      q.fired = [];
      q.cut = false;
      lastSquelch = q;
      if (!q.play) return;
      const leadMs = Math.max(0, +p.leadMs || 0);
      // Zero lead is the words starting NOW: fire the key-up in this task.
      // A nested setTimeout(0) after say()'s own deferral lost the race to a
      // 5 ms flush on a loaded CI box (Structural guards B / vm-b1 on #1739).
      if (leadMs <= 0) fireSquelch("open", q);
      else squelchOpenT = setTimeout(() => {
        if (q !== lastSquelch) return;
        squelchOpenT = null; fireSquelch("open", q);
      }, leadMs);
      squelchCloseT = setTimeout(() => {
        if (q !== lastSquelch) return;
        squelchCloseT = null; fireSquelch("close", q);
      }, leadMs + q.atClose * 1000);
    }
    /* OFF THE FRAME. speechSynthesis calls are synchronous IPC to the platform
     * speech service, and on real desktops they can stall the main thread —
     * cancel() and getVoices() especially, a network ("Google") voice worse
     * (crbug 374263394, 40720649). say() runs inside the game tick (it hangs
     * off showAnnounce), so none of them may land in a frame (a cancel() on
     * EVERY line plus a resume() after it would). The synth is only touched
     * from its own task (`synthTask`), cancel()
     * only when something is actually queued, resume() only straight after a
     * cancel (the Bugzilla 1522074 case it exists for), and each call is timed
     * so a player can see what their platform costs (debug().synth). */
    // Our utterances still on the platform's queue. A Set, not a flag: a
    // cancelled line's LATE end must not clear the mark while its replacement
    // speaks. The synth is shared with the announcer (js/audio/announcer.js),
    // and speechSynthesis.cancel() is global — so this module cancels only
    // when one of ITS lines is queued, never because something else is talking.
    const ours = new Set();
    let synthStat = { calls: 0, maxMs: 0, slow: 0, lastWarn: -1e9 };
    const clock = () => (typeof performance !== "undefined" && performance.now ? performance.now() : Date.now());
    function timed(name, fn) {
      const a = clock();
      try { return fn(); } finally {
        const ms = clock() - a;
        synthStat.calls++;
        if (ms > synthStat.maxMs) synthStat.maxMs = ms;
        if (ms > 16) {
          synthStat.slow++;
          if (a - synthStat.lastWarn > 10000) { synthStat.lastWarn = a; Log.warn("audio", "RadioVoice: speechSynthesis." + name + " blocked " + ms.toFixed(1) + " ms"); }
        }
      }
    }
    /** Cancel OUR line, now, if one is queued — and nothing otherwise. Synchronous
     *  on purpose: a cancel deferred to a later task fired after whatever was
     *  spoken in between (the settings TEST sample, the announcer's wrap-up) and
     *  killed it. The frame cost that motivated deferring was the cancel on EVERY
     *  line, idle or not; a preempt of our own line is rare, and that is all
     *  that remains here. */
    function cancelOurs() {
      if (!ours.size) return;
      ours.clear();
      timed("cancel", () => { try { synth.cancel(); } catch (e) { /* nothing queued, or a synth mid-teardown */ } });
      justCancelled = true;
    }
    let justCancelled = false;
    function readTune() {
      const t = G.store.get("voiceTune", null);
      return t && typeof t === "object" ? t : {};
    }
    let allVoices = [], voicesLang = "";
    /** The SPOKEN language ("spokenLang" setting; "auto" = the UI language). */
    function spoken() {
      let pref = "auto";
      try { pref = G.store.get("spokenLang", "auto"); } catch (e) { pref = "auto"; }
      return spokenLang(pref, typeof document !== "undefined" && document.documentElement ? document.documentElement.lang : "en");
    }
    // The recorded packs are English: any other spoken language goes through the system voices.
    const recordedOk = () => spoken() === "en";
    function noVoice() { voicesFor(false); return !hasVoiceFor(allVoices, spoken()); }
    // NEVER called from create(): boot must not wait on a voice list, and on
    // Chrome the first read is empty anyway.
    function voicesFor(remoteOk) {
      if (!api) return [];
      const lang = spoken();
      if (voicesLang !== lang) { voices = voicesAny = null; voicesLang = lang; }
      const cached = remoteOk ? voicesAny : voices;
      if (cached) return cached;
      let all = [];
      try { all = timed("getVoices", () => synth.getVoices()) || []; } catch (e) { all = []; }   // a synth mid-teardown throws
      allVoices = all;
      // ONE read of the platform, TWO lists: everything in this language, and
      // the local-only subset. See REMOTE_OK above for which channel gets which
      // — the local filter is the race radio's correctness rule and the
      // announcer's handicap, so it is applied per channel and not here.
      voicesAny = all.filter((v) => v && String(v.lang || "").toLowerCase().startsWith(lang))
        .sort((a, b) => String(a.name).localeCompare(String(b.name)));
      voices = voicesAny.filter((v) => v.localService);
      return remoteOk ? voicesAny : voices;
    }
    // An EMPTY list is not a refusal: voice = null lets the platform pick its
    // default and the line must still speak — prosody alone then carries the
    // channel. (iOS returns a partial list, not an empty one: VOICE_LADDER.)
    /* The player's pick by NAME, else the shipped spread.
     *
     * BY NAME AND NOT BY INDEX, because the index is not stable: the list is
     * the machine's installed voices, so it changes with an OS update, a
     * language pack, or simply opening the save on another computer. A stored
     * index would silently become a different voice; a stored name that is gone
     * falls back here to the default spread, which is the same thing a fresh
     * save gets. A missing voice must never silence the channel. */
    // `onCard`: a line budgeted against a radio card. REMOTE_OK's whole argument
    // is that the announcer has NO card — but in-race commentary ("comm") does,
    // and a network voice's round trip would be cut off by the card's deadline.
    // So every card line takes a local voice, the announcer's included.
    function voiceFor(speaker, onCard) {
      const v = voicesFor(!onCard && !!REMOTE_OK[speaker]);
      if (!v.length) return null;                       // Safari: prosody carries it alone
      const want = tune[speaker] && tune[speaker].name;
      if (want) {
        const hit = v.find((x) => x && x.name === want);
        if (hit) return hit;
      }
      return pickChannelVoice(speaker, v);
    }
    function clearDeadline() { if (deadline != null) { clearTimeout(deadline); deadline = null; } }
    function clearPending() { if (pending != null) { clearTimeout(pending); pending = null; } }
    /** Start fetching the pack of every channel that will speak, so the first
     *  line of each is not lost to the download. Idempotent and cheap: ensure()
     *  is a state check once a voice is loading or ready. Announcer (~6 MB
     *  fable.bin) stays gated off until race/count (D·DP8). */
    function packsInUse() {
      const ann = !!(G.announcer && G.announcer.enabled && G.announcer.enabled());
      const lap1 = [];
      const rest = [];
      for (const sp of Object.keys(PACK_VOICE)) {
        // The announcer pack only ever speaks comm lines, and say() mutes those with the announcer off: TEAM RADIO
        // alone used to fetch and keep its ~4-6 MB .bin for nothing (perf hunt 7).
        const on = sp === "announcer" ? ann && announcerPackOn() : enabled && packOn;
        if (!on) continue;
        (sp === "radio" ? lap1 : rest).push(recordedPack(sp));
      }
      return [lap1, rest];
    }
    let gatePoll = null;
    function clearRaceLoadGate() {
      if (gatePoll != null) { clearTimeout(gatePoll); gatePoll = null; }
      if (pack && pack.raceLoadGate) pack.raceLoadGate(false);
    }
    function armRaceLoadGate() {
      if (!pack || !pack.raceLoadGate) return;
      pack.raceLoadGate(true);
      if (gatePoll != null) clearTimeout(gatePoll);
      const poll = () => {
        gatePoll = null;
        if (G.state === "race" || G.state === "count") { pack.raceLoadGate(false); return; }
        // A start that exits before count (stale, quit, ctx lost, failed quali order) lands on the
        // title with no loading cover: release, or the latch and this poll outlive it. (The state
        // reads "menu" during the load itself too; the cover's phase is what tells them apart.)
        const ls = G.loadingScreen;
        if (G.state === "menu" && !(ls && ls.phase && ls.phase())) { pack.raceLoadGate(false); return; }
        gatePoll = setTimeout(poll, 400);
      };
      gatePoll = setTimeout(poll, 800);
    }
    function ensureVoices() {
      // G.soundOn is the stored SOUND setting (game.js `sound`), not the AudioContext's unlock state: with it off no
      // line can play (plan() answers master-off), so the packs (4-9 MB a race) are not fetched until it is back on.
      if (!pack || !audioOn(G)) return;
      const [lap1, rest] = packsInUse();
      if (pack.ensureStaged) pack.ensureStaged([lap1, rest]);
      else for (const id of lap1.concat(rest)) pack.ensure(id);
    }
    /** Free the packs no live channel speaks from (a voice picked over, the
     *  recorded radio switched off). Callers stop() first (#3110). */
    function releaseUnused() {
      if (pack && pack.releaseExcept) pack.releaseExcept([].concat(...packsInUse()));
    }
    /** EVERY channel, the spotter's too: the race stopped (pause card, hidden
     *  tab, the pit garage). stop() alone spares a spotter call mid-word.
     *  THE PIT GARAGE IS A PAUSE WITHOUT THE CARD (game.js openPitWork), so the
     *  #pausemenu observer below never sees it: an engineer line (the pit calls
     *  land right there), a spotter clip and the card's hiss bed played on over
     *  the garage, and the frozen card never ages out to stop them. It calls this. */
    function halt() { stop(); if (pack) pack.stop(); }
    /** Quit to menu: free the decoded PCM (the .bin stays; clips re-decode on demand). */
    function flushDecoded() { if (pack && pack.flushDecoded) pack.flushDecoded(); }
    function stop() {
      stopBattleEarcons();
      stopVoice();
      // The hiss bed belongs to the line, so it goes when the line does —
      // the card-hidden and paused observers below are what stop a
      // transmission early for a player who never turned speech on.
      if (GameAudio && GameAudio.radioStingStop) GameAudio.radioStingStop();
    }
    /** The words only: the hiss bed is the CARD's, and may already be the next one's. */
    function stopVoice() {
      if (current && GameAudio && GameAudio.setVoiceFocusHold) GameAudio.setVoiceFocusHold(false, current);
      previewGen++;
      clearPending();
      clearDeadline();
      stopSquelch(true);   // a spotter cut must kill the close burst, not let it land later
      // Before cancel(): the callback it triggers must already see itself as
      // stale, whether the engine fires it synchronously or a turn later.
      current = null; activeKind = "";
      if (pack) pack.stop("radio");   // the engineer's own line only — never a spotter call mid-word
      cancelOurs();
      if (GameAudio && GameAudio.setRadioDuck) GameAudio.setRadioDuck(false);
    }
    function say(msg, life, kind, lead, preRace) {
      const on = kind === "comm" ? !!(G.announcer && G.announcer.enabled && G.announcer.enabled()) : enabled;
      // A spotter call on the air finishes first: the line waits it out as part
      // of its lead, and pays for the wait out of the card's budget like the cue.
      // remaining() is Infinity while the clip still decodes (end unknown): a
      // bounded lead, not -Infinity of budget, or the engineer / penalty line is
      // dropped as "too-long" with no retry.
      const hold = pack ? pack.remaining("spotter") : 0;
      if (hold > 0) lead = Math.max(+lead || 0, Number.isFinite(hold) ? hold + 0.08 : SPOTTER_DECODE_LEAD_S);
      const p = plan({ msg, life, kind, lead, enabled: on, soundOn: audioOn(G), state: G.state, preRace: !!preRace, api: true, volume, tune, noVoice: !!api && !recordedOk() && noVoice() });
      if (p.speak) p.enabled = on;
      last = { text: p.text, reason: p.reason || "spoke", rate: p.rate, budgetMs: p.budgetMs, leadMs: p.leadMs, secs: p.secs || 0 };
      // A card that will not be spoken still REPLACES the one on screen: its
      // words stop with it (and its deadline, which would later cut this card's
      // hiss bed). Not the words' sting — that is already the new card's.
      if (!p.speak) { if (!preRace && (current || pending != null)) stopVoice(); return false; }
      p.preRace = !!preRace;   // speakPlanned re-checks the session at speak time
      p.squelchEpoch = squelchEpoch;
      ensureVoices();
      stop();
      activeKind = kind || "race";
      if (recordedOk() && speakPack(p)) return true;
      // RECORDED: the card carries a line its pack cannot say (or is still
      // fetching) — never speech synthesis in a race (PACK_VOICE above).
      if (recordedOk() && pack && packFor(p.speaker) && PACK_VOICE[p.speaker]) {
        activeKind = "";
        last.reason = pack.ready && !pack.ready(recordedPack(p.speaker)) ? "pack-loading" : "not-recorded";
        if (last.reason === "not-recorded") noteUnrecorded(p.speaker + "|" + p.text);
        return false;
      }
      if (!api) { last.reason = "no-api"; return false; }
      // AFTER THE CUE, NOT UNDER IT. Deferred rather than shortened: the words
      // keep their own rate and simply start when the figure has finished.
      // Always deferred, even with no cue: the synth is never touched in the
      // game tick (see synthTask above). The cancel stop() scheduled runs first.
      pending = setTimeout(() => { pending = null; speakPlanned(p); }, Math.max(0, p.leadMs));
      return true;
    }
    // The recorded intro plays on its own pack channel: a line that actually
    // speaks retires the whole read, never talks over it (#10911 G188).
    function retireIntro() {
      const ann = G.announcer;
      if (ann && ann.speaking && ann.speaking() && ann.stop) { ann.stop(); justCancelled = true; }
    }
    function noteUnrecorded(key) {
      if (!unrecorded[key]) Log.info("audio", "RadioVoice: no clip for " + key + " (written only)");
      unrecorded[key] = (unrecorded[key] || 0) + 1;
    }
    /* THE RECORDED PATH. Same contract as speakPlanned: claims `current`,
     * ducks the music, and the card's deadline is the hard stop. The pack
     * schedules its own start after the courtesy figure (`leadS`), so there is
     * no pending timer. False — the pack is off, still loading, or does not
     * cover every word — leaves recorded-mode calls on the card. */
    function speakPack(p, audition) {
      const id = recordedPack(p.speaker);
      if (!pack || (!packFor(p.speaker) && !audition) || !id) return false;
      pack.ensure(id);
      const tok = { pack: true };
      const spokeAt = clock();
      const ok = pack.speak(id, p.text, {
        // `fx`: the channel's sound (js/audio/radio-fx.js VOICE_CH) — the
        // commentator is a broadcast, not a team radio.
        leadS: p.leadMs / 1000, budgetS: p.budgetMs / 1000, channel: "radio", fx: p.speaker, volume: p.volume,
        onEnd: () => {
          if (tok !== current) return;
          current = null;
          clearDeadline();
          if (GameAudio && GameAudio.setRadioDuck) GameAudio.setRadioDuck(false);
        },
        onStart: !audition ? () => {
          const pl = pack.plan(id, p.text);
          const secs = pl && pl.secs > 0 ? pl.secs : 0;
          if (!(secs > 0)) return;
          // onStart runs when decode finishes; PCM may still be waiting on leadS.
          const remainLead = Math.max(0, p.leadMs - (clock() - spokeAt));
          armSquelch(Object.assign({}, p, { leadMs: remainLead, secs }));
        } : undefined,
      });
      if (!ok) return false;
      retireIntro();
      current = tok;
      if (GameAudio && GameAudio.setRadioDuck) GameAudio.setRadioDuck(true);
      deadline = setTimeout(stop, p.leadMs + p.budgetMs + PACK_STOP_TAIL_S * 1000);
      return true;
    }
    function speakPlanned(p) {
      // Re-checked at speak time: a line that waited out its cue across the
      // flag must not be read over the results (and its deadline would then
      // cancel the announcer's wrap-up). A pre-race line carries its own pass.
      if (!p.preRace && G.state !== "race" && G.state !== "count") {
        current = null;
        stopSquelch(true);   // results sheet stays silent — a lead that outlived the flag
        return false;
      }
      const u = new Utter(p.text);
      const a = audioHost();
      const focusGen = a && a.ctxGen ? a.ctxGen() : null;
      u.voice = voiceFor(p.speaker, true);   // speakPlanned only ever carries a card line (say())
      u.rate = p.rate; u.pitch = p.pitch; u.volume = p.volume;
      // Only the LIVE line may release the duck and the deadline — see `current`.
      u.onend = u.onerror = () => {
        ours.delete(u);
        if (GameAudio && GameAudio.setVoiceFocusHold) GameAudio.setVoiceFocusHold(false, u);
        if (u !== current) return;
        current = null;
        clearDeadline();
        if (GameAudio && GameAudio.setRadioDuck) GameAudio.setRadioDuck(false);
      };
      // CLAIMED AND DUCKED BEFORE speak(), both for the same reason: an engine
      // may end — or refuse — an utterance synchronously from inside speak().
      // Claiming after it would make the line's own end run as a stranger;
      // ducking after it would overwrite the release that end just performed and
      // leave the music down with nothing speaking until the deadline healed it.
      // Down-then-up is also simply the right order for the ear.
      current = u;
      u.onstart = () => {
        started++;
        if (u === current && p.squelchEpoch === squelchEpoch && canSpeak({ soundOn: audioOn(G), enabled: p.enabled, volume: p.volume }) && u.volume > 0
            && (!a.ctxGen || a.ctxGen() === focusGen)
            && GameAudio && GameAudio.setVoiceFocusHold) GameAudio.setVoiceFocusHold(true, u);
      };
      if (GameAudio && GameAudio.setRadioDuck) GameAudio.setRadioDuck(true);
      retireIntro();
      try {
        asked++;
        ours.add(u);
        timed("speak", () => synth.speak(u));
      } catch (e) {
        ours.delete(u);
        if (GameAudio && GameAudio.setVoiceFocusHold) GameAudio.setVoiceFocusHold(false, u);
        current = null;
        if (GameAudio && GameAudio.setRadioDuck) GameAudio.setRadioDuck(false);
        Log.info("audio", "RadioVoice speak failed");
        return false;
      }
      // Bugzilla 1522074 (open, Firefox AND Chrome): a speak() directly after a
      // cancel() is silently dropped, and resume() is the reporter's fix. We
      // take that rather than the 500 ms delay also suggested there — 500 ms is
      // a sixth of a three-second card, and a deferred utterance IS the
      // "spoken after it left the screen" failure this module prevents. The
      // preempt path is exactly a cancel-then-speak, so without this the line
      // that goes missing is the PENALTY that interrupted, not the wear report.
      // Only straight after a cancel — the one case it is for.
      if (justCancelled) { justCancelled = false; timed("resume", () => { try { synth.resume(); } catch (e) { /* nothing was paused; harmless */ } }); }
      // The hard stop, armed from the card's ACTUAL remaining life rather than a
      // second copy of showAnnounce's expression. A duplicated constant is how
      // "spoken after it left the screen" gets reintroduced by a later edit.
      if (current === u) {
        armSquelch(Object.assign({}, p, { leadMs: 0 }));   // already waited the cue
        deadline = setTimeout(stop, p.budgetMs);
      }
      return true;
    }
    /* THE ONE GESTURE iOS GIVES US — DO NOT THROW IT AWAY.
     *
     * Chrome (M71+) needs sticky activation, which the game's own first-gesture
     * listener already provides. iOS is stricter: WebKit refuses speak() from
     * anywhere but a user gesture until the engine has been primed by a speak()
     * inside one, and this function is the only place that ever happens.
     *
     * `u.volume = 0; synth.speak(u); synth.cancel();` primes nothing on
     * iPhone or iPad. CANCELLING IN THE SAME TURN DISCARDS THE
     * UTTERANCE BEFORE IT IS PROCESSED — the gesture is spent and the engine is
     * no more unlocked than before — and a MUTED utterance is not reliably
     * counted as the audible speak WebKit is looking for. Every later say()
     * happens in the race loop, outside any gesture, so every one would be
     * refused: on the platform that needs this most, nothing is EVER spoken.
     *
     * A single space carries no phonemes, so it is inaudible whatever its
     * volume; the volume only has to be non-zero to count. Nothing is cancelled
     * — the utterance ends in milliseconds by itself, and say() clears the queue
     * with its own cancel() before it speaks anyway. */
    function unlock() {
      if (!api) return;
      try { const u = new Utter(" "); u.volume = 0.01; synth.speak(u); primed = true; }
      catch (e) { /* a browser that refuses the priming utterance simply does not get primed */ }
      const ctx = audioCtx();
      if (ctx && ctx.state === "suspended" && ctx.resume) {
        try { const p = ctx.resume(); if (p && p.catch) p.catch(() => {}); } catch (e) { /* gesture spent */ }
      }
    }
    if (api && !primed && typeof document !== "undefined" && document.addEventListener) {
      const EVTS = ["pointerdown", "pointerup", "touchend", "keydown", "click"];
      const prime = (e) => {
        if (!PlatformSession.isActivation(e)) return;
        for (const t of EVTS) document.removeEventListener(t, prime, true);
        if (!primed) unlock();
      };
      for (const t of EVTS) document.addEventListener(t, prime, true);
    }
    if (typeof document !== "undefined") {
      // The card leaving the screen is the invariant, so observing it beats
      // adding a call site to every place that can hide it — the frame loop's
      // expiry AND quitToMenu's direct reset are both covered, with no further
      // js/game.js edits.
      // LITERAL ids, not a `watch(id)` helper: a dynamic getElementById is a
      // lookup no static check can verify, and tests/unit/shell-ids.test.mjs
      // ratchets how many of those the tree carries.
      const card = document.getElementById("announce");
      const pause = document.getElementById("pausemenu");
      const observe = (el, on) => {
        if (el && typeof MutationObserver === "function") new MutationObserver(on).observe(el, { attributes: true, attributeFilter: ["hidden"] });
      };
      // Only if THIS channel is speaking: synth.cancel() is global, and the card
      // expiring a few seconds into the results screen would otherwise cut the
      // announcer's wrap-up (js/audio/announcer.js wrapUp) mid-sentence.
      observe(card, () => {
        if (!card.hidden) return;
        if (current || pending != null) stop();
        else if (GameAudio && GameAudio.radioStingStop) GameAudio.radioStingStop();   // the hiss bed still goes with the card
      });
      // The paused gate in tickBody returns BEFORE announceT is decremented, so
      // a card frozen by a pause never ages out. Without this, Escape mid-line
      // leaves the voice talking over a stopped game.
      // EVERY channel here: stop() spares a spotter call mid-word on purpose (the
      // next engineer line waits it out), but a spotter clip over a pause card or
      // into a hidden tab talks over a stopped game.
      const haltAll = () => halt();
      observe(pause, () => { if (!pause.hidden) haltAll(); });
      // iOS bricks the synthesiser until reload if it is backgrounded mid-line.
      document.addEventListener("visibilitychange", () => { if (document.hidden) haltAll(); });
      try { synth.onvoiceschanged = () => { voices = voicesAny = null; }; } catch (e) { /* not every engine exposes it */ }
    }
    Log.info("audio", "RadioVoice.create enabled=" + enabled);
    /* SPEAK A SAMPLE, from the settings panel, where no race is running.
     *
     * It cannot go through say(): plan() refuses anything outside "race"/"count"
     * on purpose — the title screen's save-conflict card must not be read at
     * somebody browsing menus — and a preview is exactly that refused case. So
     * this borrows the prosody and the voice and speaks directly, which is also
     * what makes it honest: you hear the channel you are tuning, at the pitch
     * and rate you just set, not an approximation of it.
     *
     * The RATE you hear is the one you chose. In a race a long line is sped up
     * to RATE_MAX to fit its card and dropped if it still will not fit, so the
     * preview is the floor of what you get, never the ceiling.
     *
     * THE TEAM RADIO SWITCH DOES NOT GATE THIS, and it used to. That switch
     * ships OFF — it decides whether the radio talks over a RACE — so three of
     * the four TEST buttons on the settings sheet did nothing at all in the
     * shipped state, while the copy beside them promises "TEST to hear it
     * without starting a race". Nothing told the player why; the button simply
     * had no effect, which reads as broken because it is. The announcer's own
     * TEST has always worked this way, and its comment is the argument:
     * pressing play in a settings panel IS the consent. `enabled` keeps the one
     * meaning that matters — say() refuses on it, so a radio turned off stays
     * silent for the whole race, which is what a player turning it off asked
     * for. MASTER SOUND still gates this, because that switch means silence. */
    function preview(speaker, text) {
      if (!canSpeak({ soundOn: audioOn(G) })) return false;
      const sp = TONE[speaker] ? speaker : "radio";
      const t = toneFor(sp, tune);
      const level = () => volume * channelLevel(sp, tune);
      const words = speakable(text || SAMPLE[sp] || SAMPLE.radio);
      if (!words || !(level() > 0)) return false;
      if (G.announcer && G.announcer.stop) G.announcer.stop();
      stop();
      // Preview the actual engineer source. Its tuning rows select SYSTEM;
      // with RECORDED selected, TEST must not promise a different voice.
      activeKind = sp === "coach" ? "coach" : sp === "control" ? "warning" : "info";
      const system = () => {
        if (!api) return false;
        // A TEST press is the player asking for THIS sample now, from a settings
        // click, not a frame: whatever is speaking — an earlier sample, the
        // announcer's own TEST — gives way, synchronously, before the speak.
        try { synth.cancel(); } catch (e) { /* nothing queued */ }
        const u = new Utter(words);
        u.voice = voiceFor(sp);
        u.rate = t.rate; u.pitch = t.pitch; u.volume = level();
        u.onstart = () => { started++; };
        current = u;
        u.onend = u.onerror = () => { ours.delete(u); if (current === u) current = null; };
        try { asked++; ours.add(u); synth.speak(u); synth.resume(); }
        catch (e) { ours.delete(u); if (current === u) current = null; return false; }
        return true;
      };
      if (packFor(sp)) {
        const id = recordedPack(sp), gen = previewGen;
        const live = () => gen === previewGen && level() > 0 && canSpeak({ soundOn: audioOn(G) });
        const play = () => live() && speakPack({ speaker: sp, text: words, volume: level(), leadMs: 0, budgetMs: 15000 }, true);
        // #12400: a pack whose fetch failed stays `failed` for RETRY_MS and
        // load() resolves false — the TEST press then fell silent for up to
        // 30 s. The system voice speaks the sample instead, so the press is
        // never answered by nothing; with no synthesiser either, the press is
        // refused up front (falsy) so the panel can say so.
        if (pack.load && !pack.ready(id)) {
          if (!api && pack.debug && (pack.debug().voices || {})[id] === "failed") return false;
          pack.load(id).then((ready) => { if (ready) play(); else if (live()) system(); });
          return true;
        }
        return !!play();
      }
      return system();
    }

    return {
      say, stop, halt, flushDecoded, unlock, preview,
      previewGeneration: () => previewGen,
      stopPreviewIfGeneration(generation) { if (generation !== previewGen) return false; stop(); return true; },
      /** THE PRE-RACE RADIO CHECK: one engineer line over the loading flyby's
       *  grid-mine shot. The same plan() as every race line — TEAM RADIO off,
       *  master sound off, or a line that will not fit its budget all refuse it
       *  — with only the session gate lifted. No card: the loading screen owns
       *  the screen, so `life` is the time left in the shot. Returns the line's
       *  length in seconds, cue included (false if refused): the hiss bed is
       *  held for the words, not for whatever is left of the flyby. */
      sayPreRace: (msg, life, lead) => (say(msg, life, "race", lead, true) ? last.leadMs / 1000 + last.secs : false),
      /** The installed voices a channel may be given, as plain rows for a <select>. */
      voiceList: (speaker) => voicesFor(!!REMOTE_OK[speaker]).map((v) => ({ name: v.name, lang: v.lang })),
      recordedVoice, recordedPack, recordedVoices, announcerPackOn, recordedOn: packFor,
      setRecordedVoice(speaker, id) {
        if (!recordedVoices(speaker).some((v) => v.id === id)) return false;
        if (G.announcer && G.announcer.stop) G.announcer.stop();
        stop();
        if (pack) pack.stop("spotter");
        tune[speaker] = Object.assign({}, tune[speaker], { pack: id });
        if (speaker === "announcer") tune[speaker].source = "recorded";
        G.store.set("voiceTune", tune);
        // Fetch the pack this channel SPEAKS from (bella on the radio is
        // "bella-radio"), not the voice's own-channel pack (#3110).
        if (pack && (speaker === "announcer" || packOn)) pack.ensure(recordedPack(speaker));
        releaseUnused();
        return true;
      },
      /** The stored tune, or the shipped default for a channel with none. */
      tuneFor: (speaker) => Object.assign(toneFor(speaker, tune), { level: channelLevel(speaker, tune), name: (tune[speaker] && tune[speaker].name) || "" }),
      /** Patch one channel. A null patch RESETS it — see the readTune note. */
      setTune(speaker, patch) {
        if (!TONE[speaker]) return false;
        if (patch == null) delete tune[speaker];
        else tune[speaker] = Object.assign({}, tune[speaker], patch, speaker === "announcer" && ("pitch" in patch || "rate" in patch || "name" in patch) ? { source: "system" } : {});
        G.store.set("voiceTune", tune);
        return true;
      },
      setEnabled(b) { enabled = !!b; if (!enabled) stop(); else ensureVoices(); },
      pack,
      volume: (speaker) => speaker ? volume * channelLevel(speaker, tune) : volume,
      setPackOn(b) {
        if (packOn !== !!b) {
          if (G.announcer && G.announcer.stop) G.announcer.stop();
          stop();
        }
        packOn = !!b; G.store.set("radioPack", packOn); ensureVoices();
        if (!packOn) releaseUnused();
      },
      /** Fetch lap-1 recorded voices for race entry; announcer waits until race/count. */
      prepare() { armRaceLoadGate(); ensureVoices(); },
      /** SOUND came back on (AudioPanel): fetch what a muted race entry skipped. In the menu the next prepare() does it. */
      soundOn() { const ls = G.loadingScreen; if (G.state === "race" || G.state === "count" || (ls && ls.phase && ls.phase())) ensureVoices(); },
      /** Open the announcer gate early (tests / idle prefetch after lights-out). */
      releaseRaceLoadGate: clearRaceLoadGate,
      packOn: () => !!(pack && packOn),
      /** Is the radio talking, or about to (a line waiting out its cue)? The spotter asks before it keys up. */
      busy: () => !!(current || pending != null),
      // Close-range safety can cut routine chatter, never a flag, penalty or
      // pit instruction. Cancel both live speech and a line waiting for its cue.
      yieldToSpotter() {
        if (!(current || pending != null)) return true;
        if (!["info", "coach", "comm"].includes(activeKind)) return false;
        stop(); return true;
      },
      setVolume(v) {
        const was = volume;
        volume = Math.max(0, Math.min(1, +v || 0));
        // Turning it to 0 ends the line and lifts its duck (#10911 G185); stop()
        // also releases focus hold and the squelch. Once, not per slider event.
        if (!volume && was) { squelchEpoch++; stop(); }
        return volume;
      },
      available: () => true,
      debug: () => ({ available: true, enabled, voices: voicesFor(false).length, voicesAny: voicesFor(true).length, last, asked, started,
        unrecorded,
        pack: pack ? Object.assign({ on: packOn }, pack.debug()) : null,
        synth: { calls: synthStat.calls, maxMs: +synthStat.maxMs.toFixed(1), slow: synthStat.slow },
        squelch: lastSquelch && { play: lastSquelch.play, reason: lastSquelch.reason, openMs: lastSquelch.openMs,
          closeMs: lastSquelch.closeMs, atOpen: lastSquelch.atOpen, atClose: lastSquelch.atClose,
          band: lastSquelch.band, seed: lastSquelch.seed, lite: lastSquelch.lite,
          events: lastSquelch.events, fired: lastSquelch.fired, cut: lastSquelch.cut,
          pool: squelchVoices ? squelchVoices.size() : 0 } }),
    };
  }

  // hashSeed / PACK_STOP_TAIL_S, LEAD_RESERVE_S (#12605), WORDS_PER_S (read it through estimate), the squelch
  // bounds and RADIO_LO/HI (home: GameAudioRadioFx) stay module-local (#10298 m2).
  return { create, inert, plan, audioOn, canSpeak, pickChannelVoice, ladderVoice, VOICE_LADDER, spokenLang, hasVoiceFor, speakable, cardDurS, cardLifeS, PACK_VOICE, estimate, toneFor, SPEAKERS, TONE, SAMPLE, REMOTE_OK,
           PITCH_MIN, PITCH_MAX, RATE_MIN, RATE_MAX,
           ANN_CARD_PAD_S, ANN_CARD_MIN_S, RADIO_LEAD_S, CONTROL_LEAD_S,
           radioBand, squelchPlan };
})();
Object.freeze(RadioVoice);
