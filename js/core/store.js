/* Apex 26 — persistence for js/game.js: the cached localStorage wrapper (`store`, all keys prefixed "apex26.", plus the uncached raw-string lane the settings panels persist through), the per-track time-trial leaderboard, season-point… */
const GameStore = (function () {
  "use strict";

  // JSON.parse turns an oversized numeric literal ("8"×N, "1e309") into
  // Infinity without throwing. That is player-shaped disk data — a hand edit
  // or a truncated write — and returning it into Career money / season points
  // is the same class of bug as treating a stored string as a promise. Refuse
  // non-finite top-level numbers the same way a SyntaxError is refused.
  function parseStored(raw, label) {
    const nonFinite = (val) => {
      if (typeof val === "number" && !Number.isFinite(val)) throw new Error("non-finite number" + (label ? " in " + label : ""));
      return val;
    };
    return nonFinite(JSON.parse(raw, (_key, val) => nonFinite(val)));
  }

  // full key -> { name, k, lane, v } of its last failed write: the error name
  // for store.writeFailed(), and the value itself so retryFailed() can write it
  // again once storage has room (a name alone could only be reported, never healed).
  const _writeFails = new Map();
  const errName = (e) => (e && e.name) || "Error";
  const _rawOverrides = new Map();   // failed raw sets, or null tombstones, usable this session
  // Mirror restores disk refused, served from _cache: exported like refused writes (#8167).
  const _restoredSession = new Set();
  // Keys whose raw getItem threw (private mode / blocked storage). Same contract as
  // get()'s remembered miss: XROpts.xrInput and PerfGov read the raw lane every
  // frame, and re-throwing + Log.info 60×/s flooded the diag buffer the JSON
  // lane already stopped flooding.
  const _rawReadFail = new Set();

  // A shipped default is shared data: handing out the object itself let a
  // caller that edits what get() returned (the garage sheet mutates its parts
  // build in place) rewrite the default for every later read and for RESET.
  const cloneDef = (v) => (v !== null && typeof v === "object" ? JSON.parse(JSON.stringify(v)) : v);
  function diskGet(key) {
    return localStorage.getItem(key);
  }

  const store = {
    _cache: new Map(),   // full-key -> parsed value; kills per-frame getItem + JSON.parse in the render loop
    _keyRev: new Map(),  // full-key -> writes observed in this document (local or foreign)
    _clearRev: 0,        // storage.clear() invalidates every key without naming one
    _listeners: new Set(),
    rev: 0,              // bumped on every set — memo caches key off this to self-invalidate
    rawRev: 0,           // bumped on every rawSet / rawDel — the raw lane's twin of `rev` for a memo over raw()
    broken: null,
    // `d` is the CALL-SITE default; js/data/settings-defaults.js outranks it when
    // it names this key, so a shipped default lives in one file instead of in
    // whichever module happened to read the key first. Garage keys
    // (parts./livery./setup./team/driver/…) fall through to
    // js/data/garage-defaults.js the same way — a player's stored value still
    // wins; only a miss reads the shipped garage. Opt-in per key, and
    // guarded on typeof so store.js still loads alone in a unit test.
    _def(k, d) {
      if (typeof SettingsDefaults !== "undefined" && SettingsDefaults.has(k)) return cloneDef(SettingsDefaults.get(k));
      if (typeof GarageDefaults !== "undefined" && GarageDefaults.has(k)) return cloneDef(GarageDefaults.get(k));
      return d;
    },
    // A lap from another tab may already be on disk while its storage event waits.
    // A refused write or mirror restore can still be newer than anything on disk.
    refreshLaps(k) {
      const key = fullKey(k);
      if (!this._cache.has(key) || _writeFails.has(key) || _restoredSession.has(key)) return;
      try {
        const raw = diskGet(key);
        this._cache.set(key, raw === null ? undefined : parseStored(raw, key));
      } catch (_) { /* retain the last readable laps */ }
    },
    get(k, d) {
      const key = fullKey(k);
      let v = this._cache.get(key);
      if (v === undefined && !this._cache.has(key)) {
        let raw;
        try {
          raw = diskGet(key);
        } catch (e) {
          // A read that THROWS is storage being unavailable (same conditions as
          // set()): the default is the right answer, but say so once, because
          // "your settings reset themselves" is otherwise reported as a game bug
          // with nothing in the console to go on.
          noteBroken(e, "read " + k);
          // Remember the miss: with storage BLOCKED every read throws, and a key
          // read per frame (spotter) re-threw and re-logged 60 times a second,
          // flooding the log buffer __apex.diag reads. Served from memory now.
          this._cache.set(key, undefined);
          return this._def(k, d);
        }
        try { v = raw === null ? undefined : parseStored(raw, k); } catch (e) {
          // A CORRUPT VALUE IS ONE KEY, NOT BROKEN STORAGE. Flagging `broken`
          // here raised the SESSION ONLY banner on every boot while every write
          // still succeeded, and the bad bytes stayed on disk to do it again.
          // Drop that one key (a mirrored career/season key then comes back
          // from IndexedDB at boot) and serve the default.
          dropCorrupt(key, k, raw, e);
          this._cache.set(key, undefined);
          return this._def(k, d);
        }
        this._cache.set(key, v);
      }
      // Stored null under an object/array default is a miss (W34: the garage threw); a null default keeps null.
      if (v === null && d !== null && typeof d === "object") return this._def(k, d);
      return v === undefined ? this._def(k, d) : v;
    },
    // What the PLAYER stored (or set this session), with no shipped default and
    // no call-site fallback: undefined when the key was never written. A "never
    // seeded" sentinel cannot use get() once a default ships for its key.
    getStored(k) {
      const key = fullKey(k);
      if (!this._cache.has(key)) this.get(k);   // fills the cache through the one read/corrupt-key path
      return this._cache.get(key);
    },
    // Whether the JSON key exists on disk (not session cache). Steering seeds use
    // this when a shipped default made get() negative-cache a miss.
    hasOnDisk(k) {
      try { return diskGet(fullKey(k)) !== null; }
      catch (_) { return false; }
    },
    // THE CACHE IS WRITTEN EVEN WHEN THE DISK WRITE FAILS, AND THAT IS DELIBERATE —
    // but it must not be silent. Safari on iOS sets the localStorage quota to ZERO
    // in Private Browsing, so setItem throws on the very first write while _cache
    // answers every get() with the right value: a whole career runs perfectly and
    // is gone on reload, with no way for the player to know it was never saved.
    //
    // Still caching on failure is correct: dropping the value would break the
    // SESSION as well as the save, which is strictly worse. `broken` is the
    // record, Log carries it once, and
    // __apex.persistState() exposes it so the failure is testable rather than
    // inferred from a player's reload.
    set(k, v, options) {
      return this.write(k, v, options).durable;
    },
    // Structured companion to set(). New domain save boundaries use this so a
    // write failure cannot be collapsed into an ignored boolean. `ok` describes
    // whether the requested value remains usable in this session; `durable`
    // describes whether it will survive a reload. The cache write below makes
    // ok:true even when durable:false, by design. Automatic load-time repairs
    // pass {migration:true}; only those yield to an outstanding mirror restore.
    // Explicit confirmations can require durable acceptance. A refused write
    // then leaves prior session/retry/mirror ownership intact, rather than
    // committing a change the domain has already reported as rejected.
    //
    // `undefined` REMOVES THE KEY. JSON.stringify(undefined) is undefined and
    // setItem coerced it to the string "undefined" — unparseable at the next
    // boot. Removal is what a get() of that key then answered anyway (the
    // default), and it is what the mirror below already did with it.
    write(k, v, options) {
      const ownership = careerWriteStatus(k);
      if (!ownership.ok) return ownership;
      // A top-level NaN/±Infinity stringifies as null: the session would read NaN and the next boot null.
      // Refuse it before anything is noted or cached, as parseStored refuses it on read (#12404 S2).
      if (typeof v === "number" && !Number.isFinite(v)) return { ok: false, durable: false, reason: "non-finite" };
      schemaNoteWrite(k, "json", v);
      const key = fullKey(k);
      const requireDurable = options && options.requireDurable === true;
      // STRINGIFY ONCE, BEFORE ANYTHING IS TOUCHED. It ran twice (inside the try
      // and again for the mirror), so a BigInt or cyclic value threw out of
      // write() AFTER the cache and `rev` had moved: the session answered with a
      // value that could never be saved and the caller got an exception instead
      // of a result. A value that cannot be serialised is refused whole: no
      // cache, no rev, no mirror op (a null mirror json is read as a DELETE, so
      // queueing it would tombstone a key that still holds its old value).
      // Nor is it queued for SAVE RETRY (#7889): the same value fails the same
      // way on every retry, so the banner could never clear.
      // options.json: the caller's JSON.stringify(v) (#13723).
      let json;
      try { json = v === undefined ? undefined : options && options.json || JSON.stringify(v); }
      catch (e) { noteBroken(e, "write " + k); return { ok: false, durable: false, reason: this.broken || errName(e) }; }
      // JSON.stringify returns undefined for a top-level function or Symbol.
      // That is different from an explicit undefined, whose public contract is
      // to remove the key. Refuse the unsupported value before touching either
      // disk or cache; treating it as a delete silently discarded the old save.
      if (v !== undefined && json === undefined) {
        const e = new TypeError("value is not JSON-serializable");
        noteBroken(e, "write " + k); return { ok: false, durable: false, reason: this.broken || e.name };
      }
      let durable = true;
      let beforeDisk;
      if (options && options.migration && mirrorKey(key)) {
        try { beforeDisk = localStorage.getItem(key); } catch (_) { /* unavailable */ }
      }
      try {
        // The legacy line-speed flag and the predictive slider shared one key. Under quota
        // pressure a smaller notch could fit even while copying the flag to its own key fails.
        // Keep the notch in the normal session/retry queue until the flag has reached disk.
        const pendingCue = k === "brakeCue" && _writeFails.get("apex26.lineBrakeCue");
        if (pendingCue && ['"on"', '"off"'].includes(localStorage.getItem(key))) {
          throw Object.assign(new Error("Line-speed cue migration is pending"), { name: pendingCue.name });
        }
        if (json === undefined) localStorage.removeItem(key);
        else setRoomy(key, json);
        _writeFails.delete(key); _restoredSession.delete(key);
      } catch (e) {
        noteBroken(e, "write " + k);
        if (requireDurable) return { ok: false, durable: false, reason: this.broken || errName(e) };
        durable = false;
        _writeFails.set(key, { name: errName(e), k, lane: "json", v });
      }
      _rawOverrides.delete(key);
      this._cache.set(key, v);
      this._keyRev.set(key, (this._keyRev.get(key) || 0) + 1);
      this.rev++;
      // Mirrored even when the disk write failed: a quota-refused career save
      // is exactly the write the durable copy exists for.
      if (mirrorKey(key)) mirrorQueue(key, v === null || json === undefined ? null : json, durable,
        options && options.migration ? { ...options, beforeDisk } : options, durable ? json ?? null : undefined);
      const result = { ok: true, durable, reason: durable ? null : (this.broken || "Error") };
      this._notify({ key: k, durable, reason: result.reason, local: true });
      return result;
    },
    // The name of a failed WRITE whose key has not since been written durably,
    // or null. A corrupt read or a blocked read sets `broken` but is not this:
    // the save banner asks "will what I just saved survive a reload?".
    writeFailed() {
      const f = _writeFails.values().next().value;
      return f ? f.name : null;
    },
    // Write every failed key again (SAVE RETRY): a quota outage can refuse the
    // garage, settings and leaderboard keys as well as the career save, and a
    // banner that says SAVE RESTORED must mean all of them landed. Returns the
    // combined write() shape; durable is false while any key is still refused.
    retryFailed() {
      let durable = true, reason = null, retried = 0;
      const failOrder = (f) => (f.k === "lineBrakeCue" ? 0 : f.k === "brakeCue" ? 1 : 2);
      const snap = () => [..._writeFails.values()].sort((a, z) => failOrder(a) - failOrder(z) || 0);
      for (let pass = snap(); pass.length; pass = snap()) {
        let progressed = false;
        for (const f of pass) {
          if (!_writeFails.has(fullKey(f.k))) continue;
          retried++;
          const r = f.lane === "raw"
            ? { durable: f.op === "delete" ? this.rawDel(f.k) : this.rawSet(f.k, f.v), reason: this.broken || f.name }
            : this.write(f.k, f.v);
          if (!r.durable) { durable = false; reason = reason || r.reason; }
          else progressed = true;
        }
        if (!progressed) break;
      }
      return { ok: true, durable, reason, retried };
    },
    failedKeys() {
      return [..._writeFails.values()].map((f) => ({ key: shortKey(f.k), lane: f.lane, reason: f.name }));
    },
    // Cached JSON keys newer than disk: refused writes plus cache-only mirror restores (#8167).
    sessionKeys() {
      const keys = new Set(_restoredSession);
      for (const f of _writeFails.values()) if (f.lane === "json") keys.add(fullKey(f.k));
      return [...keys].filter((k) => this._cache.has(k)).map(shortKey);
    },
    keyRevision(k) {
      return this._clearRev + ":" + (this._keyRev.get(fullKey(k)) || 0);
    },
    // THE RAW STRING LANE: bare "1"/"0" flags and ids (settings panels, perf
    // sentinel, Spotify) under the same "apex26." prefix, but NOT the JSON
    // cache: a raw read hits the disk every call, so another tab's write is
    // seen at once, and the disk form stays the legacy bare string. A failed
    // raw write is recorded and notified (the NOT SAVING banner) like a JSON one.
    raw(k, options) {
      // null means NEVER SET on this lane, and several call sites read that as
      // meaningful — so a shipped default is substituted only for a key
      // js/data/settings-defaults.js actually names. Everything else still
      // answers null exactly as before.
      const short = shortKey(k), key = fullKey(k);
      const def = () => (!options?.storedOnly && typeof SettingsDefaults !== "undefined" && SettingsDefaults.has(short)) ? SettingsDefaults.get(short) : null;
      if (_rawOverrides.has(key)) { const v = _rawOverrides.get(key); return v === null ? def() : v; }
      if (_rawReadFail.has(key)) return def();
      try { const v = localStorage.getItem(key); return v === null ? def() : v; }
      catch (e) {
        noteBroken(e, "read " + k);
        _rawReadFail.add(key);
        return def();
      }
    },
    rawSet(k, v, quiet) {
      if (!careerWriteStatus(k).ok) return false;
      schemaNoteWrite(k, "raw");
      const key = fullKey(k);
      this._cache.delete(key);   // a key lives in one lane; if one ever strays, the disk wins
      this.rawRev++;
      v = String(v);
      this._keyRev.set(key, (this._keyRev.get(key) || 0) + 1);
      try { setRoomy(key, v); _writeFails.delete(key); _rawOverrides.delete(key); _rawReadFail.delete(key); return true; }
      catch (e) {
        noteBroken(e, "write " + k);
        if (quiet) return false;   // cosmetic write: no override, failed key, or NOT SAVING (#14979)
        _rawOverrides.set(key, v); _writeFails.set(key, { name: errName(e), k, lane: "raw", op: "set", v }); this._notifyRawFail(k, e); return false;
      }
    },
    rawDel(k) {
      if (!careerWriteStatus(k).ok) return false;
      const key = fullKey(k);
      this._cache.delete(key);
      this.rawRev++;
      this._keyRev.set(key, (this._keyRev.get(key) || 0) + 1);
      try { localStorage.removeItem(key); _writeFails.delete(key); _rawOverrides.delete(key); _rawReadFail.delete(key); return true; }
      catch (e) { noteBroken(e, "remove " + k); _rawOverrides.set(key, null); _writeFails.set(key, { name: errName(e), k, lane: "raw", op: "delete" }); this._notifyRawFail(k, e); return false; }
    },
    subscribe(fn) {
      if (typeof fn !== "function") return () => {};
      this._listeners.add(fn);
      return () => { this._listeners.delete(fn); };
    },
    _notifyRawFail(k, e) {   // stop re-entry loops
      if (this._rawFailing) return;
      this._rawFailing = true;
      try { this._notify({ key: k, durable: false, reason: this.broken || errName(e), local: true, raw: true }); }
      finally { this._rawFailing = false; }
    },
    batch(fn) {   // #7924 m2: sync fn only; hold changes, replay the last per key in write order, then one {batch, batchKeys} summary (no key/keys/local)
      if (this._held) return fn();
      const h = this._held = [];
      try { return fn(); } finally {
        this._held = null;
        const m = new Map();
        h.forEach((c, i) => { const k = typeof c?.key === "string" ? c.key : i; m.delete(k); m.set(k, c); });
        const r = [...m.values()];
        r.forEach((c) => this._notify(c));
        if (r.length) this._notify({ batch: true, batchKeys: r.filter((c) => typeof c?.key === "string").map((c) => c.key),
          durable: r.every((c) => c?.durable !== false), count: h.length });
      }
    },
    _notify(change) {
      if (this._held) { this._held.push(change); return; }
      for (const fn of this._listeners) {
        try { fn(change); }
        catch (e) { Log.warn("game", "persistence observer failed: " + (e && e.message || e)); }
      }
    },
    // THE CACHE MAKES A SECOND TAB DANGEROUS, and that is what this fixes. `_cache`
    // exists so the render loop never calls getItem/JSON.parse, and it is populated
    // on first read — so once tab A has read `career`, it answers every later get()
    // from memory and never learns that tab B wrote a newer save. Tab A then writes
    // its stale object back over B's on its next set(), and neither tab shows an
    // error: the player finishes a season in one window and finds it gone.
    //
    // The minimum correct behaviour is NOT a merge (two divergent career saves have
    // no defined join) — it is to stop answering from a cache the disk has moved on
    // from. `storage` fires only for writes made by OTHER documents of the same
    // origin, so dropping the named key is exactly "forget what I remembered about
    // the thing that changed"; the next get() re-reads the winner. `rev` bumps so
    // every memo keyed off it (the same contract set() offers) re-derives too.
    //
    // e.key === null is storage.clear() — nothing survives it, so drop everything.
    // Foreign writes to other origins' keys cannot reach us, but a non-apex26. key
    // in this origin is not ours and must not bump rev.
    onForeignWrite(e) {
      if (!e) return false;
      // sessionStorage fires `storage` too (a sibling window of the same tab
      // group, including its clear()), but those keys are not this document's
      // localStorage cache. Checked first so a session clear() cannot drop it.
      try { if (e.storageArea && e.storageArea !== localStorage) return false; } catch (_) { /* storage blocked: nothing to compare */ }
      if (e.key === null) {
        _writeFails.clear(); _restoredSession.clear();
        mirrorForeign(null);
        _rawOverrides.clear(); _rawReadFail.clear(); this.rawRev++;
        this._cache.clear(); this._clearRev++; this.rev++; this.foreign++;
        this._notify({ key: null, foreign: true, clear: true });
        return true;
      }
      if (typeof e.key !== "string" || e.key.indexOf("apex26.") !== 0) return false;
      // Another tab's write replaces a value this document could not save: the
      // refused value is gone for good, so say so rather than drop it silently.
      const lost = _writeFails.has(e.key) || undefined;
      if (lost) Log.warn("game", "unsaved " + e.key + " lost to another tab");
      _rawOverrides.delete(e.key);
      _rawReadFail.delete(e.key);
      _writeFails.delete(e.key); _restoredSession.delete(e.key);
      mirrorForeign(e.key);
      this.rawRev++;
      this._cache.delete(e.key);
      this._keyRev.set(e.key, (this._keyRev.get(e.key) || 0) + 1);
      this.rev++;
      this.foreign++;
      this._notify({ key: shortKey(e.key), fullKey: e.key, foreign: true, clear: false, lost });
      return true;
    },
    foreign: 0,          // applied foreign writes — surfaced by __apex.persistState()
  };

  if (typeof window !== "undefined" && window.addEventListener) {
    window.addEventListener("storage", (e) => { store.onForeignWrite(e); });
  }

  function shortKey(k) { return k.indexOf("apex26.") === 0 ? k.slice(7) : k; }
  // Joined keys, kept: read every physics step. Capped: some keys are generated.
  const _fullKeys = new Map();
  function fullKey(k) {
    let key = _fullKeys.get(k);
    if (!key) {
      if (_fullKeys.size > 511) _fullKeys.clear();
      _fullKeys.set(k, key = "apex26." + shortKey(k));
    }
    return key;
  }
  // One document owns every career mutation for its lifetime. A synchronous
  // read/compare/write cannot coordinate tabs: a busy document can keep seeing
  // its old localStorage snapshot after another document has committed. Taking
  // this lock once also covers synchronous gameplay callers without claiming
  // an asynchronous transaction has already committed. No automatic takeover:
  // a losing tab must reload, never promote its previously loaded career.
  // Key families come from SaveSchemaRegistry (loaded just before this file; #6602 phase 3).
  // The LEGACY_* prefix rules answer only for a key no registry row knows: another build's key
  // (a foreign write, an older mirror row) or a VM load without the registry. Equal on every
  // registry key: tests/unit/save-sections-6602.test.mjs.
  function schemaRegistry() { return typeof SaveSchemaRegistry === "undefined" ? null : SaveSchemaRegistry; }
  function keyFamily(k) { const R = schemaRegistry(); return R && R.family ? R.family(k) : null; }
  const LEGACY_LOCK = /^apex26\.career/;
  const careerKey = (k) => { const key = fullKey(k), f = keyFamily(key); return f ? f.writerLock : LEGACY_LOCK.test(key); };
  const careerWriter = { state: typeof navigator === "undefined" ? "owned" : "pending", ready: null, standalone: false, retries: 0 };
  const WRITER_RETRIES = 5;
  /** @type {Set<() => void>} */ const _writerListeners = new Set();
  // #10468 M2: the career screen re-enables its controls when the lock is regained.
  const writerChanged = () => { for (const fn of [..._writerListeners]) { try { fn(); } catch (e) { Log.warn("game", "career writer listener failed: " + (e && e.message || e)); } } };
  function careerWriteStatus(k) {
    const ok = (k != null && !careerKey(k)) || careerWriter.state === "owned";
    return { ok, durable: false, reason: ok ? null : "writer-" + careerWriter.state };
  }
  const WRITER_WAIT_MS = 1500;
  function writerAdopt(state) {
    careerWriter.state = state;
    // Reads made before lock acquisition cannot arm a new writer. Reload
    // them after the asynchronous acquisition boundary, while exclusively
    // owning all participating primary/mirror writers.
    const keys = new Set(["careerSlot", "career", ...["driver", "myteam"].flatMap(f => [0, 1, 2].map(i => `career.${f}.${i}`))]);
    for (const key of store._cache.keys()) if (careerKey(key)) keys.add(shortKey(key));
    for (const key of keys) {
      const fk = fullKey(key);
      store._cache.delete(fk);
      store._keyRev.set(fk, (store._keyRev.get(fk) || 0) + 1);
    }
    store.rev++;
    store._notify({ key: null, keys: [...keys], foreign: true, restoredBatch: true, writer: true });
  }
  function acquireCareerWriter() {
    // Non-browser consumers have no other documents. Browsers without the lock
    // API fail closed, with an explicit status, rather than persisting unlocked.
    if (typeof navigator === "undefined") return Promise.resolve(true);
    try {   // the Home Screen app (#10317 M1). Chromium installs with display_override
      // fullscreen first (manifest.json), so that mode is the same app.
      const mq = typeof window !== "undefined" && window.matchMedia ? window.matchMedia.bind(window) : null;
      careerWriter.standalone = !!(navigator.standalone || mq && (mq("(display-mode: standalone)").matches || mq("(display-mode: fullscreen)").matches));
    } catch (_) { /* no media queries: a browser tab */ }
    return new Promise((resolve) => {
      let done = false;
      /** @type {null | (() => void)} */ let retryOnReturn = null;
      const finish = (state) => {
        if (done) return;
        done = true;   // arm the retry first: the busy notify renders its notice (#10468)
        if (state === "busy" && careerWriter.standalone && retryOnReturn) retryOnReturn();
        writerAdopt(state); resolve(state === "owned");
      };
      try {
        if (!navigator.locks || typeof navigator.locks.request !== "function") return finish("unavailable");
        const locks = navigator.locks, name = "apex26-career-writer";
        // Return a pending promise to retain ownership until the document
        // dies. pagehide must not release it while a mirror commit is live.
        const hold = () => { finish("owned"); return new Promise(() => {}); };
        // Home Screen app (#10317 M1): the other holder can only be the app's own
        // previous document. Ask again on each visible return, up to WRITER_RETRIES
        // (#10468 M1: the notice promises it); a browser tab never retries.
        retryOnReturn = () => {
          if (typeof document === "undefined" || !document.addEventListener) return;
          const doc = document;
          careerWriter.retries = WRITER_RETRIES;
          let asking = false;   // a burst of visible events spends one retry, not five
          const stop = (tell) => { careerWriter.retries = 0; doc.removeEventListener("visibilitychange", onVisible); if (tell) writerChanged(); };
          const onVisible = () => {
            if (doc.visibilityState !== "visible" || asking) return;
            if (careerWriter.state !== "busy") { stop(false); return; }
            asking = true;
            locks.request(name, { mode: "exclusive", ifAvailable: true }, (lock) => {
              asking = false;
              if (careerWriter.state !== "busy") { stop(false); return; }
              if (!lock) { if (--careerWriter.retries <= 0) stop(true); return; }
              stop(false);
              // The boot restore skipped every career row while busy: reset and run it
              // before writerAdopt notifies — the UI must not re-enable until restore starts.
              _restoreDone = mirror.settled = false;
              mirror.ready = mirrorRestore();
              writerAdopt("owned");
              writerChanged();
              return new Promise(() => {});
            }).catch(() => { asking = false; stop(true); /* stays busy: reload */ });
          };
          document.addEventListener("visibilitychange", onVisible);
        };
        // An in-app reload can ask before the dying document's lock is gone
        // (the release is asynchronous; WebKit bug 283528 kept it past unload).
        // Queue ONCE, bounded, still "pending": a live second tab holds the
        // lock past the deadline and this document ends busy as before.
        const queue = () => {
          if (typeof AbortController !== "function" || typeof setTimeout !== "function") return finish("busy");
          const ac = new AbortController(), timer = setTimeout(() => ac.abort(), WRITER_WAIT_MS);
          locks.request(name, { mode: "exclusive", signal: ac.signal }, () => { clearTimeout(timer); return hold(); })
            .catch((e) => { clearTimeout(timer); finish(e && e.name === "AbortError" ? "busy" : "unavailable"); });
        };
        locks.request(name, { mode: "exclusive", ifAvailable: true }, (lock) => {
          if (lock) return hold();
          queue();
        }).catch(() => { finish("unavailable"); });
      } catch (_) { finish("unavailable"); }
    });
  }
  store.careerWriter = careerWriter;
  store.careerWriteStatus = () => careerWriteStatus();
  store.onCareerWriter = (fn) => { _writerListeners.add(fn); return () => _writerListeners.delete(fn); };
  function schemaNoteWrite(k, lane, v) {
    const R = schemaRegistry(); if (!R) return;
    if (R.noteWrite) R.noteWrite(shortKey(k), lane);
    if (lane !== "json" || v === undefined || !R.validateKey || (R.resolve && !R.resolve(k))) return;
    let ok = false; try { ok = R.validateKey(k, v); } catch (_) { /* a throwing validator is a failed check */ }
    if (!ok) Log.warn("game", "invalid save value apex26." + shortKey(k));
  }
  function setRoomy(key, str) {
    try { localStorage.setItem(key, str); return; } catch (e) {
      let freed = 0;
      const R = schemaRegistry();
      try {
        for (let i = localStorage.length - 1; i >= 0; i--) {
          const k = localStorage.key(i), f = k && keyFamily(k);
          if (k && (f ? f.section === "cache" : !(R && R.family) && /^apex26\.(?:api|realrace)\./.test(k))) { localStorage.removeItem(k); freed++; }
        }
      } catch (err) { Log.warn("game", "quota recovery could not scan storage:", err && err.message); }
      if (!freed) throw e;
      localStorage.setItem(key, str);
    }
  }

  // THE DURABLE MIRROR:
  // localStorage stays the synchronous source of truth and the cache above is
  // unchanged. But it is a 5 MB bucket shared with forty circuits' ghost laps,
  // and a career save that meets the quota is cached for the session and gone
  // at reload (write() above records that, it cannot prevent it). IndexedDB has
  // its own, far larger quota, so every `apex26.career*` / `apex26.season*`
  // write is ALSO queued, as is authored garage work (LEGACY_AUTHORED and the
  // registry's "authored" families) — debounced, one transaction per burst —
  // into a small object store, and at boot any such key localStorage LACKS that the mirror
  // holds is written back (and its cache entry dropped) so the next read sees
  // it. Best effort in every direction: no indexedDB, a blocked open, a failed
  // transaction — the game runs exactly as before, and the mirror's state is
  // readable through __apex.persistState() rather than inferred from a reload.
  //
  // What it does NOT do: survive a "clear site data" (that clears IndexedDB
  // too), or Safari's 7-day script-storage sweep in a browser tab (same; a
  // Home Screen web app keeps its own counter and is exempt — music-lib.js's
  // header note). What it does: a
  // quota-refused save is restored on the next boot that has room, and a
  // localStorage wiped on its own (a devtools clear, a corrupt store) comes
  // back from the mirror. Restoration lands AFTER the first read when the first
  // read is synchronous at boot (Career.load()), so a restored key is announced
  // through the same foreign-write notification a second tab's write gets,
  // flagged `restored`, then once more as a `restoredBatch` naming every key —
  // career.js reloads its slot and pointer together on that, and the title menu
  // repaints — and every later boot is whole.
  const LEGACY_MIRROR = /^apex26\.(career|season)/;
  const MIRROR_DB = "apex26-store";
  const MIRROR_STORE = "kv";
  const MIRROR_VERSION = 1;
  const MIRROR_OPEN_MS = 4000;      // a blocked/never-settling open() degrades to "no mirror"
  const MIRROR_FLUSH_MS = 500;      // settleRound() writes the slot and the season back to back
  const MIRROR_RETRY_MS = 2000;     // one automatic retry; a later write/pagehide retries retained failures again
  const LEGACY_AUTHORED = /^apex26\.(?:customTeam|customLogo|(?:parts|setup|setupPresets|carDesign\.(?:F[23]|GT))\.[A-Za-z0-9_-]{1,64}|livery\.(?:custom\.)?[A-Za-z0-9_-]{1,64})$/;
  const AUTHORED_ROW_BYTES = 512 * 1024, AUTHORED_TOTAL_BYTES = 2 * 1024 * 1024, AUTHORED_KEYS = 96;
  const mirror = { supported: false, restored: 0, flushed: 0, failed: 0, pending: 0, inFlight: 0, settled: false, inventoryKnown: false, skipped: 0, authoredBytes: 0, authoredKeys: 0, limitReason: null, ready: null };
  let _mirrorHandle = null;
  let _mirrorDb = null;             // memoised open (a failure is never memoised)
  let _mirrorPending = new Map();   // full key -> { v: JSON string or null for a delete, lsOk }
  // Compare the last COMMITTED/restored payload, not permanent key ownership:
  // another tab can supersede our quota-refused row without a storage event.
  const _mirrorSeen = new Map();
  let _mirrorTimer = null;
  let _mirrorFlight = null;         // serialize bursts so an older transaction cannot finish last
  let _restoreDone = false;         // flush waits for mirrorRestore: a boot re-save must not overwrite the row it restores

  function mirrorKey(key) { const f = keyFamily(key); return f ? f.mirror !== null : LEGACY_MIRROR.test(key) || LEGACY_AUTHORED.test(key); }
  function authoredKey(key) { const f = keyFamily(key); return f ? f.mirror === "authored" : LEGACY_AUTHORED.test(key); }
  function authoredBytes(k, v, baseline) { return (k.length + (v === null ? 0 : typeof v === "string" ? v.length : AUTHORED_ROW_BYTES) + (typeof baseline === "string" ? baseline.length : 0)) * 2; }
  // Foreign winners supersede retries AND queued mirror work. An already open
  // transaction is followed by this winner in the next serialized flush.
  let _foreignEpoch = 0;
  const _foreignKeys = new Map();
  const _mirrorKnown = new Set();
  const _commitListeners = new Set();   // a mirror commit covered a quota-refused key (#10317 M3)
  function mirrorEpoch(k) { return _foreignEpoch + ":" + (_foreignKeys.get(k) || 0); }
  function mirrorForeign(key) {
    if (key === null) {
      _foreignEpoch++;
      const keys = new Set([..._mirrorKnown, ..._mirrorPending.keys(), ..._mirrorSeen.keys()]);
      _mirrorPending.clear(); _mirrorSeen.clear();
      mirror.pending = 0;
      for (const k of keys) mirrorQueue(k, null, true);
      return;
    }
    _foreignKeys.set(key, (_foreignKeys.get(key) || 0) + 1);
    _mirrorPending.delete(key); _mirrorSeen.delete(key); mirror.pending = _mirrorPending.size;
    if (!mirrorKey(key)) return;
    try { mirrorQueue(key, localStorage.getItem(key), true, { foreign: true }); } catch (_) { /* unavailable */ }
  }

  function mirrorInvalidate(db) {
    if (_mirrorHandle !== db) return;
    _mirrorHandle = null;
    _mirrorDb = null;
    mirror.supported = false;
  }
  // iOS drops the connection behind a suspended page, often with no close
  // event: a throwing transaction() (InvalidStateError) or an UnknownError
  // abort is the only sign. Either way this handle is dead; reopen next flush.
  function mirrorTransactionFailed(db, error) {
    if (error && (error.name === "InvalidStateError" || error.name === "UnknownError")) mirrorInvalidate(db);
  }

  function mirrorOpen() {
    if (_mirrorDb) return _mirrorDb;
    _mirrorDb = new Promise((res) => {
      let settled = false, timer = null, r = null;
      const finish = (db) => {
        if (settled) { if (db) { try { db.close(); } catch (e) { /* late open after timeout: nothing owns it */ } } return; }
        settled = true;
        if (timer !== null) clearTimeout(timer);
        // The handle is closed for good, so the memo that resolves to it must go
        // too: the next mirrorOpen() would otherwise hand every later flush a
        // closed db (InvalidStateError -> "no mirror" until reload).
        if (db) {
          _mirrorHandle = db;
          db.onclose = () => mirrorInvalidate(db);
          db.onversionchange = () => {
            mirrorInvalidate(db);
            try { db.close(); } catch (_) { /* already closed */ }
          };
        }
        res(db || null);
      };
      try {
        if (typeof indexedDB === "undefined" || !indexedDB) { finish(null); return; }
        r = indexedDB.open(MIRROR_DB, MIRROR_VERSION);
      } catch (e) { finish(null); return; }   // SecurityError in some private modes: no mirror
      r.onupgradeneeded = () => {
        const db = r.result;
        if (!db.objectStoreNames.contains(MIRROR_STORE)) db.createObjectStore(MIRROR_STORE, { keyPath: "k" });
      };
      r.onsuccess = () => finish(r.result);
      r.onerror = () => finish(null);
      r.onblocked = () => finish(null);
      if (typeof setTimeout === "function") timer = setTimeout(() => finish(null), MIRROR_OPEN_MS);
    }).then((db) => {
      mirror.supported = !!db;
      if (!db) _mirrorDb = null;   // never cache a failure: a slow open is not an absent store
      return db;
    });
    return _mirrorDb;
  }

  // lsOk: did localStorage accept this same write? A row stored with lsOk
  // false holds a value NEWER than the disk's copy (the quota refused it), so
  // restore must prefer it even though the key is present on disk.
  // disk: the string a durable write just set; undefined reads it back (#13723).
  function mirrorQueue(key, json, lsOk, options, disk) {
    // Capability discovery itself can throw under restricted storage policies.
    // The optional mirror must not interrupt a completed primary write.
    if (!careerWriteStatus(key).ok) return;
    try { if (typeof indexedDB === "undefined" || !indexedDB) return; }
    catch (_) { return; }
    _mirrorKnown.add(key);
    const prior = _mirrorPending.get(key);
    // A refused delete needs a tombstone: removing its mirror would leave the
    // undeleted localStorage value as the only surviving copy at the next boot.
    const v = json === null && lsOk === false ? "null" : json;
    const user = !(options && options.migration) || !!(prior && prior.user);
    if (disk === undefined) try { disk = localStorage.getItem(key); } catch (_) { /* unavailable */ }
    _mirrorPending.set(key, { v, lsOk: lsOk !== false, user, disk,
      beforeDisk: options && options.migration ? (prior && !prior.user ? prior.beforeDisk : options.beforeDisk) : disk,
      foreign: !!(options && options.foreign), epoch: mirrorEpoch(key) });
    mirror.pending = _mirrorPending.size;
    if (_mirrorTimer !== null) return;
    if (typeof setTimeout !== "function") { mirrorFlush(); return; }
    _mirrorTimer = setTimeout(mirrorFlush, MIRROR_FLUSH_MS);
  }

  // True when this burst itself must know every authored row (the cap is a
  // total). A career/season-only burst does not: it reads just its own keys.
  function mirrorBatchAuthored(batch) {
    for (const k of batch.keys()) if (authoredKey(k)) return true;
    return false;
  }

  // One readwrite transaction per burst. Resolves on `oncomplete`, not on the
  // requests' success: a quota failure surfaces when the transaction commits.
  function mirrorFlush(retryOnFailure = true) {
    // A manual/pagehide flush supersedes the debounce or retry already armed.
    // Without the clear, that stale callback wakes later and performs a second,
    // empty flush (and keeps a Node VM alive for the whole delay in unit tests).
    if (_mirrorTimer !== null && typeof clearTimeout === "function") clearTimeout(_mirrorTimer);
    _mirrorTimer = null;
    // Restore first: a flush before it could overwrite the lsOk:false row the
    // restore is about to prefer. The sentinel keeps mirrorQueue from arming a timer.
    if (!_restoreDone && mirror.ready) {
      _mirrorTimer = -1;
      return mirror.ready.then(() => { if (_mirrorTimer === -1) _mirrorTimer = null; return mirrorFlush(retryOnFailure); });
    }
    // IndexedDB normally queues overlapping readwrite transactions for the same
    // object store, but this owner must not depend on backend scheduling for its
    // newest-value guarantee. Wait before taking the next batch so a failed old
    // write can merge back without hiding a newer pending value for the key.
    if (_mirrorFlight) {
      const prior = _mirrorFlight;
      return prior.then(() => mirrorFlush(retryOnFailure), () => mirrorFlush(retryOnFailure));
    }
    const batch = _mirrorPending;
    _mirrorPending = new Map();
    mirror.pending = 0;
    if (!batch.size) return Promise.resolve(false);
    mirror.inFlight = batch.size;
    // The .catch: an executor throw (objectStore/getAll on an ended
    // transaction) rejected `work` past the re-queue and lost the batch (#7889).
    const work = mirrorOpen().then((db) => new Promise((res) => {
      if (!db) return res(false);
      let t;
      try { t = db.transaction(MIRROR_STORE, "readwrite"); } catch (e) { mirrorTransactionFailed(db, e); return res(false); }
      const os = t.objectStore(MIRROR_STORE), committed = new Map();
      let authoredTotals = null;
      // `scan` is the full-store authored total. Null means this burst has no
      // authored key, so the counters stay at the last restore or authored flush.
      const applyBatch = (rows, scan) => {
        let bytes = scan ? scan.bytes : 0, keys = scan ? scan.keys : 0;
        for (const [k, e] of batch) {
          if (!careerWriteStatus(k).ok || e.epoch !== mirrorEpoch(k)) continue;
          const prev = rows.get(k), authored = authoredKey(k);
          const value = e.v === null ? "null" : e.v;
          if (!e.foreign && prev && prev.lsOk === false && e.lsOk === true && value !== prev.v && _mirrorSeen.get(k) !== prev.v) {
            // A known stale tab may already have written these primary bytes.
            // Preserve the refused winner and identify that exact stale copy,
            // without granting permission to overwrite a later primary save.
            if (!authored && Object.prototype.hasOwnProperty.call(prev, "baseline")) {
              let disk; try { disk = localStorage.getItem(k); } catch (_) { /* unavailable */ }
              if (disk === e.disk) os.put({ ...prev, baseline: disk });
            }
            continue;
          }
          if (authored) {
            if (prev && !e.lsOk && e.v !== prev.v && _mirrorSeen.get(k) !== prev.v) continue;
            // localStorage is synchronous across tabs: detect a winner even if
            // its storage event has not run in this document yet.
            let disk;
            try { disk = localStorage.getItem(k); } catch (_) { continue; }
            if (disk !== e.disk) continue;
            const baseline = e.lsOk ? null : e.disk;
            const size = authoredBytes(k, e.v, baseline), old = prev ? authoredBytes(k, prev.v, prev.baseline) : 0;
            const count = keys + (prev ? 0 : 1), total = bytes - old + size;
            if ((!prev && count > AUTHORED_KEYS) || (e.v !== null && (size > AUTHORED_ROW_BYTES || total > AUTHORED_TOTAL_BYTES))) {
              mirror.skipped++; mirror.limitReason = "authored mirror limit"; continue;
            }
            bytes = total; keys = count;
            // Keep deletion tombstones so a formerly owned value is not
            // resurrected by a late mirror flush from another tab.
            os.put({ k, v: e.v, lsOk: e.lsOk, baseline });
            rows.set(k, { k, v: e.v, lsOk: e.lsOk, baseline });
          } else if (e.v === null) { os.delete(k); rows.delete(k); }
          else { const row = { k, v: e.v, lsOk: e.lsOk, baseline: e.lsOk ? null : e.disk }; os.put(row); rows.set(k, row); }
          committed.set(k, e.v);
        }
        if (scan) authoredTotals = { bytes, keys };
      };
      if (mirrorBatchAuthored(batch)) {
        const all = os.getAll();
        all.onsuccess = () => {
          const rows = new Map((all.result || []).map((r) => [r.k, r]));
          let bytes = 0, keys = 0;
          for (const [k, row] of rows) if (authoredKey(k)) { bytes += authoredBytes(k, row.v, row.baseline); keys++; }
          applyBatch(rows, { bytes, keys });
        };
      } else {
        const rows = new Map();
        let left = batch.size;
        for (const k of batch.keys()) {
          let req;
          try { req = os.get(k); } catch (e) { res(false); return; }
          req.onsuccess = () => {
            if (req.result) rows.set(k, req.result);
            if (--left === 0) applyBatch(rows, null);
          };
        }
      }
      t.oncomplete = () => {
        if (authoredTotals) { mirror.authoredBytes = authoredTotals.bytes; mirror.authoredKeys = authoredTotals.keys; }
        for (const [k, v] of committed) { if (v === null) _mirrorSeen.delete(k); else _mirrorSeen.set(k, v); }
        if ([...committed.keys()].some((k) => _writeFails.has(k))) for (const fn of _commitListeners) { try { fn(); } catch (_) { /* a listener cannot stop the flush */ } }
        mirror.flushed += committed.size; res(true);
      };
      t.onerror = t.onabort = (ev) => { mirrorTransactionFailed(db, t.error || (ev && ev.target && ev.target.error)); res(false); };
    }).catch((e) => { mirrorTransactionFailed(db, e); return false; })).then((ok) => {
      if (!ok && batch.size) {
        mirror.failed += batch.size;
        // The batch stopped being pending before the transaction opened. Put it
        // back on failure, but never replace a newer value queued for the same
        // key while this transaction was in flight. Otherwise a transient IDB
        // abort is permanent data loss precisely when localStorage also refused
        // the write and the mirror is the only durable route left.
        for (const [k, v] of batch) if (v.epoch === mirrorEpoch(k) && !_mirrorPending.has(k)) _mirrorPending.set(k, v);
        mirror.pending = _mirrorPending.size;
        Log.warn("game", "durable mirror write failed for " + batch.size + " key(s)");
        // Retry once automatically. If storage remains unavailable, retain the
        // batch for the next write or pagehide instead of spinning forever.
        if (retryOnFailure && typeof setTimeout === "function" && _mirrorTimer === null) {
          _mirrorTimer = setTimeout(() => mirrorFlush(false), MIRROR_RETRY_MS);
        }
      }
      return ok;
    });
    let flight;
    flight = work.finally(() => { if (_mirrorFlight === flight) { _mirrorFlight = null; mirror.inFlight = 0; } });
    _mirrorFlight = flight;
    return flight;
  }

  // Boot: fill in whatever localStorage lacks. A key the disk already holds is
  // the newer truth (a save made before the mirror caught up) and is left alone
  // — UNLESS the row says the disk REFUSED that write (lsOk false): then the
  // disk holds the older value, and the boot's own re-save of it (Career.load)
  // must neither win here nor overwrite the row when the queue flushes.
  const unreadable = (raw) => { try { parseStored(raw); return false; } catch (_) { return true; } };
  function mirrorRestore() {
    const epoch = _foreignEpoch, foreignKeys = new Map(_foreignKeys);
    let canRestore = false, absentMirror = false;
    try { absentMirror = typeof indexedDB === "undefined" || !indexedDB; canRestore = !absentMirror && typeof localStorage !== "undefined"; }
    catch (_) { /* storage global denied: boot without mirror restore */ }
    if (!canRestore) { mirror.inventoryKnown = absentMirror; _restoreDone = mirror.settled = true; return Promise.resolve(0); }
    return mirrorOpen().then((db) => new Promise((res) => {
        if (!db) return res(null);
      let r;
      try { r = db.transaction(MIRROR_STORE, "readonly").objectStore(MIRROR_STORE).getAll(); }
      catch (e) { mirrorTransactionFailed(db, e); return res(null); }
      r.onsuccess = () => res(r.result || []);
      r.onerror = () => { mirrorTransactionFailed(db, r.error); res(null); };
    })).then((rows) => {
      if (!rows) return 0;
      const restored = [];
      let authoredTotal = 0, authoredCount = 0, cut = false;
      for (const row of rows) {
        if (!row || typeof row.k !== "string" || !mirrorKey(row.k) || !careerWriteStatus(row.k).ok) continue;
        if (epoch !== _foreignEpoch) { if (!_mirrorPending.has(row.k)) mirrorQueue(row.k, null, true); continue; }
        if ((foreignKeys.get(row.k) || 0) !== (_foreignKeys.get(row.k) || 0)) continue;
        _mirrorKnown.add(row.k);
        const authored = authoredKey(row.k), tombstone = authored && row.v === null;
        if (!tombstone && typeof row.v !== "string") continue;
        if (authored) {
          const size = authoredBytes(row.k, row.v, row.baseline);
          if (size > AUTHORED_ROW_BYTES || authoredTotal + size > AUTHORED_TOTAL_BYTES || authoredCount >= AUTHORED_KEYS) {
            mirror.skipped++; mirror.limitReason = "authored mirror limit"; continue;
          }
          authoredTotal += size; authoredCount++;
        }
        _mirrorSeen.set(row.k, row.v);
        // Automatic load/migration saves may be stale; explicit imports, edits
        // and deletions made while IDB opens are newer and must survive restore.
        const p = _mirrorPending.get(row.k);
        if (p && p.user) continue;
        let present = null;
        // Storage unreadable: nothing more to restore into. `break`, not
        // `return 0` (#7889): rows already written above must still reach the
        // cache and the observers below, or the session runs on stale values.
        try { present = localStorage.getItem(row.k); } catch (e) { cut = true; break; }
        // A tombstone for a key the disk already lacks is a no-op: restoring
        // it re-announced the same deletion on every boot (#7889).
        if (tombstone && present === null) continue;
        // #14980: unreadable bytes are not a newer save; the first read would drop them and show EMPTY.
        if (present !== null && !tombstone && present !== row.v && unreadable(present) && !unreadable(row.v)) present = null;
        // A failed write may replace only the primary bytes it
        // originally failed against. A newer primary can outlive its writer
        // before the debounced mirror catches up. Epochs cannot survive reboot.
        const primary = p && !p.user && p.beforeDisk !== undefined ? p.beforeDisk : present;
        if (row.lsOk === false && primary !== null && primary !== row.v &&
            (Object.prototype.hasOwnProperty.call(row, "baseline") ? primary !== row.baseline : authored)) continue;
        const newer = row.lsOk === false && present !== row.v;
        if (present !== null && !newer) continue;
        if (newer && p) _mirrorPending.delete(row.k);
        let landed = true;
        try { if (tombstone) localStorage.removeItem(row.k); else localStorage.setItem(row.k, row.v); } catch (e) { landed = false; }
        if (!landed) {
          // Serve the mirror from cache while disk is missing or stale. Keep
          // the durable row unchanged so another boot can restore it to disk.
          try { store._cache.set(row.k, tombstone ? undefined : parseStored(row.v, row.k)); } catch (e) { continue; }
          _restoredSession.add(row.k);
        } else {
          // Heal the refusal marker too, or a later boot can restore this row
          // over newer disk progress. The payload comparison also covers peers.
          if (newer) mirrorQueue(row.k, row.v, true, { migration: true });
          store._cache.delete(row.k); _restoredSession.delete(row.k);
        }
        store._keyRev.set(row.k, (store._keyRev.get(row.k) || 0) + 1);
        restored.push(row.k);
      }
      // A cut-short scan does not know the full inventory.
      mirror.inventoryKnown = !cut;
      mirror.authoredBytes = authoredTotal; mirror.authoredKeys = authoredCount;
      // Re-seed keys with no row: after a lost database only rewritten keys came back.
      if (epoch === _foreignEpoch) {
        const mirrored = new Set(rows.map((row) => row && row.k));
        try {
          for (let i = 0; i < localStorage.length; i++) {
            const k = localStorage.key(i);
            if (!k || mirrored.has(k) || _mirrorPending.has(k) || !mirrorKey(k) || !careerWriteStatus(k).ok) continue;
            const v = localStorage.getItem(k);
            if (v !== null) mirrorQueue(k, v, true, { migration: true });
          }
        } catch (_) { /* storage unreadable */ }
      }
      if (restored.length) {
        store.rev++;
        mirror.restored += restored.length;
        Log.info("game", "durable mirror restored " + restored.length + " key(s): " + restored.join(", "));
        const restoredKeys = restored.map(shortKey);
        for (let i = 0; i < restored.length; i++) store._notify({
          key: restoredKeys[i], fullKey: restored[i], foreign: true, clear: false, restored: true,
        });
        // Every restored row is available to the session before notifications begin. The
        // batch event lets owners reconcile related keys atomically — notably a
        // career slot and the careerSlot pointer that selects it — rather than
        // trying to infer completeness from IndexedDB's key order.
        store._notify({
          key: null, keys: restoredKeys.slice(), foreign: true, clear: false,
          restored: true, restoredBatch: true,
        });
      }
      return restored.length;
    }).catch((e) => {
      Log.warn("game", "durable mirror restore failed: " + (e && e.message || e));
      return 0;
    }).then((n) => { _restoreDone = mirror.settled = true; return n; });
  }

  careerWriter.ready = acquireCareerWriter();
  mirror.ready = careerWriter.state === "owned" && typeof navigator === "undefined"
    ? mirrorRestore() : careerWriter.ready.then(() => mirrorRestore());
  store.mirror = mirror;           // pending = queued keys; inFlight = uncommitted batch keys; flushed = committed operations — __apex.persistState()
  // Read-only boot snapshot (#8218). Career exports read it on the tap itself:
  // awaiting mirror.ready and then saving would drop Safari's download activation.
  store.recoveryStatus = () => {
    const pending = mirror.settled !== true, known = mirror.inventoryKnown === true;
    return { pending, known, reason: known && !pending ? null : pending ? "recovery-pending" : "inventory-unknown" };
  };
  store.mirrorPolicy = Object.freeze({ authoredRowBytes: AUTHORED_ROW_BYTES, authoredTotalBytes: AUTHORED_TOTAL_BYTES, authoredKeys: AUTHORED_KEYS,
    includes: (key) => mirrorKey(fullKey(key)), authored: (key) => authoredKey(fullKey(key)), writerLocked: (key) => careerKey(key) });
  store.mirrorFlush = mirrorFlush; // flush the debounced batch now (tests; pagehide)
  // #10317 M3: true when EVERY quota-refused write is a mirrored key whose refused
  // value the mirror has committed: the next boot restores it, so nothing is lost.
  store.refusedMirrored = () => {
    if (!_writeFails.size) return false;
    for (const [k, f] of _writeFails) {
      if (f.lane !== "json" || !mirrorKey(k) || _mirrorPending.has(k)) return false;
      if (_mirrorSeen.get(k) !== (f.v == null ? "null" : JSON.stringify(f.v))) return false;
    }
    return true;
  };
  store.onMirrorCommit = (fn) => { _commitListeners.add(fn); return () => _commitListeners.delete(fn); };
  // Inventory includes refused session writes and rows that could not restore to disk.
  // Call after mirror.ready when a destructive operation needs the complete boot inventory.
  store.knownKeys = () => {
    const keys = new Set([...store._cache.keys(), ..._writeFails.keys(), ..._mirrorKnown, ..._mirrorPending.keys()]);
    try { for (let i = 0; i < localStorage.length; i++) keys.add(localStorage.key(i)); } catch (_) { /* retained keys remain available */ }
    return [...keys].filter((k) => typeof k === "string" && k.startsWith("apex26.")).map(shortKey);
  };

  // Flush before backgrounding or leaving while lifecycle events are available.
  // This is best effort: an asynchronous commit can still be interrupted.
  if (typeof document !== "undefined" && document.addEventListener) {
    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "hidden") mirrorFlush();
    });
  }
  if (typeof window !== "undefined" && window.addEventListener) {
    window.addEventListener("pagehide", () => { mirrorFlush(); });
  }

  function dropCorrupt(key, k, raw, e) {
    let removed = true;
    try { if (careerWriteStatus(key).ok) localStorage.removeItem(key); else removed = false; } catch (err) { removed = false; noteBroken(err, "remove " + k); }
    Log.warn("game", key + " was unreadable (" + errName(e) + ": " + (e && e.message || e) + "; " + String(raw).length + " chars)" +
      (removed ? " — removed, using the default" : " — using the default"));
  }

  function noteBroken(e, what) {
    const name = errName(e), first = !store.broken;
    if (first) store.broken = name;
    const msg = "localStorage " + what + " failed (" + name + ") — settings and saves will NOT survive a reload" +
      (name === "QuotaExceededError" ? "; iOS Safari sets the quota to 0 in Private Browsing" : "");
    if (first) Log.warn("game", msg); else Log.info("game", msg);
  }

  const TT_BOARD_MAX = 10;
  // CLASSES are capped too. A context is a whole stringified car config (ghost.js
  // config(), ~550 chars; once per class on disk since v2), and career mints a
  // new one each round (tierV moves with tdev), so an uncapped board filled the
  // quota with no player intent — and the failed write raised the permanent
  // SESSION ONLY banner. Keep the class holding the circuit record (the select
  // screen reads board[0].t as "best across setups": a plain LRU would silently
  // regress it), the class being written, and the most recently driven rest.
  const TT_CLASS_MAX = 6;
  // ONE CONTEXT PER CLASS ON DISK. A v1 board was an array whose every lap
  // carried its ~520-char context: 77 % of a full board was that string
  // repeated. v2 is {v:2, classes:[ctx…], laps:[{t,teamId,code,name,ts,c}]}
  // with `c` indexing classes (absent = the unversioned legacy class). Both
  // shapes read, and so does a later {v, laps} board. The next write stores v2.
  function ttParseBoard(b) {
    let laps = [];
    if (Array.isArray(b)) laps = b;
    else if (b && Array.isArray(b.laps)) {
      const cls = Array.isArray(b.classes) ? b.classes : [];
      laps = b.laps.map(e => {
        if (!e || typeof e !== "object") return null;
        const o = { ...e }; delete o.c;
        if (Number.isInteger(e.c) && cls[e.c]) o.context = cls[e.c];
        return o;
      });
    }
    return laps.filter(e => e && Number.isFinite(e.t) && e.t > 0);
  }
  function ttPackBoard(laps) {
    const classes = [], at = new Map();
    return { v: 2, classes, laps: laps.map(e => {
      const o = { ...e }; delete o.context; delete o.c;
      if (e.context) {
        if (!at.has(e.context)) { at.set(e.context, classes.length); classes.push(e.context); }
        o.c = at.get(e.context);
      }
      return o;
    }) };
  }
  // #14984: never write over a newer build's board that reads as empty here ({v>2}, no `laps`).
  function ttWrite(trackId, laps) {
    const k = "ttlb." + trackId, b = store.get(k, null);
    return b && b.v > 2 && !Array.isArray(b.laps) ? { ok: false, durable: false, reason: "newer-board" } : store.write(k, ttPackBoard(laps));
  }
  const ttCtx = (e) => e.context || null;
  function ttBoard(trackId, context, refresh = false) {
    const key = "ttlb." + trackId;
    if (refresh) store.refreshLaps(key);
    return ttParseBoard(store.get(key, [])).filter(e => context === undefined || ttCtx(e) === context);
  }
  function ttBoardAddResult(trackId, entry) {
    const t = entry && typeof entry === "object" ? entry.t : NaN;
    if (!(typeof t === "number" && Number.isFinite(t) && t > 0)) return { ok: false, durable: false, reason: "invalid-lap", laps: ttBoard(trackId) };
    const b = ttBoard(trackId);
    b.push(entry);
    b.sort((a, z) => a.t - z.t);
    // Ten laps PER comparable class. Existing unversioned entries stay legacy.
    const counts = new Map(), last = new Map();
    let kept = b.filter(e => { const k = ttCtx(e), n = (counts.get(k) || 0) + 1; counts.set(k, n); return n <= TT_BOARD_MAX; });
    for (const e of kept) { const k = ttCtx(e); last.set(k, Math.max(last.has(k) ? last.get(k) : -Infinity, +e.ts || 0)); }
    if (last.size > TT_CLASS_MAX) {
      const keep = new Set([ttCtx(kept[0]), ttCtx(entry)]);
      [...last.keys()].filter(k => !keep.has(k)).sort((a, z) => last.get(z) - last.get(a)).slice(0, TT_CLASS_MAX - keep.size).forEach(k => keep.add(k));
      kept = kept.filter(e => keep.has(ttCtx(e)));
    }
    return { ...ttWrite(trackId, kept), laps: kept };
  }
  function ttBoardAdd(trackId, entry) { return ttBoardAddResult(trackId, entry).laps; }
  function ttBoardSaveResult(trackId) { return ttWrite(trackId, ttBoard(trackId)); }

  // "#rrggbb"/"#rgb" → 0..1 channels; anything else is black (#9199, #11568).
  function hexToRgb(h) {
    const s = /^#([\da-f]{3}){1,2}$/i.test(h) ? String(h).replace(/^#(.)(.)(.)$/, "#$1$1$2$2$3$3") : "#000000";
    return [1, 3, 5].map((i) => parseInt(s.slice(i, i + 2), 16) / 255);
  }
  function rgbToHex(c) {
    const a = c || [], f = (v) => ("0" + Math.round(Math.max(0, Math.min(1, +v || 0)) * 255).toString(16)).slice(-2);
    return "#" + f(a[0]) + f(a[1]) + f(a[2]);
  }

  function seasonDriverId(teamId, driverIndex) { return teamId + ":" + driverIndex; }

  function migrateSeasonPoints(season) { return SaveMigrate.migrateSeasonPoints(season); }

  function pitKey(G, id) {
    const t = G.track, d = t && t.def;
    return "pitPlan." + ((typeof id === "string" && id.trim() && id) || (d && d.id) || (t && t.id) || "track");
  }

  return {
    store, ttBoard, ttBoardAdd, ttBoardAddResult, ttBoardSaveResult, ttParseBoard, ttPackBoard,
    hexToRgb, rgbToHex, seasonDriverId, migrateSeasonPoints,
    // Resolve the live store method before building the circuit key.
    pitPlan: {
      get(G, id) {
        const v = G.store && G.store.get ? G.store.get(pitKey(G, id), "auto") : null;
        const n = /\d/.test(v) ? +v : NaN;
        return Number.isFinite(n) ? Math.max(0, Math.min(2, n | 0)) : null;
      },
      set(G, v, id) { if (G.store && G.store.set) G.store.set(pitKey(G, id), v == null ? "auto" : v | 0); },
    },
    migrateCareer: SaveMigrate.migrateCareer,
    CAREER_V: SaveMigrate.CAREER_V,
  };
})();
Object.freeze(GameStore);
