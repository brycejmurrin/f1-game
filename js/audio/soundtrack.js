/* GameAudioSoundtrack: playlist, bounded decoded caches, external backends and music ducking. create(host) receives live context/master/enabled/engineRunning/sfxOk plus clamp01/now/resumeRejected; the host calls suspendMusic and resetContext at lifecycle boundaries. */
"use strict";

var GameAudioSoundtrack = (function () {
  function create(host) {
    let musicVol = 0.5;
    const MUSIC_FULL = 0.52;
    // Music: streamed CC0 tracks (assets/music/), lazy-loaded + cached
    let musicOn = false;
    let musicEnabled = true;        // separate from the master sound toggle
    let lastTrackIdx = -1;
    let musicGain = null;
    let musicSrc = null;
    let musicToken = 0;
    let actionGeneration = 0;   // public playback actions; automatic next/failover retain their owner
    const musicBuffers = {};                 // url -> decoded AudioBuffer (per ctx)
    let _decodeTail = Promise.resolve();
    const _musicLoads = {};                  // url -> in-flight fetch+decode (see playIndex)
    const _musicLoadControllers = {};        // url -> AbortController for in-flight loads
    const _bufKeys = [];                     // least recently played first (bound: MUSIC_CACHE)
    // Decoded PCM is ~90 MB per four-minute track at a 48 kHz context. Desktop
    // keeps the 2 most recent so a two-track playlist alternates without a
    // re-decode; a PHONE keeps only the playing track — the second buffer was
    // the largest single item in a phone's heap, and on a rotating playlist it
    // is hit once per full rotation. GLX loads before this file (manifest order);
    // the typeof guard is the standalone harness.
    // isMobile only, on purpose: see GameAudioSignal.lowTier.
    const IS_MOBILE = !!(typeof GLX !== "undefined" && GLX && GLX.isMobile);
    const MUSIC_CACHE = IS_MOBILE ? 1 : 2;
    // STREAMED MUSIC ON PHONES (perf-memory plan, M-4). A
    // decoded track is ~75-90 MB of PCM that a JS-heap census never sees; an
    // <audio> element routed through createMediaElementSource -> musicGain plays
    // the same file from a few hundred KB of media buffer. ONE switch:
    // DESKTOP STREAMS TOO (decision 7073 C, #7260): the bundled tracks stream on every
    // platform; decoding two ~90 MB buffers was ~150-170 MB of heap for 19 MB of mp3.
    // localStorage apex26.musicStream "0" forces the decode path (A/B, and the fallback
    // when no media element is available); anything else streams.
    function streamMusic() {
      let o = null;
      try { o = GameStore.store.raw("musicStream"); } catch (e) { /* no store yet, or storage blocked: default */ }
      return o !== "0";
    }
    // ONE element per AudioContext: createMediaElementSource binds an element to
    // one context for life, and iOS lets an element that a gesture has played
    // play its next src without another gesture (a fresh element per track would not).
    let musicEl = null, musicElNode = null, musicElUrl = null, musicStreaming = false;
    // NEXT-TRACK PRELOAD: a second element (own source node into musicGain, never played)
    // loads the next url near the end of the current track; streamTrack swaps it in so a
    // track change needs no fetch. Dropped on stop/context reset.
    const PRELOAD_LEAD_S = 20;
    let preEl = null, preNode = null, preUrl = null, preFailed = false, preBadUrl = null;
    let streamUnlockPending = null; // only a refused play owned by the current track may retry on a gesture
    // UPLOADS STREAM ON EVERY PLATFORM. music-lib.js caps an upload at 25 MB of
    // BYTES, which is not a bound on PCM: 25 MB of 64 kbps Opus is ~55 min, or
    // ~1.26 GB of Float32 at a 48 kHz stereo context, all allocated by one
    // decodeAudioData call on the main heap. A `user:` entry therefore always
    // takes streamTrack (a blob: URL, so the element reads it from memory), and
    // the A/B switch above only chooses for the shipped tracks. If streaming is
    // unavailable, an upload is decoded only when its duration — read from the
    // file's own metadata, or estimated from its size when that fails — keeps
    // the PCM to about what one shipped track costs.
    const USER_DECODE_MAX_S = 600;            // 10 min: ~230 MB of 48 kHz stereo f32
    const USER_EST_BPS = 128000 / 8;          // bytes/s for the size estimate (128 kbps)
    function probeDuration(url) {
      return new Promise((res) => {
        if (typeof Audio !== "function") { res(NaN); return; }
        let el = null, done = false, timer = 0;
        const fin = (d) => {
          if (done) return;
          done = true;
          clearTimeout(timer);
          if (el) {
            el.onloadedmetadata = el.onerror = null;
            try { el.removeAttribute("src"); el.load(); } catch (e) { /* nothing loaded: nothing to drop */ }
          }
          res(d);
        };
        timer = setTimeout(() => fin(NaN), 5000);
        try {
          el = new Audio(); el.preload = "metadata";
          el.onloadedmetadata = () => fin(+el.duration);
          el.onerror = () => fin(NaN);
          el.src = url;
        } catch (e) { fin(NaN); }
      });
    }
    // Resolves the ArrayBuffer when an upload may be decoded, rejects (and so
    // skips the track, musicLoadFailed) when it would decode to too much PCM.
    function userDecodeGate(url, ab) {
      return probeDuration(url).then((d) => {
        const secs = Number.isFinite(d) && d > 0 ? d : ab.byteLength / USER_EST_BPS;
        if (secs > USER_DECODE_MAX_S) {
          throw new Error("upload too long to decode without streaming (" + Math.round(secs / 60) + " min > " + (USER_DECODE_MAX_S / 60) + " min)");
        }
        return ab;
      });
    }
    const MENU_TRACK = "assets/music/menu.mp3";
    const PLAYLIST = [
      { id: "builtin:menu", name: "menu", url: MENU_TRACK, builtin: true },
      { id: "builtin:song2", name: "song2", url: "assets/music/song2.mp3", builtin: true },
      { id: "builtin:song3", name: "song3", url: "assets/music/song3.mp3", builtin: true },
      { id: "builtin:song4", name: "song4", url: "assets/music/song4.mp3", builtin: true },
      { id: "builtin:song5", name: "song5", url: "assets/music/song5.mp3", builtin: true },
      { id: "builtin:song6", name: "song6", url: "assets/music/song6.mp3", builtin: true },
    ];
    let musicIndex = 0;
    let radioDuck = 1;   // 0.35 while a radio line is on air (setRadioDuck)
    let source = "all";
    let backend = null;
    function ensureMusicGain() {
      if (!musicGain && host.context() && host.master()) {
        musicGain = host.context().createGain();
        // Under a line already on air too: a gain born mid-line (SOUND back on,
        // a ctx rebuild) at the full level put the music over the voice.
        musicGain.gain.value = musicVol * MUSIC_FULL * radioDuck;   // music sits under the engine
        musicGain.connect(host.master());
      }
    }

    // musicResumeBuf is the resume KEY: the decoded AudioBuffer on the decode
    // path, the url on the stream path. musicResumeAt is context.currentTime at
    // the last start (NaN while streaming or suspended, when the offset is frozen).
    let musicResumeBuf = null, musicResumeAt = NaN, musicResumeOff = 0;
    // A TRACK THAT CANNOT LOAD MOVES THE LIST ON. Only a source's onended
    // advanced the playlist, and a failed fetch/decode (an upload in a format
    // decodeAudioData refuses, a 404, offline) never made one: silence, with
    // the UI naming the dead track. Skip it; a whole list that fails stops.
    let _musicFails = 0, failureGeneration = 0;
    // True from "every eligible track failed" until something plays or music is switched: the panel's readout (#5584).
    let listFailed = false, waitingForTracks = false;
    function musicChanged() {
      if (typeof CustomEvent === "function" && typeof document !== "undefined" && document.dispatchEvent)
        document.dispatchEvent(new CustomEvent("apex:music-change"));
    }
    function trackHealth(state, reason) {
      const track = PLAYLIST[musicIndex];
      if (track && !track.builtin && typeof MusicLib !== "undefined" && MusicLib.playbackStatus) MusicLib.playbackStatus(track.id, { state, reason: reason || "" });
    }
    function musicLoadFailed(token, reason) {
      if (!musicOn || token !== musicToken) return;   // superseded: not ours to skip
      trackHealth("failed", reason || "Could not load or decode this audio file.");
      // Only automatic skips share a failure count. A manual retry can revisit
      // the same broken song before the next one has even started.
      if (failureGeneration !== actionGeneration) { failureGeneration = actionGeneration; _musicFails = 0; }
      // Capped at the ELIGIBLE count: nextTrack only cycles the selected source,
      // so a PLAYLIST.length cap re-fetched one dead upload up to that many times.
      if (++_musicFails >= Math.max(1, eligibleCount())) { _musicFails = 0; stopInternal(); listFailed = true; musicChanged(); return; }
      nextTrack(1);
    }
    // Replacement preserves the resume position; stopInternal also clears it.
    function replaceMusicSource() {
      try { if (musicSrc) { musicSrc.onended = null; musicSrc.stop(); musicSrc.disconnect(); } } catch (e) { /* stop-before-start is a documented throw; the source is being replaced regardless */ }
      stopStream(false);
    }
    function detachAndPause(el) {
      el.onended = el.onerror = el.onloadedmetadata = el.onplaying = el.onpause = el.ontimeupdate = null;
      try { el.pause(); } catch (e) { /* an element mid-teardown is silent either way */ }
    }
    function releaseEl(el) {
      if (!el) return;
      detachAndPause(el);
      try { el.removeAttribute("src"); el.load(); } catch (e) { /* nothing loaded */ }
    }
    // The spare becomes the playing element; the old one is emptied and kept as the spare.
    function swapSpare() {
      [musicEl, preEl] = [preEl, musicEl]; [musicElNode, preNode] = [preNode, musicElNode];
      preUrl = null; releaseEl(preEl);
    }
    function dropPreload() { preUrl = null; releaseEl(preEl); }
    function maybePreloadNext(el, token) {
      if (preFailed || token !== musicToken || el !== musicEl || !musicOn || backend) return;
      const d = +el.duration, t = +el.currentTime || 0;
      if (!(d > 0) || !Number.isFinite(d) || d - t > PRELOAD_LEAD_S) return;
      const i = seekEligible(musicIndex, 1), e = i >= 0 ? PLAYLIST[i] : null;
      if (!e || i === musicIndex || e.url === musicElUrl || preUrl === e.url || preBadUrl === e.url || (e.builtin && !streamMusic())) return;
      if (!preEl) {
        try {
          preEl = new Audio(); preEl.preload = "auto";
          preNode = host.context().createMediaElementSource(preEl);
          preNode.connect(musicGain);
        } catch (err) { preEl = preNode = null; preFailed = true; return; }
      }
      const pe = preEl;
      pe.onerror = () => { if (pe === preEl) { preBadUrl = preUrl; dropPreload(); } };   // a failed url is not re-requested on every timeupdate
      preUrl = e.url;
      pe.src = e.url;
    }
    function captureStreamPos() {
      // No metadata yet: the resume seek is still pending and currentTime reads 0, so the saved offset stands (#14485).
      if (musicStreaming && musicEl && musicEl.readyState !== 0) { musicResumeBuf = musicElUrl; musicResumeAt = NaN; musicResumeOff = +musicEl.currentTime || 0; }
    }
    // `release` (an explicit stop) also drops the src so the media decoder and
    // its buffered bytes go; a track change keeps the element for the next src.
    function stopStream(release) {
      streamUnlockPending = null;
      if (!musicEl) return;
      captureStreamPos();
      const el = musicEl;
      detachAndPause(el);
      if (release) {
        dropPreload();
        try { el.removeAttribute("src"); el.load(); } catch (e) { /* nothing loaded */ }
        musicElUrl = null;
      }
      musicStreaming = false;
    }
    // Same contract as the decode path: resume offset per url, ended -> next,
    // a failed load skips (musicLoadFailed). false = no element: decode instead.
    function streamTrack(url, token) {
      const ctx = host.context();
      ensureMusicGain();
      if (!musicEl) {
        try {
          musicEl = new Audio(); musicEl.preload = "auto";
          musicElNode = ctx.createMediaElementSource(musicEl);
          musicElNode.connect(musicGain);
        } catch (e) {
          Log.warn("audio", "music stream unavailable, decoding instead: " + ((e && e.message) || e));
          musicEl = musicElNode = null;
          return false;
        }
      }
      // A decoded track left by an A/B switch is dead weight. An upload streamed
      // on the decode path (desktop) is not a switch: the shipped tracks keep
      // their bounded cache for when the playlist comes back to them.
      if (streamMusic()) {
        for (const k in musicBuffers) delete musicBuffers[k];
        _bufKeys.length = 0;
      }
      // The preloaded element already holds this url: swap it in, the old one becomes the spare.
      let preloaded = false;
      if (preEl && preUrl === url) {
        swapSpare();
        preloaded = true;
      } else if (preUrl) dropPreload();
      const el = musicEl;
      const off = (musicResumeBuf === url && Number.isFinite(musicResumeOff)) ? musicResumeOff : 0;
      musicResumeBuf = url; musicResumeAt = NaN; musicResumeOff = off;
      el.onloadedmetadata = () => { if (token === musicToken && off > 0 && off < (el.duration || 0)) try { el.currentTime = off; } catch (e) { /* unseekable: from the top */ } };
      el.onplaying = () => {
        if (token !== musicToken) return;
        streamUnlockPending = null; musicStreaming = true; _musicFails = 0; listFailed = false;
        if (preBadUrl === url) preBadUrl = null;
        trackHealth("playing");
      };
      // A PAUSE THE GAME DID NOT ASK FOR (#5584): the platform paused the element while the page stayed visible.
      // Our own pause nulls this handler first (stopStream); a stale queued event from it finds the element playing
      // again, and a track's natural end is `ended`'s. Keep the position and arm the replay: the next gesture
      // (retryStreamUnlock) plays on in place, and resumeMusic no longer sees a live stream to leave alone.
      el.onpause = () => {
        if (token !== musicToken || el !== musicEl || !musicOn || !musicStreaming || !el.paused || el.ended || document.hidden) return;
        captureStreamPos();
        musicStreaming = false;
        streamUnlockPending = { token, url };
      };
      el.onended = () => { if (token === musicToken && musicOn) nextTrack(1); };
      el.ontimeupdate = () => maybePreloadNext(el, token);
      el.onerror = () => {
        if (token !== musicToken) return;
        Log.warn("audio", "music stream failed for " + url + ": media error " + ((el.error && el.error.code) || "?"));
        musicStreaming = false;
        musicLoadFailed(token, "This audio format could not be played, or the file is unavailable.");
      };
      musicElUrl = url; musicStreaming = true;
      if (!preloaded) el.src = url;
      else if (off > 0) { try { el.currentTime = off; } catch (e) { /* unseekable: from the top */ } }
      playStream(el, url, token, preloaded);
      return true;
    }
    function playStream(el, url, token, swapped) {
      const p = el.play();
      if (p && p.catch) p.catch((err) => {
        // AbortError = superseded by a pause/src swap; a load failure arrives as onerror.
        if (token !== musicToken || el !== musicEl || !musicOn || !err || err.name !== "NotAllowedError") return;
        // iOS unlocks play() per element, and no gesture ever played the spare (#16058): go back to the
        // element that was playing, which takes the new src without a tap, and stop swapping.
        if (swapped && preEl) {
          Log.warn("audio", "preloaded music element refused (" + err.name + "); playing on the previous one");
          preFailed = true;
          swapSpare();
          streamTrack(url, token);
          return;
        }
        Log.warn("audio", "music stream play refused (" + err.name + "); the next gesture retries");
        musicStreaming = false;
        streamUnlockPending = { token, url };
      });
    }
    function retryStreamUnlock() {
      const pending = streamUnlockPending;
      if (!pending || document.hidden || !host.enabled() || !musicEnabled || backend || !musicOn) return;
      if (pending.token !== musicToken || pending.url !== musicElUrl || !musicEl ||
          !PLAYLIST[musicIndex] || PLAYLIST[musicIndex].url !== pending.url) { streamUnlockPending = null; return; }
      streamUnlockPending = null; // one play attempt per refusal, preserving the existing src and position
      musicStreaming = true;
      playStream(musicEl, pending.url, pending.token);
    }
    function playMusicBuffer(buf, token) {
      if (!host.context() || !musicOn || token !== musicToken) return;  // superseded
      _musicFails = 0; listFailed = false;
      trackHealth("playing");
      ensureMusicGain();
      replaceMusicSource();
      const src = host.context().createBufferSource();
      src.buffer = buf;
      // A PLAYLIST, so no per-source loop: each track hands over to the next when
      // it ends, and the list wraps. (A single looping source could never reach
      // the second song.)
      src.loop = false;
      src.connect(musicGain);
      src.onended = function () {
        if (src !== musicSrc || token !== musicToken || !musicOn) return;
        // On a one-song playlist the next source uses this same buffer. A
        // delayed ended callback must still start the repeat at sample zero.
        musicResumeBuf = null;
        nextTrack(1);
      };
      // Resume where the same song left off: a tab-hide stops the source and
      // the return restarted it from 0:00 — every lock or app switch rewound
      // the track. The offset is kept per BUFFER so a different song starts clean.
      let off = 0;
      if (musicResumeBuf === buf && buf.duration > 0) {
        const elapsed = Number.isFinite(musicResumeAt) ? host.context().currentTime - musicResumeAt : 0;
        off = Math.max(0, elapsed + musicResumeOff) % buf.duration;
      }
      src.start(0, off);
      musicResumeBuf = buf; musicResumeAt = host.context().currentTime; musicResumeOff = off;
      musicSrc = src;
    }

    function eligible(i) {
      const e = PLAYLIST[i];
      if (!e) return false;
      return source === "all" || (source === "builtin" ? !!e.builtin : !e.builtin);
    }
    function anyEligible() {
      for (let i = 0; i < PLAYLIST.length; i++) if (eligible(i)) return true;
      return false;
    }
    function eligibleCount() {
      let n = 0;
      for (let i = 0; i < PLAYLIST.length; i++) if (eligible(i)) n++;
      return n;
    }
    function seekEligible(from, step) {
      const n = PLAYLIST.length;
      if (!n) return -1;
      const d = step < 0 ? -1 : 1;
      for (let k = 1; k <= n; k++) {
        const i = ((from + d * k) % n + n) % n;
        if (eligible(i)) return i;
      }
      return eligible(from) ? from : -1;
    }

    function nextTrack(step) {
      if (!PLAYLIST.length) return;
      const i = seekEligible(musicIndex, step || 1);
      if (i < 0) { stopInternal(); return; }
      musicIndex = i;
      playIndex(musicIndex);
    }

    /* Pick which part of the library plays. Returns the source actually applied —
       a selection with nothing in it (MY TRACKS before anything is uploaded)
       is refused rather than leaving the game silent with no explanation. */
    function setMusicSource(s) {
      const want = (s === "builtin" || s === "user") ? s : "all";
      const prev = source;
      source = want;
      if (!anyEligible()) { source = prev; return prev; }
      // AudioPanel may restore this filter after hide suspended the playlist.
      // Preserve the pending resume only while hidden with no active player.
      if (musicOn || backend || !document.hidden) ++actionGeneration;
      if (backend) return source;
      if (listFailed || waitingForTracks) {
        listFailed = waitingForTracks = false;
        if (musicEnabled && host.enabled()) resumePlaylist();
      } else if (!eligible(musicIndex)) {
        const i = seekEligible(musicIndex, 1);
        if (i >= 0) { musicIndex = i; if (musicOn) playIndex(i); }
      }
      return source;
    }
    function musicSource() { return source; }
    function sourceCounts() {
      let builtin = 0, user = 0;
      for (const e of PLAYLIST) { if (e.builtin) builtin++; else user++; }
      return { builtin, user, total: PLAYLIST.length };
    }

    // Start (or restart) at a given playlist slot, regardless of what is playing.
    function playIndex(i) {
      if (!host.context() || !musicEnabled || backend || !PLAYLIST.length) return;
      musicIndex = ((i % PLAYLIST.length) + PLAYLIST.length) % PLAYLIST.length;
      const url = PLAYLIST[musicIndex].url;
      replaceMusicSource();
      musicSrc = null;
      musicOn = true;
      waitingForTracks = listFailed = false;
      musicChanged();
      const token = ++musicToken;
      // Never wake a context the hide path suspended: onVisibility's show branch resumes it.
      if (host.context().state !== "running" && !document.hidden) { const p = host.context().resume(); if (p && p.catch) p.catch(host.resumeRejected("music")); }
      const isUser = !PLAYLIST[musicIndex].builtin;
      if ((isUser || streamMusic()) && typeof Audio === "function" && host.context().createMediaElementSource && streamTrack(url, token)) {
        cancelMusicLoads();
        return;
      }
      if (musicElUrl !== null) stopStream(true);
      cancelMusicLoads(url);
      if (musicBuffers[url]) {
        const slot = _bufKeys.indexOf(url);
        if (slot >= 0) _bufKeys.splice(slot, 1);
        _bufKeys.push(url);
        playMusicBuffer(musicBuffers[url], token);
        return;
      }
      // SONG-CHANGE SPIKE (perf-memory M-4a). The eviction below runs only once
      // the NEW decode resolves, and musicResumeBuf pins the old track too, so a
      // phone held old + new PCM (~150-170 MB) at every song change. A phone
      // keeps one track anyway: drop the others and the resume pin BEFORE the
      // fetch. (The resume offset only ever applies to the same buffer, and this
      // url is not cached, so whatever musicResumeBuf holds is another track.)
      if (MUSIC_CACHE === 1) {
        for (const k of _bufKeys) delete musicBuffers[k];
        _bufKeys.length = 0;
        musicResumeBuf = null; musicResumeAt = NaN; musicResumeOff = 0;
      }
      // ONE DECODE IN FLIGHT PER URL. musicToken suppresses stale PLAYBACK but
      // never cancelled the fetch or the decode, and decodeAudioData allocates the
      // full PCM before it resolves — two taps on NEXT put ~150 MB of decoded
      // audio in the air at once, three ~225 MB, none of it bounded by the
      // MUSIC_CACHE eviction that only runs afterwards.
      if (_musicLoads[url]) { _musicLoads[url].then((b) => { if (b) playMusicBuffer(b, token); else musicLoadFailed(token); }, () => {}); return; }
      const ctx = host.context();
      const controller = typeof AbortController === "function" ? new AbortController() : null;
      if (controller) _musicLoadControllers[url] = controller;
      const _load = fetch(url, controller ? { signal: controller.signal } : undefined)
        .then((r) => {
          if (_musicLoads[url] !== _load) return null;
          if (!r.ok) throw new Error("HTTP " + r.status + " for " + url);
          return r.arrayBuffer();
        })
        .then((ab) => (_musicLoads[url] !== _load ? null : isUser ? userDecodeGate(url, ab) : ab))
        .then((ab) => {
          const decode = _decodeTail.then(() => {
            if (_musicLoads[url] !== _load || host.context() !== ctx || !musicOn || !PLAYLIST[musicIndex] || PLAYLIST[musicIndex].url !== url) return null;
            // Callbacks and the returned promise both reject on a bad buffer.
            // Catch the promise (voice-pack.js codecs()); the wrapper's rejection
            // is what the load catch below logs before skipping the track.
            return new Promise((res, rej) => {
              const p = ctx.decodeAudioData(ab, res, rej);
              if (p && typeof p.catch === "function") p.catch(rej);
            });
          });
          _decodeTail = decode.catch(() => null);
          return decode;
        })
        .then((buf) => {
          if (!buf || _musicLoads[url] !== _load || host.context() !== ctx) return null;
          // Every track, builtin or uploaded, is cached under the same bound
          // (MUSIC_CACHE), rather than holding builtins for the life of the
          // context (five decoded songs) and re-fetching and re-decoding an
          // uploaded MP3 on EVERY repeat.
          // A phone caches only the track still wanted: a superseded load
          // resolving late must not evict the one now playing.
          if (MUSIC_CACHE > 1 || (PLAYLIST[musicIndex] && PLAYLIST[musicIndex].url === url)) {
            musicBuffers[url] = buf;
            if (_bufKeys.indexOf(url) < 0) _bufKeys.push(url);
          }
          while (_bufKeys.length > MUSIC_CACHE) delete musicBuffers[_bufKeys.shift()];
          playMusicBuffer(buf, token);
          return buf;
        })
        .catch((err) => {
          if (_musicLoads[url] !== _load) return null;
          // Music is optional and the game plays on without it. Retained rather
          // than printed: a soundtrack that never starts is otherwise invisible.
          Log.warn("audio", "music load/decode failed for " + url + ": " + ((err && err.message) || err));
          musicLoadFailed(token, "Could not fetch or decode this audio file. Try another format or retry.");
          return null;
        });
      _musicLoads[url] = _load;
      // Dropped on settle either way, so a later tap retries a failed load rather
      // than replaying its null forever.
      const settled = () => {
        if (_musicLoads[url] === _load) delete _musicLoads[url];
        if (_musicLoadControllers[url] === controller) delete _musicLoadControllers[url];
      };
      _load.then(settled, settled);
    }

    // The lazy engine and mixer setup also restore this level. Only the
    // actual slider should change another device's volume over Spotify Connect.
    function setMusicVolume(v, fromMixer = false) {
      musicVol = host.clamp01(typeof v === "number" ? v : 0.5);
      // A glide, not a `.value =` step (a click on every slider move): the same
      // tau-0.02 s setTargetAtTime engine.js glideLevel uses. Re-aiming here
      // still invalidates the duck cache, so the next setEngine re-ducks.
      // THE RADIO DUCK RIDES THE SLIDER. setEngine only re-applies it while the
      // engine runs with SFX on, and the slider lives on the settings sheet —
      // the pause menu or the title, engine stopped — beside the radio TEST
      // buttons. Dragging it during a TEST clip popped the music to full over
      // the voice for the rest of the line.
      if (musicGain && host.context()) {
        const t = host.now();
        musicGain.gain.cancelScheduledValues(t);
        musicGain.gain.setTargetAtTime(musicVol * MUSIC_FULL * radioDuck, t, 0.02);
        musicGain._apexDuckTgt = null;
      }
      if (backend) { try { backend.setVolume(musicVol, fromMixer); } catch (e) { /* a broken backend must not take the audio down */ } }
      return musicVol;
    }
    function skipTrack() {
      if (!musicEnabled) return null;
      ++actionGeneration;
      if (backend) { try { return backend.skip(); } catch (e) { return null; } }
      if (!host.context()) return null;
      nextTrack(1);
      return trackName();
    }
    function prevTrack() {
      if (!musicEnabled) return null;
      ++actionGeneration;
      if (backend) {
        try { return backend.prev ? backend.prev() : backend.name(); } catch (e) { return null; }
      }
      if (!host.context()) return null;
      nextTrack(-1);
      return trackName();
    }
    function trackName() {
      if (backend) { try { return backend.name(); } catch (e) { return null; } }
      const e = PLAYLIST[musicIndex];
      return e ? e.name : "";
    }

    /* ------- playlist management (used by MusicLib for uploaded files) -------
       Uploaded tracks arrive as { id, name, url } with url an object URL owned by
       the caller — WE NEVER REVOKE IT, because the same blob may be re-added and
       the owner needs to decide when it dies. */
    function tracks() {
      return PLAYLIST.map((e) => ({ id: e.id, name: e.name, builtin: !!e.builtin }));
    }
    function indexOfId(id) {
      for (let i = 0; i < PLAYLIST.length; i++) if (PLAYLIST[i].id === id) return i;
      return -1;
    }
    function addTracks(list) {
      if (!list || !list.length) return 0;
      let n = 0;
      for (const t of list) {
        if (!t || !t.id || !t.url || indexOfId(t.id) >= 0) continue;
        PLAYLIST.push({ id: t.id, name: t.name || "track", url: t.url, builtin: false });
        n++;
      }
      if (n && waitingForTracks && musicEnabled && host.enabled()) resumePlaylist();
      if (n) musicChanged();
      return n;
    }
    function removeTrack(id) {
      const i = indexOfId(id);
      if (i < 0) return false;
      ++actionGeneration;
      const wasPlaying = musicOn && i === musicIndex;
      delete musicBuffers[PLAYLIST[i].url];
      const k = _bufKeys.indexOf(PLAYLIST[i].url);   // …and its LRU slot, or it starves a live buffer
      if (k >= 0) _bufKeys.splice(k, 1);
      if (preUrl === PLAYLIST[i].url) dropPreload();   // its blob URL is about to be revoked (#11006 G358)
      PLAYLIST.splice(i, 1);
      if (i < musicIndex) musicIndex--;
      if (!PLAYLIST.length) { stopInternal(); musicIndex = 0; return true; }
      musicIndex = ((musicIndex % PLAYLIST.length) + PLAYLIST.length) % PLAYLIST.length;
      // The next track the SOURCE allows (MY TRACKS stays MY TRACKS); none left: stop.
      if (wasPlaying) resumePlaylist();
      musicChanged();
      return true;
    }
    function playTrackId(id) {
      const i = indexOfId(id);
      if (i < 0 || backend || !musicEnabled || !host.enabled()) return false;
      ++actionGeneration;
      playIndex(i);
      return musicOn;
    }
    function currentTrackId() {
      if (!musicOn || backend) return null;
      const e = PLAYLIST[musicIndex];
      return e ? e.id : null;
    }

    /* ------- external music backend (Spotify) -------
       Installing one silences the built-in playlist and routes every music call
       to the backend; removing it hands the soundtrack back, resuming where the
       built-in playlist left off rather than restarting from track one. */
    function setMusicBackend(b) {
      if (b === backend) return;
      ++actionGeneration;
      if (backend) {
        try { const p = backend.stop(); if (p && p.catch) p.catch(() => {}); }
        catch (e) { /* replacing a failed backend must still restore the soundtrack */ }
      }
      backend = b || null;
      listFailed = false;
      if (backend) {
        stopInternal();
        try {
          backend.setVolume(musicVol);
          if (musicEnabled && host.enabled()) backend.start();
        } catch (e) { /* a broken backend must not take the audio down */ }
      } else if (musicEnabled && host.enabled() && host.context()) {
        resumePlaylist();
      }
    }
    function musicBackend() { return backend; }

    function setMusicEnabled(b, autoStart = true) {
      ++actionGeneration;
      musicEnabled = !!b; listFailed = false;
      if (!musicEnabled) stopMusic();
      else if (autoStart && (host.context() || backend)) startMusic(lastTrackIdx);
    }

    function startMusic(trackIdx) {
      if (musicEnabled) ++actionGeneration;
      resumeMusic(trackIdx);
    }
    // Context/visibility recovery reuses the owner rather than pretending to
    // be a new manual selection. An explicit stop invalidates pending resumes.
    function resumeMusic(trackIdx) {
      const idx = (typeof trackIdx === "number") ? trackIdx : 0;
      lastTrackIdx = idx;
      if (!musicEnabled) return;
      // Delegated: the backend owns play/pause, and needs no AudioContext.
      if (backend) { try { backend.start(); } catch (e) { /* a broken backend must not take the audio down */ } return; }
      if (!host.context()) return;                    // remember the track but stay silent if music is off
      // The menu and the race share one playlist, so a state change must NOT
      // interrupt it — going to the grid must not restart the track from zero.
      // Whatever is playing keeps playing; we only start something if silent.
      if (musicOn && (musicSrc || musicStreaming)) return;
      resumePlaylist();
    }

    // Every start that is not a track pick comes through here. A hidden tab starts nothing: the
    // start is owed to the show (takeOwed), unless a later public action moved the generation (#16312).
    let owedGeneration = null;
    function takeOwed() {
      const owed = owedGeneration !== null && owedGeneration === actionGeneration && host.enabled();
      owedGeneration = null;
      return owed;
    }
    function resumePlaylist() {
      if (document.hidden) { owedGeneration = actionGeneration; return; }
      const i = eligible(musicIndex) ? musicIndex : seekEligible(musicIndex, 1);
      if (i < 0) { stopInternal(); waitingForTracks = true; } else playIndex(i);
    }

    function cancelMusicLoads(keepUrl) {
      for (const url in _musicLoadControllers) {
        if (url === keepUrl) continue;
        try { _musicLoadControllers[url].abort(); } catch (e) { /* already settled */ }
        delete _musicLoadControllers[url];
      }
      // Clearing logical ownership also handles an unavailable AbortController
      // or a response/decode that ignores abort and settles after a restart.
      for (const url in _musicLoads) {
        if (url !== keepUrl) delete _musicLoads[url];
      }
    }
    function stopInternal() {
      musicOn = waitingForTracks = listFailed = false;
      musicToken++;                                // cancel any in-flight load
      cancelMusicLoads();
      // stop() and disconnect() get their OWN try each. Sharing one meant a throw
      // from stop() (stop-before-start is the documented case) skipped the
      // disconnect, stranding a BufferSource that keeps rendering AND pins its
      // 71-83 MB buffer — the same shape as the two stranded GainNodes.
      try { if (musicSrc) { musicSrc.onended = null; musicSrc.stop(); } } catch (e) { /* stop-before-start is the documented case */ }
      try { if (musicSrc) musicSrc.disconnect(); } catch (e) { /* Already detached, or the ctx closed under it: unreachable either way, and musicSrc is nulled below. */ }
      musicSrc = null;
      stopStream(true);
      // THE RESUME BUFFER IS A WHOLE DECODED TRACK — 71-83 MB at a 48 kHz context,
      // measured from the shipped MP3 frame headers. It was never nulled anywhere:
      // not here, not in stopMusic/setMusicEnabled, and not in rebuildCtx, which
      // clears every OTHER ctx-bound cache by name. So MUSIC OFF freed nothing.
      // Dropping the offset with it is correct: music that was stopped resumes
      // from the top, and the offset only means anything while a track is live.
      musicResumeBuf = null; musicResumeAt = NaN; musicResumeOff = 0;
    }

    function stopMusic() {
      ++actionGeneration;
      stopPlayback();
    }
    function stopPlayback() {
      stopInternal();
      if (backend) { try { backend.stop(); } catch (e) { /* a broken backend must not take the audio down */ } }
    }

    function setRadioDuck(on) {
      const want = on ? 0.35 : 1;
      if (want === radioDuck) return radioDuck;
      radioDuck = want;
      if (musicGain) musicGain._apexDuckTgt = null;   // invalidate the equality cache so the ramp re-aims
      // setEngine applies the duck, and it is not running with the engine off
      // (the pre-race check, after the flag) or SOUND EFFECTS off.
      if (musicGain && host.context() && (!host.engineRunning() || !host.sfxOk())) musicGain.gain.setTargetAtTime(musicVol * MUSIC_FULL * radioDuck, host.now(), 0.15);
      return radioDuck;
    }

    // Hide preserves the clock position; an explicit stop drops it.
    function suspendMusic() {
      captureStreamPos();
      const ctx = host.context();
      if (ctx && musicSrc && Number.isFinite(musicResumeAt)) {
        // A context can keep advancing if background suspension is delayed or refused.
        musicResumeOff = Math.max(0, musicResumeOff + ctx.currentTime - musicResumeAt);
        musicResumeAt = NaN;
      }
      const hidBuf = musicResumeBuf, hidAt = musicResumeAt, hidOff = musicResumeOff;
      if (musicOn) stopPlayback();
      musicResumeBuf = hidBuf; musicResumeAt = hidAt; musicResumeOff = hidOff;
    }
    function resetContext() {
      cancelMusicLoads();
      _decodeTail = Promise.resolve();
      stopStream(true);
      try { if (musicElNode) musicElNode.disconnect(); } catch (e) { /* the old context is closing */ }
      dropPreload();
      try { if (preNode) preNode.disconnect(); } catch (e) { /* the old context is closing */ }
      preEl = preNode = preUrl = preBadUrl = null; preFailed = false;
      musicEl = musicElNode = musicElUrl = null;   // bound to the dead context
      musicGain = null;
      for (const k in musicBuffers) delete musicBuffers[k];
      _bufKeys.length = 0;
      // A decoded buffer belongs to the closed context and must be released.
      // A streamed track stores only its URL and playback offset; keep those
      // through rebuild so the new media element can seek to the same place.
      if (typeof musicResumeBuf !== "string") {
        musicResumeBuf = null; musicResumeAt = NaN; musicResumeOff = 0;
      }
    }
    function releaseEngineDuck(t, useRadio) {
      if (!musicGain) return;
      musicGain.gain.setTargetAtTime(musicVol * MUSIC_FULL * (useRadio ? radioDuck : 1), t, 0.3);
      musicGain._apexDuckTgt = null;
    }
    function duckForEngine(rev, t) {
      const duckTgt = musicVol * MUSIC_FULL * (1 - 0.25 * rev) * radioDuck;
      if (musicGain && !(Math.abs((musicGain._apexDuckTgt ?? -1) - duckTgt) < 0.005)) {
        musicGain.gain.setTargetAtTime(duckTgt, t, 0.25);
        musicGain._apexDuckTgt = duckTgt;
      }
    }
    return {
      musicPlaybackGeneration: () => actionGeneration,
      stopMusicIfGeneration(generation) { if (generation !== actionGeneration) return false; stopMusic(); return true; },
      startMusic, stopMusic, setMusicEnabled, skipTrack, prevTrack, trackName, tracks, addTracks, removeTrack, playTrackId, currentTrackId, setMusicBackend, musicBackend, setMusicSource, musicSource, sourceCounts, setMusicVolume, setRadioDuck,
      suspendMusic, resumeMusic, takeOwed, resetContext, releaseEngineDuck, duckForEngine, retryStreamUnlock,
      // streaming stays create-local (musicStreaming); no soundtrack.streaming reader.
      isPlaying: () => musicOn,
      // listFailed: nothing could play. streamUnlockPending: music is on but the element waits on a gesture (#14649).
      musicStalled: () => listFailed || !!streamUnlockPending,
      lastTrack: () => lastTrackIdx, volume: () => musicVol,
    };
  }
  return { create };
})();
Object.freeze(GameAudioSoundtrack);
