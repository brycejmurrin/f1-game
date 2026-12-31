"use strict";
/* VoicePack — recorded radio voice, composed from clips the way Crew Chief does
 * it: fixed phrases, driver surnames, positions, numbers and gaps are separate
 * recordings, and a line is spoken by splicing the ones it needs. A line the
 * pack cannot cover in full stays on the card in recorded race mode.
 * A settings preview can use system speech if loading fails.
 *
 * ONE PACK PER RADIO CHANNEL (RadioVoice.PACK_VOICE): the engineer, the
 * commentator, race control and the coach each have their own voice and only
 * their own lines.
 *
 * The clips are Kokoro-82M renders (Apache-2.0), made offline by
 * tools/gen/voicepack.mjs into ONE file per voice: `assets/voice/<id>.bin` is
 * the MP3 clips back to back, each a complete file, and `<id>.json` maps a key
 * to its [byteOffset, byteLength, seconds]. One fetch; each clip is decoded on
 * first use and a small cache keeps the recent ones (a decoded second is
 * ~190 KB at 48 kHz, the whole pack decoded would be ~60 MB).
 *
 * The pure half (norm, compose) is shared with the generator, so the keys the
 * tool writes are exactly the keys the game looks up.
 */
var VoicePack = (() => {
  // Author-time generator and player picker share this catalogue. `speaker` is
  // the voice's OWN channel; every voice can speak every channel (packFor), each
  // from a pack holding only that channel's words. The spotter speaks in the
  // engineer's chosen voice, from that voice's radio pack.
  const VOICES = Object.freeze({
    george: { name: "George · British", voice: "bm_george", speaker: "radio", speed: 1.12 },
    michael: { name: "Michael · American", voice: "am_michael", speaker: "radio", speed: 1.08 },
    fable: { name: "Fable · British", voice: "bm_fable", speaker: "announcer", speed: 1.12 },
    bella: { name: "Bella · American", voice: "af_bella", speaker: "announcer", speed: 1.05 },
    emma: { name: "Emma · British", voice: "bf_emma", speaker: "control", speed: 1.06 },
    heart: { name: "Heart · American", voice: "af_heart", speaker: "coach", speed: 1.02 },
  });
  // Every voice, the channel's own ones first (the shipped default heads the list).
  const choices = (speaker) => Object.entries(VOICES)
    .sort(([, a], [, b]) => (b.speaker === speaker) - (a.speaker === speaker))
    .map(([id, v]) => ({ id, name: v.name }));
  /** The pack a voice speaks `speaker` from: `<id>` on its own channel,
   *  `<id>-<speaker>` on any other (tools/gen/voicepack.mjs --speaker). */
  const packFor = (id, speaker) => (VOICES[id] ? (VOICES[id].speaker === speaker || !speaker ? id : id + "-" + speaker) : null);
  // Full utterances retain their punctuation and performance. Keep them in a
  // separate namespace so older fragment packs remain valid.
  const lineKey = (text) => "@line:" + String(text || "").toLowerCase().replace(/\s+/g, " ").trim().replace(/[.!?]+$/, "");
  const PAUSE = Object.freeze({ ".": 0.1, "!": 0.1, "?": 0.1, ",": 0.05, ";": 0.08, ":": 0.08 });
  const MAX_WORDS = 12;          // longest key the greedy matcher tries
  const CACHE_MAX = 80;          // decoded clips kept (second bound)
  // #4274 item 9: a held pack is a Blob where the browser can read a slice back (Safari 14+, Chrome 76+).
  const BLOB_OK = typeof Blob === "function" && !!Blob.prototype && typeof Blob.prototype.arrayBuffer === "function";
  const isBlob = (b) => BLOB_OK && b instanceof Blob;   // a streamed pack is a Blob from the start, any other an ArrayBuffer
  const sizeOf = (b) => (isBlob(b) ? b.size : b.byteLength);
  // DECODED SECONDS kept in TOTAL across every voice pack (perf-memory M-5, #4676):
  // 80 clips had no size cap, and an announcer clip averages ~2 s (up to 6.5 s), so
  // a voice could pin ~160 s ≈ 30 MB of PCM; a budget per voice multiplied by the
  // packs held. The oldest clip of ANY voice goes first; it re-decodes from the kept .bin.
  // ~190 KB per decoded second: 24 s ≈ 4.6 MB on a phone, 90 s ≈ 17 MB desktop.
  const CACHE_S = (typeof GLX !== "undefined" && GLX && GLX.isMobile) ? 24 : 90;
  // A composed line may run this far past the card's budget — never more than
  // radio-voice.js's module-local lead reserve, or the card hides under the last syllable.
  const SLACK_S = 0.2;
  const STALL_MS = 15000;        // a pack fetch with no progress (response, chunk, hash) for this long fails (#5886)
  const RETRY_MS = 30000;        // a failed fetch (offline, 404) is tried again after this
  const WATCHDOG_MS = 4000;      // stall limit for each cached clip decode

  /** Speakable text (RadioVoice.speakable's output) → words and pauses.
   *  A pause is punctuation FOLLOWED BY a space or the end, so "1.4" stays a word.
   *  A lap time is read the way the broadcast reads one — "1:32.4" is "1 32
   *  point 4", "1:05.3" is "1 oh 5 point 3" — so it splices from number clips
   *  instead of needing a clip per time. */
  function norm(text) {
    const out = [];
    const s = String(text == null ? "" : text).toLowerCase()
      .replace(/[—–]/g, ", ").replace(/["“”()]/g, " ");
    const re = /([.,!?;:])(?=\s|$)|[^\s.,!?;:]+(?:[.:][^\s.,!?;:]+)*/g;
    let m;
    while ((m = re.exec(s))) {
      if (m[1]) { if (out.length && typeof out[out.length - 1] === "string") out.push({ p: PAUSE[m[1]] }); continue; }
      const w = m[0].replace(/^'+|'+$/g, "");
      const t = /^(\d{1,2}):(\d\d)(?:\.(\d))?$/.exec(w);
      if (t) {
        out.push(String(+t[1]));
        if (t[2][0] === "0") out.push("oh");
        out.push(String(+t[2]));
        if (t[3] != null) out.push("point", t[3]);
      } else out.push(w);
    }
    while (out.length && typeof out[out.length - 1] !== "string") out.pop();
    return out;
  }

  /** The key for a run of words: lower case, single spaces. */
  const keyOf = (words) => words.join(" ");

  /** Greedy longest-match of `text` over the keys `has` accepts. Returns a list
   *  of { k } clips and { p } pauses, or null when any word is not covered. */
  function compose(text, has) {
    if (String(text || "").trim() && has(lineKey(text))) return [{ k: lineKey(text) }];
    const toks = norm(text);
    const seq = [];
    let i = 0;
    while (i < toks.length) {
      const t = toks[i];
      if (typeof t !== "string") { seq.push(t); i++; continue; }
      let hit = 0;
      for (let n = Math.min(MAX_WORDS, toks.length - i); n > 0 && !hit; n--) {
        const run = toks.slice(i, i + n);
        if (run.some((w) => typeof w !== "string")) continue;
        if (has(keyOf(run))) hit = n;
      }
      if (!hit) return null;
      seq.push({ k: keyOf(toks.slice(i, i + hit)) });
      i += hit;
    }
    return seq.length ? seq : null;
  }

  /** Announcer packs are ~6 MB (fable.bin): never ride the race-load network.
   *  Bare id of an announcer voice, or any `*-announcer` cross-channel pack. */
  function isAnnouncerPack(id) {
    if (!id) return false;
    if (/-announcer$/.test(id)) return true;
    return !!(VOICES[id] && VOICES[id].speaker === "announcer");
  }

  // OPUS WHEN THE DECODER SAYS SO (docs/notes/ASSET-COMPRESSION-2026-10-24.md).
  // A pack's .json may carry `opus: { container, file, binary, clips }`: the
  // same keys as self-contained Opus clips, ~40 % fewer bytes on the wire and in
  // the kept .bin than the 32 kbps MP3. Safari's decodeAudioData support for
  // Opus differs from canPlayType and by container (WebKit bugs 238546,
  // 245428), so the only test is a real decode: one 0.06 s clip per container
  // through an OfflineAudioContext (no gesture needed), once per page. Anything
  // short of a decoded buffer keeps the MP3 .bin, which every browser decodes.
  const OPUS_PROBE = Object.freeze({
    ogg: "T2dnUwACAAAAAAAAAAAAAAAAAAAAAAIotXIBE09wdXNIZWFkAQE4AYC7AAAAAABPZ2dTAAAAAAAAAAAAAAAAAAABAAAASZW+VAEuT3B1c1RhZ3MGAAAAZmZtcGVnAQAAABQAAABlbmNvZGVyPUxhdmMgbGlib3B1c09nZ1MABHgMAAAAAAAAAAAAAAIAAAB5JR4OBEU7Mh94ggG3bEck6gJGb/q2A4yBNNboXgHrG7Fe78l4GPIKsyFBzNGmn+GKm4ada4HqBJ7rQIorR1AoCdBGUwB0TbafesP0APl4oz/3rJiFA1wmClefivKNPWyFTMAT6kG2Yed3+3cUzFh1rzUSx/cLIQV4W+FGeLL14n2PtXj6aSnTy3iboxJRRQCs41GbcyG875GH/caGJGY0Sci32GDsrhkNeobIkg5fhZVJgoXdRj72lCmLeAZNpoExSNLAZ4ssddqo352sB/U6sgIJS3M97fBiZw==",
    webm: "GkXfo59ChoEBQveBAULygQRC84EIQoKEd2VibUKHgQRChYECGFOAZwEAAAAAAAKXEU2bdLpNu4tTq4QVSalmU6yBoU27i1OrhBZUrmtTrIHGTbuMU6uEElTDZ1OsggEwTbuMU6uEHFO7a1OsggKB7AEAAAAAAABZAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAVSalmoCrXsYMPQkBNgIRMYXZmV0GETGF2ZkSJiEBRAAAAAAAAFlSua+WuAQAAAAAAAFzXgQFzxYgAAAAAAAAAAZyBACK1nIN1bmSIgQCGhkFfT1BVU1aqg2MuoFa7hATEtACDgQLhkZ+BAbWIQOdwAAAAAABiZIEQY6KTT3B1c0hlYWQBATgBgLsAAAAAABJUw2fRc3POY8CLY8WIAAAAAAAAAAFnyJlFo4dFTkNPREVSRIeMTGF2YyBsaWJvcHVzZ8ihRaOIRFVSQVRJT05Eh5MwMDowMDowMC4wNjgwMDAwMDAAH0O2dUD154EAo8mBAACAeIIBt2xHJOoCRm/6tgOMgTTW6F4B6xuxXu/JeBjyCrMhQczRpp/hipuGnWuB6gSe60CKK0dQKAnQRlMAdE22n3rD9AD5o7+BABWAeKM/96yYhQNcJgpXn4ryjT1shUzAE+pBtmHnd/t3FMxYda81Esf3CyEFeFvhRniy9eJ9j7V4+mkp08ujtoEAKYB4m6MSUUUArONRm3MhvO+Rh/3GhiRmNEnIt9hg7K4ZDXqGyJIOX4WVSYKF3UY+9pQpi6CsoaOBAD0AeAZNpoExSNLAZ4ssddqo352sB/U6sgIJS3M97fBiZ3WihADN/mAcU7trkbuPs4EAt4r3gQHxggGG8IED",
    caf: "Y2FmZgABAABkZXNjAAAAAAAAACBA53AAAAAAAG9wdXMAAAAAAAAAAAAAA8AAAAABAAAAAGNoYW4AAAAAAAAADABkAAEAAAAAAAAAAGluZm8AAAAAAAAAGgAAAAFlbmNvZGVyAExhdmY2MC4xNi4xMDAAZGF0YQAAAAAAAADVAAAAAHiCAbdsRyTqAkZv+rYDjIE01uheAesbsV7vyXgY8gqzIUHM0aaf4Yqbhp1rgeoEnutAiitHUCgJ0EZTAHRNtp96w/QA+XijP/esmIUDXCYKV5+K8o09bIVMwBPqQbZh53f7dxTMWHWvNRLH9wshBXhb4UZ4svXifY+1ePppKdPLeJujElFFAKzjUZtzIbzvkYf9xoYkZjRJyLfYYOyuGQ16hsiSDl+FlUmChd1GPvaUKYt4Bk2mgTFI0sBniyx12qjfnawH9TqyAglLcz3t8GJncGFrdAAAAAAAAAAcAAAAAAAAAAQAAAAAAAAPAAAAAAAAAAAARTsyHw==",
  });
  const PROBE_MS = 2000;
  let codecProbe = null;
  let codecKnown = null;   // the probe's settled answer, read synchronously by ensure()
  /** { ogg, webm, caf }: true where this browser decodes that Opus container. */
  function codecs() {
    if (codecProbe) return codecProbe;
    // Unprefixed since Safari 14.1; an older browser keeps the MP3 packs.
    const OAC = typeof OfflineAudioContext === "function" ? OfflineAudioContext : null;
    if (!OAC || typeof atob !== "function") { codecKnown = {}; return (codecProbe = Promise.resolve(codecKnown)); }
    codecProbe = Promise.all(Object.keys(OPUS_PROBE).map((k) => new Promise((resolve) => {
      let settled = false, timer = null;
      const done = (ok) => { if (settled) return; settled = true; if (timer) clearTimeout(timer); resolve([k, ok]); };
      try {
        const bytes = Uint8Array.from(atob(OPUS_PROBE[k]), (c) => c.charCodeAt(0));
        const ctx = new OAC(1, 4800, 48000);
        timer = setTimeout(() => done(false), PROBE_MS);
        const p = ctx.decodeAudioData(bytes.buffer, (buf) => done(!!(buf && buf.length > 0)), () => done(false));
        if (p && typeof p.catch === "function") p.catch(() => done(false));
      } catch (_) { done(false); }
    }))).then((rows) => { const out = {}; for (const [k, ok] of rows) out[k] = ok; return (codecKnown = out); });
    return codecProbe;
  }

  function create(G, opts) {
    // No decoder to probe: settle the answer ({}) now, so MP3 packs keep their
    // parallel fetch. A real probe waits for an Opus pack's ensure() (#13716).
    if (typeof OfflineAudioContext !== "function" || typeof atob !== "function") codecs();
    const base = (opts && opts.base) || "assets/voice/";
    // AudioHost (#7407 item 1 c): RadioVoice passes the engine's record as a thunk (`opts.host`);
    // the clock and context generation read it, else the GameAudio global (a harness fake).
    // The clip API (decodeClip, radioVoice) stays on GameAudio, where specs observe it.
    const hostOf = opts && typeof opts.host === "function" ? opts.host : null;
    const audio = () => (hostOf && hostOf()) || GameAudio;
    const ctxGen = () => { const a = audio(); return a.ctxGen ? a.ctxGen() : 0; };
    const clock = () => audio().now();
    let tick = 0;        // LRU clock shared by every voice's clips
    const voices = {};   // id -> { state, man, bin, cache: Map, gen, failedAt }
    const wanted = new Set(); // latest keep/ensure intent, including queued tiers
    // The transmissions playing, ONE PER CHANNEL: the engineer preempting the
    // engineer is a replacement, but an engineer line must never cut a spotter
    // call mid-word (and the spotter never speaks over the engineer — it asks
    // busy() first).
    const live = {};     // channel -> { stop, end }
    let spoke = 0, missed = 0, lastSeq = null;
    // D·DP8: while race entry is downloading track/audio, announcer ensure()s
    // queue instead of fetching. Cleared when the race/count session begins.
    let raceLoad = false;
    const deferred = new Set();

    function voice(id) {
      return voices[id] || (voices[id] = { id, state: "idle", man: null, bin: null, cache: new Map(), stamp: new Map(), secs: 0 });
    }
    /** Gate announcer fetches off the race-load path. Opening flushes the queue. */
    function raceLoadGate(on) {
      raceLoad = !!on;
      if (raceLoad || !deferred.size) return;
      const ids = [...deferred];
      deferred.clear();
      for (const id of ids) if (wanted.has(id)) ensure(id);
    }
    /** Start fetching a voice. Idempotent; never throws; boot never waits on it.
     *  `now` (load() only) passes the race-load gate: a read about to play needs its pack. */
    function ensure(id, now) {
      wanted.add(id);
      const v = voice(id);
      if (v.state === "failed" && Date.now() - v.failedAt > RETRY_MS) v.state = "idle";
      if (v.state !== "idle" || typeof fetch !== "function") return v.state;
      // Graceful no-voice until the gate opens or an explicit post-load ensure.
      if (raceLoad && now !== true && isAnnouncerPack(id)) { deferred.add(id); return v.state; }
      deferred.delete(id);
      v.state = "loading";
      const controller = typeof AbortController === "function" ? new AbortController() : null;
      // #5886: a STALL timer, not a deadline. One 15 s race over manifest + 4 MB binary + hash failed every pack below
      // ~2 Mbps (and re-fetched it each RETRY_MS). Each response, streamed chunk and step re-arms STALL_MS; a link
      // that goes quiet still fails, a slow one that keeps delivering loads.
      let timer, fail;
      const timeout = new Promise((_, reject) => { fail = reject; });
      const arm = () => {
        clearTimeout(timer);
        timer = setTimeout(() => { fail(new Error("pack fetch timed out")); if (controller) { try { controller.abort(); } catch (_) { /* abort is best effort */ } } }, STALL_MS);
      };
      arm();
      const stream = async (r) => {
        const rd = r.body.getReader(), parts = [];
        let n = 0;
        for (;;) {
          const { done, value } = await rd.read();
          if (done) break;
          arm(); parts.push(value); n += value.byteLength;
        }
        // The Blob takes the chunks as they came: joining 4-8 MB by hand was one long main-thread copy on the grid (#15620 A3).
        if (BLOB_OK) return new Blob(parts);
        const out = new Uint8Array(n);
        n = 0;
        for (const c of parts) { out.set(c, n); n += c.byteLength; }
        return out.buffer;
      };
      const get = (f, t, fresh) => {
        // `fresh`: the worker serves a cached .bin cache-first (#7075), so a digest miss re-asks past it.
        const init = controller ? { signal: controller.signal } : undefined;
        try { return Promise.resolve(fetch(base + f, fresh ? Object.assign({ cache: "reload" }, init) : init))
          .then((r) => {
            if (!r.ok) throw new Error(f + " " + r.status);
            arm();
            return t === "arrayBuffer" && r.body && typeof r.body.getReader === "function" ? stream(r) : r[t]();
          }); }
        catch (e) { return Promise.reject(e); }
      };
      // These mutable URLs can come from different deploys: the worker may
      // return fresh JSON but an older cached binary on a slow/offline link.
      // Require the manifest's digest even for legacy caches; a missing voice
      // stays written instead of playing unrelated bytes at the new offsets.
      const verify = async (bin, meta) => {
        arm();   // the hash gets its own window
        if (!meta || !/^[0-9a-f]{64}$/.test(meta.sha256) || !bin || meta.bytes !== sizeOf(bin) || !sizeOf(bin)) throw new Error("voice binary integrity metadata missing or invalid");
        if (typeof crypto === "undefined" || !crypto.subtle) throw new Error("voice binary integrity verification unavailable");
        const digest = await crypto.subtle.digest("SHA-256", isBlob(bin) ? await bin.arrayBuffer() : bin);
        const hex = Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
        if (hex !== meta.sha256) throw new Error("voice binary integrity mismatch");
        return bin;
      };
      const verified = async (first, f, meta) => {
        try { return await verify(await first, meta); }
        // Re-ask past the cache only when there is a digest to revalidate against: no metadata fails the same way twice.
        catch (e) { if (!meta || !/^[0-9a-f]{64}$/.test(meta.sha256)) throw e; return verify(await get(f, "arrayBuffer", true), meta); }
      };
      // The Opus twin only where this browser decodes its container. Any failure
      // of it (fetch, digest, empty) falls back to the MP3 .bin, never to silence.
      const opusOf = (man) => {
        const o = man && man.opus;
        return o && o.clips && typeof o.file === "string" && /^[\w.-]+$/.test(o.file) &&
          Object.prototype.hasOwnProperty.call(OPUS_PROBE, o.container) ? o : null;
      };
      // A browser the probe has already ruled out (or one with no decoder to
      // probe) keeps the parallel fetch; else the .json goes first to pick its .bin.
      const known = codecKnown;
      const noOpus = !!known && !Object.keys(OPUS_PROBE).some((k) => known[k] === true);
      const mp3Early = noOpus ? get(id + ".bin", "arrayBuffer") : null;
      if (mp3Early) mp3Early.catch(() => {});   // reported through `pair` below
      // The probe (3 OfflineAudioContext decodes) runs only once a pack's .json
      // names an Opus twin (#13716): most packs are MP3-only and never pay it.
      const pair = get(id + ".json", "json")
        .then((man) => (opusOf(man) ? codecs().then((can) => [man, can]) : [man, {}]))
        .then(async ([man, can]) => {
          const o = opusOf(man);
          if (o && can[o.container] === true) {
            try {
              const bin = await verified(get(o.file, "arrayBuffer"), o.file, o.binary);
              return [Object.assign({}, man, { clips: o.clips }), bin, "opus-" + o.container];
            } catch (e) { Log.info("audio", "VoicePack " + id + " opus unavailable, using mp3: " + (e && e.message)); }
          }
          return [man, await verified(mp3Early || get(id + ".bin", "arrayBuffer"), id + ".bin", man && man.binary), "mp3"];
        });
      v.loading = Promise.race([timeout, pair])
        .then(([man, bin, fmt]) => {
          if (!man || !man.clips || !(bin && sizeOf(bin))) throw new Error("empty pack");
          // #4274 item 9: the verified pack leaves the JS heap. A Blob holds the same bytes outside it (2.5-6.6 MB
          // a pack) and decode() reads one clip's slice back; without Blob.arrayBuffer the ArrayBuffer stays.
          v.bytes = sizeOf(bin);
          v.man = man; v.bin = BLOB_OK && !isBlob(bin) ? new Blob([bin]) : bin; v.fmt = fmt; v.state = "ready";
          Log.info("audio", "VoicePack " + id + " ready: " + Object.keys(man.clips).length + " clips (" + fmt + ")");
        })
        .catch((e) => { v.state = "failed"; v.failedAt = Date.now(); Log.info("audio", "VoicePack " + id + " unavailable: " + (e && e.message)); })
        .finally(() => {
          clearTimeout(timer);
          if (!wanted.has(id) && voices[id] === v) delete voices[id];
        });
      return v.state;
    }
    /** Lap-1 radio: the engineer and spotter share one pack; it must win bandwidth
     *  over the coach on a cold cache. Announcer packs (~6 MB) are remembered but
     *  not fetched here — raceLoadGate / ensure() after lights-out (or first use
     *  once the gate is open). Each tier starts only after the previous settles.
     *  Idempotent; never throws; callers do not await it. */
    function ensureStaged(tiers) {
      if (!tiers || !tiers.length || typeof fetch !== "function") return;
      const uniq = [];
      const seen = new Set();
      for (const tier of tiers) {
        const ids = [];
        for (const id of tier || []) {
          if (!id || seen.has(id)) continue;
          seen.add(id);
          wanted.add(id);
          // Never stage-fetch announcer (~6 MB). Under the race-load gate, queue
          // for flush; otherwise first ensure()/load() after the gate opens.
          if (isAnnouncerPack(id)) { if (raceLoad) deferred.add(id); continue; }
          ids.push(id);
        }
        if (ids.length) uniq.push(ids);
      }
      if (!uniq.length) return;
      const run = async () => {
        for (const tier of uniq) {
          // A selection change can retire a queued tier before its predecessor
          // settles. Only a later explicit ensure/ensureStaged may revive it.
          const ids = tier.filter((id) => wanted.has(id) && !isAnnouncerPack(id));
          for (const id of ids) ensure(id);
          await Promise.all(ids.map((id) => (voice(id).loading || Promise.resolve())));
        }
      };
      run();
    }
    const ready = (id) => !!(voices[id] && voices[id].state === "ready");
    const hasKey = (v) => (k) => Object.prototype.hasOwnProperty.call(v.man.clips, k);

    /** The composed clip list for `text`, and its length in seconds, or null. */
    function plan(id, text) {
      if (!ready(id)) return null;
      const v = voices[id];
      const seq = compose(text, hasKey(v));
      if (!seq) return null;
      let secs = 0;
      let prevClip = false;
      for (const s of seq) {
        secs += s.k ? (+v.man.clips[s.k][2] || 0) - (prevClip ? 0.05 : 0) : s.p;
        prevClip = !!s.k;
      }
      return { seq, secs };
    }

    const clipS = (v, k) => Math.max(0, +(v.man.clips[k] || [])[2] || 0);
    function decode(v, k) {
      // Decoded buffers belong to the AudioContext that made them; a rebuilt
      // context (GameAudio.rebuildCtx) starts the cache again.
      const gen = ctxGen();
      if (v.gen !== gen) { v.cache.clear(); v.stamp.clear(); v.secs = 0; v.gen = gen; }
      const hit = v.cache.get(k);
      if (hit) { v.cache.delete(k); v.cache.set(k, hit); v.stamp.set(k, ++tick); return hit; }   // LRU touch
      const [off, len] = v.man.clips[k];
      const part = v.bin.slice(off, off + len);   // Blob or ArrayBuffer: the same byte range
      const work = BLOB_OK && typeof part.arrayBuffer === "function" ? part.arrayBuffer().then((ab) => GameAudio.decodeClip(ab)) : GameAudio.decodeClip(part);
      // A hung native decode must expire in the shared cache so a later line can retry it.
      let timer;
      const deadline = new Promise((_, reject) => { timer = setTimeout(() => reject(new Error("clip decode timed out")), WATCHDOG_MS); });
      const p = Promise.race([work, deadline]).finally(() => clearTimeout(timer));
      v.cache.set(k, p);
      v.stamp.set(k, ++tick);
      v.secs += clipS(v, k);
      p.catch(() => { if (v.cache.get(k) === p) { v.cache.delete(k); v.stamp.delete(k); v.secs -= clipS(v, k); } });
      // Oldest first across all voices, never the clip just added: a line already
      // holds its promises, so an eviction only means the next use decodes again.
      while (v.cache.size > CACHE_MAX) {   // the count bound is per voice
        const old = v.cache.keys().next().value;
        if (old === k) break;
        v.cache.delete(old); v.stamp.delete(old); v.secs -= clipS(v, old);
      }
      for (;;) {
        let total = 0, oldV = null, oldK = null, oldT = Infinity;
        for (const w of Object.values(voices)) {
          total += w.secs;
          const first = w.cache.keys().next();
          if (first.done) continue;
          const t = w.stamp.get(first.value);
          if (t < oldT) { oldT = t; oldV = w; oldK = first.value; }
        }
        if (!oldV || total <= CACHE_S || (oldV === v && oldK === k)) break;
        oldV.cache.delete(oldK); oldV.stamp.delete(oldK); oldV.secs -= clipS(oldV, oldK);
      }
      return p;
    }
    /** Drop every decoded clip (quit to menu); the .bin stays, clips re-decode on demand. */
    function flushDecoded() {
      for (const w of Object.values(voices)) { w.cache.clear(); w.stamp.clear(); w.secs = 0; }
    }

    /** Cut the transmission on `channel`, or every channel when none is named. */
    function stop(channel) {
      for (const ch of channel ? [channel] : Object.keys(live)) {
        const l = live[ch];
        if (!l) continue;
        delete live[ch];
        try { l.stop(); } catch (e) { /* already ended */ }
      }
    }
    // A rebuilt context restarts its clock near 0: an entry stamped on the old one holds an `end` that
    // reads as minutes of lead and drops the next radio line (#11006 G353). Its audio died with that context.
    function pruneStale() {
      const g = ctxGen();
      for (const ch of Object.keys(live)) if (live[ch].gen !== g) stop(ch);
    }
    /** Seconds until quiet; Infinity while decoding makes the end unknown. */
    function remaining(channel) {
      pruneStale();
      let end = 0;
      for (const ch of channel ? [channel] : Object.keys(live)) if (live[ch]) {
        if (!live[ch].h) return Infinity;
        end = Math.max(end, live[ch].end);
      }
      return end > 0 ? Math.max(0, end - clock()) : 0;
    }

    /** Speak `text` from voice `id` after `leadS`, if the pack covers all of it
     *  and it fits `budgetS`. Returns false (nothing scheduled) otherwise, so
     *  the caller can leave an unavailable line written. `onEnd` runs once, when the
     *  line finishes or is cut; optional `onStart` runs after decoded audio is scheduled. */
    function speak(id, text, o) {
      const pl = plan(id, text);
      if (!pl) { missed++; return false; }
      const opt = o || {};
      if (opt.budgetS != null && pl.secs > opt.budgetS + SLACK_S) { missed++; return false; }
      if (!GameAudio.radioVoice || !GameAudio.decodeClip) return false;
      const ch = opt.channel || "radio";
      stop(ch);
      const v = voices[id];
      const at = clock() + Math.max(0, +opt.leadS || 0);
      let ended = false;
      const done = () => { if (!ended) { ended = true; if (opt.onEnd) opt.onEnd(); } };
      const release = () => { if (live[ch] === token) delete live[ch]; done(); };
      const gen0 = ctxGen();
      const token = { stop: done, end: at + pl.secs, gen: gen0 };
      live[ch] = token;
      Promise.all(pl.seq.map((s) => (s.k ? decode(v, s.k) : s.p)))
        .then((parts) => {
          if (live[ch] !== token) return;                   // preempted while decoding
          // A context rebuilt mid-decode restarts its clock near 0: `at` is in
          // the old one and would schedule the line minutes ahead, holding the
          // channel (and the spotter) for all of it.
          if (ctxGen() !== gen0) { release(); return; }
          // A pack releaseExcept() evicted mid-decode is a voice the player left: never play it (#10912 G191).
          if (voices[id] !== v || v.state !== "ready") { release(); return; }
          if (opt.valid && !opt.valid()) { release(); return; }
          const start = Math.max(at, clock() + 0.02);
          // Decode time belongs to the original card, not a fresh budget.
          // If the whole line no longer fits, leave it written instead of
          // starting late and cutting it off in the middle of an instruction.
          if (opt.budgetS != null && start + pl.secs > at + opt.budgetS + SLACK_S) { release(); return; }
          const h = GameAudio.radioVoice(parts, start, {
            channel: ch, fx: opt.fx, volume: opt.volume == null ? 1 : opt.volume });
          if (!h) { release(); return; }
          token.h = h;
          token.stop = () => { try { h.stop(); } catch (e) { /* closed context */ } done(); };
          token.end = h.end;
          setTimeout(release, Math.max(0, (h.end - clock()) * 1000) + 30);
          if (opt.onStart != null) {
            try {
              if (typeof opt.onStart === "function") opt.onStart();
              else Log.info("audio", "VoicePack onStart ignored: observer is not a function");
            } catch (e) { Log.info("audio", "VoicePack onStart observer failed: " + (e && e.message)); }
          }
        })
        .catch(release);
      spoke++; lastSeq = pl.seq.map((s) => s.k || "|");
      return true;
    }

    /** Drop every pack not named in `keep` (its .bin and decoded clips), so a
     *  voice tried once does not stay resident all session (#3110). An unwanted
     *  pending pack drops when it settles unless kept or requested again; queued
     *  tiers check the same intent before starting their fetches. */
    function releaseExcept(keep) {
      wanted.clear();
      for (const id of keep || []) wanted.add(id);
      for (const id of Object.keys(voices)) {
        const v = voices[id];
        if (!wanted.has(id) && v.state !== "loading") delete voices[id];
      }
    }

    return {
      ensure, ensureStaged, raceLoadGate, ready, plan, speak, stop, remaining, releaseExcept, flushDecoded,
      // #10159 V1: load() is a read about to play (the flyby announcer, an audition), so it passes the race-load gate.
      load(id) { ensure(id, true); return (voice(id).loading || Promise.resolve()).then(() => ready(id)); },
      busy: (channel) => { pruneStale(); return channel ? !!live[channel] : Object.keys(live).length > 0; },
      debug: () => ({ voices: Object.fromEntries(Object.values(voices).map((v) => [v.id, v.state])), spoke, missed, last: lastSeq,
        raceLoad, deferred: [...deferred],
        formats: Object.fromEntries(Object.values(voices).filter((v) => v.fmt).map((v) => [v.id, { fmt: v.fmt, bytes: v.bin ? v.bytes | 0 : 0 }])),
        // #4274 item 9: pack bytes each voice holds IN the JS heap (0 while a Blob holds them).
        heapBytes: Object.fromEntries(Object.values(voices).filter((v) => v.bin).map((v) => [v.id, typeof v.bin.byteLength === "number" ? v.bin.byteLength : 0])),
        cache: Object.fromEntries(Object.values(voices).map((v) => [v.id, { clips: v.cache.size, secs: +v.secs.toFixed(2) }])), cacheS: CACHE_S }),
    };
  }

  // keyOf stays public: tools/gen/voicepack.mjs builds clip keys from it.
  return Object.freeze({ create, codecs, norm, compose, keyOf, lineKey, choices, packFor, VOICES });
})();
