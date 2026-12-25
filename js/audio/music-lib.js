"use strict";
/*
 * MusicLib — bring your own music. The player picks audio files off their
 * device; we keep them in this browser's storage and hand them to GameAudio as
 * extra playlist entries, so a personal soundtrack plays over the race exactly
 * like the shipped CC0 tracks. Nothing is uploaded anywhere — there is no
 * server, this game is static files on GitHub Pages.
 *
 * KEPT, NOT KEPT FOREVER. Browser storage is "best effort" unless the origin is
 * persisted: Safari deletes a site's script-writable storage (IndexedDB
 * included) after seven days of Safari use without the player interacting with
 * the site (webkit.org/blog/10218), and evicts best-effort origins under storage
 * pressure (webkit.org/blog/14403). A Home Screen web app keeps its own counter,
 * and a persisted origin is excluded from eviction — so after the first track
 * is saved, add() asks navigator.storage.persist() once (WebKit grants it on
 * heuristics such as Home Screen use; Chrome on engagement). A refusal changes
 * nothing; the files are still saved.
 *
 * WHY INDEXEDDB AND NOT localStorage. localStorage is a synchronous *string*
 * store with a ~5 MB origin budget shared with every other apex26.* key, and
 * binary put through it has to be base64'd (+33 % and a full main-thread
 * encode). One four-minute MP3 blows the whole quota. IndexedDB stores Blobs
 * natively, asynchronously, with a quota measured in a share of free disk, and
 * hands the bytes back as a Blob we can turn into an object URL that
 * js/audio/soundtrack.js streams through an <audio> element (never a full
 * decodeAudioData: MAX_BYTES bounds bytes, not PCM — see USER_DECODE_MAX_S
 * there). The rest of the game's persistence (js/core/store.js) stays on
 * localStorage — this is the one thing that cannot live there.
 *
 * THE FEATURE MUST NEVER THROW AT THE CALLER. IndexedDB is absent or poisoned
 * in private windows, locked-down browsers and old WebViews, and a write can
 * fail on quota at any moment. Every path here resolves to a result object or
 * a boolean and reports in words through #as-lib-msg; a broken store means the
 * MUSIC & SOUND panel says so and the built-in soundtrack keeps working.
 *
 * Self-initialising like js/ui/scroll-fade.js. Deliberately does NOT call
 * GameAudio.init() — the AudioContext may only start from a user gesture and
 * game.js owns that gesture.
 */
window.MusicLib = (function () {
  const MAX_BYTES = 25 * 1024 * 1024;   // ~25 MB: a long MP3, not someone's FLAC album
  const NAME_MAX = 48;                  // display only — a 200-char file name wrecks the row
  const AUDIO_EXT = /\.(mp3|m4a|aac|ogg|oga|wav|flac|opus)$/i;

  const NO_TRACKS_MSG = "Add your own audio files — they stay in this browser and join the in-game playlist.";
  const DEAD_MSG = "your browser can't store files here";

  let readyPromise = null;   // memoised init()
  let addQueue = Promise.resolve(); // serialises imports, including separate file-picker events
  let generation = 0;        // prevents an invalidated read from restoring a closed connection
  let clearEpoch = 0;        // bumped by clear(): an import queued before a CLEAR writes nothing after it
  let wired = false;
  let persistAsked = false;  // navigator.storage.persist() is asked once per page
  let usable = (() => { try { return typeof indexedDB !== "undefined" && !!indexedDB; } catch (e) { return false; } })();
  let cache = [];            // [{id, name, size, added}] — mirrors the store, for sync count()
  let stale = false;         // connection dropped: re-read before the next add/remove/list (#14979)
  const health = new Map();
  const urls = new Map();    // db id -> object URL. WE own these; remove() revokes.

  const $ = (id) => document.getElementById(id);

  // The IndexedDB connection lives in js/audio/music-db.js; this file keeps the
  // library state it reports into (`usable`, `generation`, `readyPromise`).
  const { connectionLost } = MusicDb;
  const { openDb, write, readAll } = MusicDb.create({
    onOpen: (ok) => { usable = ok; },
    // The closed DB serves none of the cached tracks: drop them from the playlist, revoke their URLs (#11550 X1-5).
    onVersionChange: () => { generation++; readyPromise = null; usable = false; stale = false; forgetAll(); render(); },
    onClose: () => { stale = true; },
  });

  // The playlist id namespace is a contract with js/audio/engine.js: user uploads
  // are "user:<db id>", shipped tracks are "builtin:<name>". Never mint or
  // remove an id outside our own prefix.
  const pid = (id) => "user:" + id;

  function audio() {
    return typeof GameAudioSignal !== "undefined" && GameAudioSignal.audio ? GameAudioSignal.audio() : null;
  }
  function call(name, arg) {
    const a = audio();
    if (!a || typeof a[name] !== "function") return null;
    try { return a[name](arg); } catch (e) { return null; }
  }

  function entryFor(rec) {
    let url = urls.get(rec.id);
    if (!url) { url = URL.createObjectURL(rec.blob); urls.set(rec.id, url); }
    return { id: pid(rec.id), name: rec.name, url };
  }

  function dropUrl(id) {
    health.delete(pid(id));
    const url = urls.get(id);
    if (!url) return;
    // A session of add/remove cycles leaks the whole blob per orphaned handle.
    try { URL.revokeObjectURL(url); } catch (e) { /* already revoked, or never a real object URL */ }
    urls.delete(id);
  }

  // removeTrack must precede the revoke: the track may be playing.
  function forgetAll() {
    for (const m of cache) { call("removeTrack", pid(m.id)); dropUrl(m.id); }
    for (const id of Array.from(urls.keys())) dropUrl(id);
    cache = [];
  }

  function mb(bytes) {
    return bytes < 1048576 ? Math.max(1, Math.round(bytes / 1024)) + " KB"
      : (bytes / 1048576).toFixed(1) + " MB";
  }

  function playbackStatus(id, status) {
    if (typeof id !== "string" || !id.startsWith("user:") || !cache.some((m) => pid(m.id) === id)) return false;
    if (status && status.state === "failed") health.set(id, { state: "failed", reason: String(status.reason || "Could not play this file.").slice(0, 180) });
    else health.delete(id);
    render(); return true;
  }
  function retry(id) {
    if (!cache.some((m) => pid(m.id) === id)) return false;
    health.delete(id); const result = call("playTrackId", id); render(); return result;
  }
  function row(meta, playingId) {
    const el = document.createElement("div");
    el.className = "music-row";
    el.dataset.id = String(meta.id);
    if (playingId && playingId === pid(meta.id)) el.classList.add("playing");

    const name = document.createElement("span");
    name.className = "music-name";
    // textContent, never innerHTML: a file name is user data and can contain
    // anything a file system allows, angle brackets included.
    name.textContent = meta.name;
    name.title = meta.name;

    const size = document.createElement("span");
    size.className = "music-size";
    size.textContent = mb(meta.size);

    const btn = (cls, glyph, label, fn) => {
      const b = document.createElement("button");
      b.type = "button"; b.className = cls; b.textContent = glyph;
      b.setAttribute("aria-label", label + " " + meta.name);
      b.onclick = () => { call("uiTick"); fn(); };
      return b;
    };
    const failure = health.get(pid(meta.id));
    if (failure) { size.textContent += " · Skipped: " + failure.reason; }
    el.append(name, size,
      btn("music-play", failure ? "RETRY" : "▶", failure ? "Retry" : "Play", () => { if (failure) retry(pid(meta.id)); else { call("playTrackId", pid(meta.id)); refresh(); } }),
      btn("music-del", "✕", "Remove", () => remove(meta.id)));
    return el;
  }

  function libraryMsg() {
    if (!usable) return DEAD_MSG;
    if (!cache.length) return NO_TRACKS_MSG;
    return cache.length + (cache.length === 1 ? " track" : " tracks") + " in your library." + (health.size ? " " + health.size + " skipped; retry the marked tracks." : "");
  }

  function render(msg) {
    const box = $("as-tracks");
    const line = $("as-lib-msg");
    if (box) {
      const playingId = call("currentTrackId");
      box.textContent = "";
      for (const m of cache) box.appendChild(row(m, playingId));
    }
    if (line) line.textContent = msg || libraryMsg();
  }

  function refresh() {
    const box = $("as-tracks");
    if (!box) return;
    const playingId = call("currentTrackId");
    box.querySelectorAll(".music-row").forEach((el) => {
      el.classList.toggle("playing", !!playingId && playingId === pid(+el.dataset.id));
    });
  }

  // Push cache entries the real GameAudio playlist is missing. LAZY_AUDIO can
  // evaluate music-lib while the title stub is still bound: stub addTracks is a
  // noop, readyPromise memoises, and a later init() would never rehydrate.
  function syncPlaylist() {
    const a = audio();
    if (!a || a._stub || typeof a.addTracks !== "function" || typeof a.tracks !== "function") return;
    const have = new Set((a.tracks() || []).map((t) => t && t.id));
    const entries = [];
    for (const m of cache) {
      const id = pid(m.id);
      if (have.has(id)) continue;
      const url = urls.get(m.id);
      if (!url) continue;
      entries.push({ id, name: m.name, url });
    }
    if (entries.length) a.addTracks(entries);
  }

  function sameTrack(a, b) {
    return a && b && a.id === b.id && a.name === b.name && a.size === b.size && (a.added || 0) === (b.added || 0);
  }

  function reconcile() {
    if (!stale) return Promise.resolve();
    const started = generation;
    return readAll().then((recs) => {
      if (started !== generation) return;
      stale = false;
      usable = true;
      recs.sort((a, b) => (a.added || 0) - (b.added || 0));
      const next = [], keep = new Set(), entries = [];
      for (const rec of recs) {
        keep.add(rec.id);
        const prev = cache.find((m) => m.id === rec.id);
        if (prev && !sameTrack(prev, rec)) { call("removeTrack", pid(prev.id)); dropUrl(prev.id); }
        try {
          if (!prev || !sameTrack(prev, rec) || !urls.has(rec.id)) entries.push(entryFor(rec));
          next.push({ id: rec.id, name: rec.name, size: rec.size, added: rec.added });
        } catch (e) {
          Log.warn("audio", "MusicLib.reconcile skipped record " + (rec && rec.id) + ": " + ((e && e.message) || e));
        }
      }
      for (const m of cache) {
        if (!keep.has(m.id)) { call("removeTrack", pid(m.id)); dropUrl(m.id); }
      }
      cache = next;
      if (entries.length) call("addTracks", entries);
      syncPlaylist();
      render();
    }).catch((e) => {
      if (started !== generation) return;
      Log.warn("audio", "MusicLib.reconcile failed: " + ((e && e.message) || e));
    });
  }

  function init() {
    if (document.readyState !== "loading") wire();
    if (readyPromise) return readyPromise.then(() => reconcile()).then(() => { syncPlaylist(); });
    Log.info("audio", "MusicLib.init");
    const started = generation;
    readyPromise = readAll().then((recs) => {
      if (started !== generation) return;
      usable = true;
      recs.sort((a, b) => (a.added || 0) - (b.added || 0));
      const entries = [];
      // One bad record (a non-Blob, a revoked handle) skips that track only;
      // letting it reach the catch below would hide the whole library.
      cache = recs.map((rec) => {
        try { entries.push(entryFor(rec)); } catch (e) {
          Log.warn("audio", "MusicLib.init skipped record " + (rec && rec.id) + ": " + ((e && e.message) || e));
          return null;
        }
        return { id: rec.id, name: rec.name, size: rec.size, added: rec.added };
      }).filter(Boolean);
      if (entries.length) call("addTracks", entries);
      syncPlaylist();
      render();
    }).catch((e) => {
      if (started !== generation) return;
      usable = false; cache = []; readyPromise = null; render();
      Log.warn("audio", "MusicLib.init failed: " + ((e && e.message) || e));
    });
    readyPromise = readyPromise.then((v) => { if (started === generation && !usable) readyPromise = null; return v; });
    return readyPromise;
  }

  // Resolves the grant (true/false) or null where the API is absent; never throws.
  function askPersist() {
    if (persistAsked) return Promise.resolve(null);
    persistAsked = true;
    try {
      const st = typeof navigator !== "undefined" && navigator.storage;
      if (!st || typeof st.persist !== "function") return Promise.resolve(null);
      return Promise.resolve(st.persist()).then((granted) => {
        if (typeof Log !== "undefined") Log.info("audio", "MY TRACKS storage persist " + (granted ? "granted" : "not granted"));
        return !!granted;
      }, () => null);
    } catch (e) { return Promise.resolve(null); }
  }

  function niceName(file) {
    const raw = String(file.name || "").replace(/\.[^.]+$/, "").replace(/[_\s]+/g, " ").trim();
    if (!raw) return "untitled";
    return raw.length > NAME_MAX ? raw.slice(0, NAME_MAX - 1).trim() + "…" : raw;
  }

  function isAudio(file) {
    const t = String(file.type || "");
    if (t) return t.indexOf("audio/") === 0;
    return AUDIO_EXT.test(String(file.name || ""));
  }

  // A failed reconnect leaves init() memoised with the tracks still cached.
  // Give the next edit a fresh connection without rebuilding the playlist.
  function prepareWrite() {
    return init().then(() => reconcile()).then(() => { if (!usable && readyPromise) return openDb(); });
  }

  function add(files) {
    const list = files ? Array.prototype.slice.call(files) : [];
    const epoch = clearEpoch;
    const added = addQueue.then(prepareWrite).then(() => {
      const out = { added: 0, skipped: 0, errors: [] };
      if (!list.length) return out;
      if (!usable) { out.skipped = list.length; out.errors.push(DEAD_MSG); render(DEAD_MSG); return out; }

      // Sequential, not Promise.all: a parallel burst of 25 MB writes is the
      // fastest way to trip quota, and the messages must name the file that
      // failed.
      let chain = Promise.resolve();
      const accepted = [];
      for (const file of list) {
        chain = chain.then(() => {
          if (epoch !== clearEpoch) { out.skipped++; return; }   // CLEAR was asked after this pick
          if (!isAudio(file)) { out.skipped++; out.errors.push(file.name + ": not an audio file — skipped"); return; }
          if (file.size > MAX_BYTES) { out.skipped++; out.errors.push(file.name + ": too large (max 25 MB)"); return; }
          const name = niceName(file);
          if (cache.some((m) => m.name === name && m.size === file.size)) { out.skipped++; return; }
          const rec = { name, type: file.type || "", size: file.size, added: Date.now(), blob: file };
          return write((store) => store.add(rec)).then((id) => {
            rec.id = id;
            cache.push({ id, name, size: rec.size, added: rec.added });
            out.added++;
            // Saved either way; a URL that will not mint skips the playlist
            // until the next init, never rejects add() (#12415).
            try { accepted.push(entryFor(rec)); } catch (e) {
              Log.warn("audio", "MusicLib.add no URL for " + id + ": " + ((e && e.message) || e));
            }
          }, (err) => {
            out.skipped++;
            const quota = err && (err.name === "QuotaExceededError" || err.name === "NS_ERROR_DOM_QUOTA_REACHED");
            out.errors.push(file.name + (quota ? ": no room left in this browser's storage"
              : connectionLost(err) || !usable ? " could not be saved: storage was disconnected. Close and reopen the app, then try again" : " could not be saved"));
          });
        });
      }
      return chain.then(() => {
        if (accepted.length) { call("addTracks", accepted); askPersist(); }
        let msg = out.added ? out.added + (out.added === 1 ? " track added" : " tracks added")
          : (out.skipped && !out.errors.length ? "already in your library" : "");
        if (out.errors.length) msg = (msg ? msg + " · " : "") + out.errors.join(" · ");
        render(epoch !== clearEpoch ? undefined : msg || undefined);
        return out;
      });
    });
    // A failed import must release the queue so the next selection can retry.
    addQueue = added.catch(() => {});
    return added;
  }

  function remove(id) {
    id = +id;
    return prepareWrite().then(() => {
      if (!usable) return false;
      return write((store) => store.delete(id)).then(() => {
        call("removeTrack", pid(id));   // must precede the revoke: it may be playing
        dropUrl(id);
        cache = cache.filter((m) => m.id !== id);
        render();
        return true;
      }, (e) => { Log.warn("audio", "music library remove failed:", e && e.message); render("could not remove that track"); return false; });
    }).catch((e) => { Log.warn("audio", "music library remove aborted:", e && e.message); return false; });
  }

  // CLEAR cancels the imports still queued (the epoch) and runs behind the one in flight, so nothing an earlier
  // pick wrote lands after it (#11550 X1-5). remove(id) needs no such filter: a queued file has no db id yet.
  function clear() {
    clearEpoch++;
    const done = addQueue.then(prepareWrite).then(() => {
      if (!usable) return;
      return write((store) => store.clear()).then(() => {
        forgetAll();
        render();
      }, (e) => { Log.warn("audio", "music library clear failed:", e && e.message); render("could not clear the library"); });
    }).catch((e) => { Log.warn("audio", "music library clear aborted:", e && e.message); });
    addQueue = done;
    return done;
  }

  function list() { return init().then(() => cache.map((m) => ({ id: m.id, name: m.name, size: m.size, added: m.added }))); }

  function wire() {
    if (wired) return;
    wired = true;
    // Guard every id: specs and tools load partial DOM, and a missing element
    // must not stop the module from being importable.
    const addBtn = $("as-add"), file = $("as-file");
    if (addBtn && file) {
      addBtn.onclick = () => { call("uiTick"); file.click(); };
      file.onchange = () => {
        const picked = file.files;
        add(picked);
        // Clearing the value is what makes re-picking the SAME file fire change
        // again — otherwise a failed add can never be retried.
        file.value = "";
      };
    }
  }

  // Lazy scripts can arrive after DOMContentLoaded but before window.load.
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", () => { wire(); init(); }, { once: true });
  } else init();

  // render stays module-local: every caller is inside this IIFE. Outside code
  // uses MusicLib.refresh / init / list / clear / add / remove / retry /
  // playbackStatus. _test holds the seams with no game caller (#13134 m3):
  // health (a row's failure state; the UI reads the same map in render),
  // count and available.
  return {
    init, list, add, remove, clear, refresh, playbackStatus, retry,
    _test: Object.freeze({
      health: (id) => health.has(id) ? Object.assign({}, health.get(id)) : null,
      count() { return cache.length; },
      available() { return usable; },
    }),
  };
})();
