/* ShareCode: pasteable APX envelopes for setup / livery / daily / card lap (+ #share=).
   Ghosts stay on GhostShare (APXG1 / #ghost=). Deep links stage sheets only —
   never startRace / gridUp. A setup/livery code DOES write the team's stored
   sheet / livery pick, so apply() first saves what it replaces (UNDO_KEY) and
   the toast names the door back: paste UNDO in SETTINGS › FILES (6-F2).
   Plan slice 4: docs/archive/plans/2026-09-30-player-a11y.md. */
"use strict";

const ShareCode = (function () {
  const LAST_KEY = "lastSession";
  const UNDO_KEY = "shareUndo";
  // Per-team cap (settings-export.js GARAGE_LIVERIES_MAX); at the cap a link refuses (6-F1).
  const LIVERY_CAP = 32;
  const MAX_CODE_CHARS = 32 * 1024;
  const MAX_DECODED_BYTES = 64 * 1024;
  const CORRUPT = Object.freeze({ ok: false, reason: "corrupt" });
  const KINDS = Object.freeze({
    setup: { magic: "APXS1", kind: "setup" },
    livery: { magic: "APXL1", kind: "livery" },
    daily: { magic: "APXD1", kind: "daily" },
    // Share-card QR `APXC1.l.<track>~<yyyymmdd|->~<ms|->`: links stay under 120 chars; open Daily adds `~open`.
    lap: { magic: "APXC1", kind: "lap" },
  });
  const MAGIC_OF = Object.freeze(Object.fromEntries(
    Object.values(KINDS).map(k => [k.magic, k.kind]),
  ));

  const enc = () => new TextEncoder();
  const dec = () => new TextDecoder();

  function binary(bytes) {
    let out = "";
    for (let i = 0; i < bytes.length; i += 0x4000) {
      out += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x4000));
    }
    return out;
  }
  function bytesToB64url(bytes) {
    return btoa(binary(bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  }
  function b64urlToBytes(text) {
    const raw = String(text || "");
    if (!raw || !/^[A-Za-z0-9_-]+$/.test(raw)) throw new Error("bad base64url");
    const s = raw.replace(/-/g, "+").replace(/_/g, "/");
    const bin = atob(s + "=".repeat((4 - s.length % 4) % 4));
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }

  function knownId(mod, id) {
    return typeof id === "string" && !!mod && Array.isArray(mod.LIST) &&
      mod.LIST.some(t => t && t.id === id);
  }
  function knownTeam(id) { return knownId(typeof Teams !== "undefined" ? Teams : 0, id); }
  function knownTrack(id) { return knownId(typeof Tracks !== "undefined" ? Tracks : 0, id); }

  function trackLabel(id) {
    const t = typeof Tracks !== "undefined" && Array.isArray(Tracks.LIST) ? Tracks.LIST.find(x => x && x.id === id) : null;
    return String((t && t.name) || id).toUpperCase();
  }
  function clock(sec, d = 3) {
    const k = 10 ** d, u = Math.round(sec * k), m = Math.floor(u / (60 * k));
    return m + ":" + ((u % (60 * k)) / k).toFixed(d).padStart(d + 3, "0");
  }
  // One sanitiser for a livery from outside: the garage-file import's (strict enum, #7052).
  function cleanLivery(l) { return SettingsExport._core.cleanLivery(l); }
  function cleanSetup(tune) {
    if (!tune || typeof tune !== "object" || Array.isArray(tune)) return null;
    const fields = ["arbF", "arbR", "rideF", "rideR", "brakeBias"];
    const out = {};
    for (const k of fields) {
      const n = typeof tune[k] === "number" ? tune[k]
        : (typeof tune[k] === "string" && tune[k].trim() !== "" ? Number(tune[k]) : NaN);
      if (!Number.isFinite(n)) return null;
      out[k] = n;
    }
    return out;
  }

  function envelope(kind, payload) {
    if (kind === "setup") {
      if (!payload || !knownTeam(payload.team)) return null;
      const tune = cleanSetup(payload.tune);
      if (!tune) return null;
      return { v: 1, kind: "setup", team: payload.team, tune };
    }
    if (kind === "livery") {
      if (!payload || !knownTeam(payload.team)) return null;
      const id = typeof payload.id === "string" ? payload.id.slice(0, 64) : null;
      if (!id) return null;
      const body = { v: 1, kind: "livery", team: payload.team, id };
      if (payload.livery) {
        const liv = cleanLivery(payload.livery);
        if (!liv) return null;
        body.livery = liv;
      }
      return body;
    }
    if (kind === "daily") {
      if (!payload || typeof payload.day !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(payload.day)) return null;
      if (!knownTrack(payload.track) || payload.evening || payload.weekly) return null;   // Evening Run and Weekly Cup have no daily code (#8619)
      const body = { v: 1, kind: "daily", day: payload.day, track: payload.track };
      if (typeof payload.trackName === "string") body.trackName = payload.trackName.slice(0, 64);
      if (typeof payload.weather === "string") body.weather = payload.weather.slice(0, 32);
      if (typeof payload.best === "number" && isFinite(payload.best) && payload.best > 0) body.best = +payload.best.toFixed(3);
      if (typeof payload.medal === "string") body.medal = payload.medal.slice(0, 16);
      if (typeof payload.streak === "number" && isFinite(payload.streak) && payload.streak >= 0) body.streak = Math.floor(payload.streak);
      if (typeof payload.class === "string") body.class = payload.class.slice(0, 32);
      return body;
    }
    if (kind === "lap") {
      if (!payload || !knownTrack(payload.track)) return null;
      const body = { v: 1, kind: "lap", track: payload.track };
      if (typeof payload.day === "string" && /^\d{4}-\d{2}-\d{2}$/.test(payload.day)) body.day = payload.day;
      if (typeof payload.time === "number" && isFinite(payload.time) && payload.time > 0 && payload.time < 3600) body.time = Math.round(payload.time * 1000) / 1000;
      if (payload.class != null && payload.class !== "open" && payload.class !== "standard") return null;
      if (payload.class === "open" && body.day) body.class = "open";
      return body;
    }
    return null;
  }
  function lapCode(body) {
    return [body.track, body.day ? body.day.replace(/-/g, "") : "-", body.time ? Math.round(body.time * 1000) : "-",
      ...(body.day && body.class === "open" ? ["open"] : [])].join("~");
  }
  function lapBody(text) {
    const m = /^([a-z0-9_-]{1,40})~(\d{8}|-)~(\d{1,7}|-)(?:~(open))?$/.exec(text);
    if (!m) return null;
    const body = { v: 1, kind: "lap", track: m[1] };
    if (m[2] !== "-") body.day = m[2].slice(0, 4) + "-" + m[2].slice(4, 6) + "-" + m[2].slice(6);
    if (m[3] !== "-") {
      const ms = Number(m[3]);
      if (ms <= 0 || ms >= 3600000) return null;   // envelope("lap") keeps 0 < time < 3600 s (#10715)
      body.time = ms / 1000;
    }
    if (m[4] === "open") {
      if (!body.day) return null;
      body.class = "open";
    }
    return body;
  }

  function shareUrl(code) {
    try { return (typeof Native !== "undefined" && Native.shareBase ? Native.shareBase() : location.origin + location.pathname) + "#share=" + code; }
    catch (_) { return null; }
  }

  function encode(kind, payload) {
    const meta = KINDS[kind];
    if (!meta) return { ok: false, reason: "unknown-kind" };
    const body = envelope(kind, payload);
    if (!body) return { ok: false, reason: "invalid" };
    const text = JSON.stringify(body);
    const plain = enc().encode(text);
    if (plain.byteLength > MAX_DECODED_BYTES) return { ok: false, reason: "too-large" };
    const code = kind === "lap" ? meta.magic + ".l." + lapCode(body) : meta.magic + ".p." + bytesToB64url(plain);
    if (code.length > MAX_CODE_CHARS) return { ok: false, reason: "too-large" };
    return { ok: true, code, url: shareUrl(code), kind, envelope: body };
  }

  function codeFrom(value) {
    let input = String(value || "").trim();
    if (!/^APX[SLDC]1\./.test(input)) {
      const match = input.match(/(?:^|[#&])share=([^&]+)/);
      if (!match) return null;
      input = match[1];
    }
    try { input = decodeURIComponent(input); }
    catch (_) { return null; }
    return input.replace(/\s+/g, "");
  }

  function fromBody(body) {
    if (!body || body.v !== 1 || typeof body.kind !== "string") return CORRUPT;
    if (body.kind === "setup") {
      const env = envelope("setup", body);
      if (!env) return knownTeam(body.team) ? CORRUPT : { ok: false, reason: "unknown-team" };
      return { ok: true, kind: "setup", team: env.team, tune: env.tune };
    }
    if (body.kind === "livery") {
      if (!knownTeam(body.team)) return { ok: false, reason: "unknown-team" };
      const env = envelope("livery", body);
      if (!env) return CORRUPT;
      return { ok: true, kind: "livery", team: env.team, id: env.id, livery: env.livery || null };
    }
    if (body.kind === "daily" || body.kind === "lap") {
      if (!knownTrack(body.track)) return { ok: false, reason: "unknown-track" };
      const env = envelope(body.kind, body);
      if (!env) return CORRUPT;
      return Object.assign({ ok: true }, env);
    }
    return CORRUPT;
  }

  function decode(value) {
    const raw = String(value || "").trim();
    if (/^undo$/i.test(raw)) return { ok: true, kind: "undo" };   // SETTINGS › FILES paste only
    if (raw.startsWith("{")) {
      if (raw.length > MAX_DECODED_BYTES) return CORRUPT;
      try { return fromBody(JSON.parse(raw)); } catch (_) { return CORRUPT; }
    }
    const code = codeFrom(value);
    if (!code || code.length > MAX_CODE_CHARS) return CORRUPT;
    const parts = code.split(".");
    if (parts.length !== 3 || !MAGIC_OF[parts[0]]) return CORRUPT;
    if (parts[1] === "l") return MAGIC_OF[parts[0]] === "lap" ? fromBody(lapBody(parts[2])) : CORRUPT;
    if (parts[1] !== "p") return CORRUPT;
    try {
      const packed = b64urlToBytes(parts[2]);
      if (packed.byteLength > MAX_DECODED_BYTES) return CORRUPT;
      const body = JSON.parse(dec().decode(packed));
      if (body && body.kind && body.kind !== MAGIC_OF[parts[0]]) return CORRUPT;
      return fromBody(body);
    } catch (_) { return CORRUPT; }
  }

  function messageFor(result) {
    const AT = "SETTINGS › SAVES & DATA";
    if (result && result.ok) {
      const undo = " Your previous one is kept: paste UNDO in " + AT + " to restore it.";
      if (result.kind === "setup") return "Setup loaded — " + result.team.toUpperCase() + "." + undo;
      if (result.kind === "livery" && result.career) return "Livery loaded into your MY TEAM career. Your quick-race livery is unchanged.";
      if (result.kind === "livery") return "Livery loaded — " + result.team.toUpperCase() + "." + undo;
      if (result.kind === "undo") return "Share code undone — your previous setup / livery is back.";
      if (result.kind === "daily" && result.future) return "That daily challenge has not started for you yet — here is today's.";
      if (result.kind === "daily" && result.expired) return "That daily challenge has ended — here is today's.";
      if (result.kind === "daily") return "Daily challenge — " + (result.trackName || result.track).toUpperCase() + ".";
      if (result.kind === "lap") return "Lap challenge — " + trackLabel(result.track) + (result.time ? " · BEAT " + clock(result.time) : "") + ".";
    }
    if (result && result.reason === "unknown-team") return "That share code names a team this version does not know.";
    if (result && result.reason === "unknown-track") return "That share code names a circuit this version does not know.";
    if (result && result.reason === "livery-full") return "Livery not added — " + String(result.team || "").toUpperCase()
      + " is at the " + LIVERY_CAP + "-livery limit for share codes. Delete one in GARAGE › TEAM first.";
    if (result && result.reason === "career-save-failed") return "Livery not loaded — your MY TEAM career save could not be written. Nothing changed.";
    if (result && result.reason === "nothing-to-undo") return "There is no share code import to undo.";
    if (result && result.reason === "recovery-pending") return "Finish restoring your previous import first: paste UNDO in " + AT + ", then try the new code again.";
    if (result && result.reason === "undo-save-failed") return "Import stopped — your recovery copy could not be saved. Free browser storage, then try the code again.";
    if (result && result.reason === "import-save-failed") return "Import could not be saved completely. Your recovery copy is kept: free browser storage, then paste UNDO in " + AT + " before trying again.";
    if (result && result.reason === "undo-restore-failed") return "Restore could not be saved completely. Your recovery copy is kept: free browser storage, then paste UNDO again in " + AT + ".";
    if (result && result.reason === "undo-cleanup-failed") return "Your previous setup / livery was restored, but recovery cleanup failed. Free browser storage, then paste UNDO again in " + AT + " to finish.";
    return "That share code is incomplete or corrupt.";
  }

  function apply(decoded, hooks) {
    const h = hooks || {};
    const store = h.store;
    if (!decoded || !decoded.ok || !store) return { ok: false, reason: "no-store" };
    // Staging only — callers must never pass startRace here.
    if (typeof h.startRace === "function") { /* intentionally unused */ }
    if (decoded.kind === "undo") return undo(store);
    if (decoded.kind === "setup") {
      const failed = importValues(store, decoded, typeof SetupTune !== "undefined"
        ? { [SetupTune.keyFor(decoded.team)]: SetupTune.stamp(decoded.team, decoded.tune) }
        : { ["setup." + decoded.team]: decoded.tune });
      if (failed) return failed;
      if (typeof h.selectTeam === "function") h.selectTeam(decoded.team);
      if (typeof h.openGarage === "function") h.openGarage("share");
      return { ok: true, kind: "setup", team: decoded.team };
    }
    if (decoded.kind === "livery") {
      const customKey = "livery.custom." + decoded.team;
      // #5879 (decision a): a live MY TEAM career owns the custom car's paint; the quick-race keys stay untouched.
      const career = careerLiveryOwner(decoded.team);
      const read = (k, d) => (career ? career.identityValue(k, d) : store.get(k, d));
      let next = null;
      let selectedId = decoded.livery ? decoded.livery.id : decoded.id;
      if (decoded.livery) {
        const stored = read(customKey, []);
        const arr = Array.isArray(stored) ? stored : [];
        // A catalog id collision replaces an earlier import only for identical paint; else a fresh id.
        const incoming = CustomLiveries.normalizeImported(decoded.team, [decoded.livery], decoded.livery.id);
        const catalogCollision = incoming.repaired > 0;
        let replaceId = catalogCollision ? null : decoded.livery.id;
        if (catalogCollision) {
          const keys = Object.keys(decoded.livery).filter(k => k !== "id").sort();
          const same = arr.find(liv => liv && keys.length === Object.keys(liv).filter(k => k !== "id").length
            && keys.every(k => JSON.stringify(liv[k]) === JSON.stringify(decoded.livery[k])));
          if (same) { replaceId = same.id; selectedId = same.id; }
        }
        const kept = replaceId == null ? arr.slice() : arr.filter(l => !l || l.id !== replaceId);
        // A re-share replaces in place; a NEW livery at the cap is refused, never trimming the list.
        if (kept.length === arr.length && arr.length >= LIVERY_CAP) {
          return { ok: false, kind: "livery", reason: "livery-full", team: decoded.team };
        }
        next = kept.concat([replaceId && catalogCollision
          ? Object.assign({}, decoded.livery, { id: replaceId }) : decoded.livery]);
      }
      const values = {};
      if (next) {
        const normalized = CustomLiveries.normalizeImported(decoded.team, next, selectedId);
        next = normalized.liveries;
        selectedId = normalized.selectedId;
        values[customKey] = next;
      }
      selectedId = CustomLiveries.coherentImportedSelection(
        decoded.team, next || read(customKey, []), selectedId);
      // Select the stored livery (a crafted code could name another id).
      values["livery." + decoded.team] = selectedId;
      if (career) {
        // The career save path reports a real write outcome; a refused or non-durable save is not "loaded".
        if (!career.setIdentityValues(values)) return { ok: false, kind: "livery", team: decoded.team, reason: "career-save-failed" };
        if (typeof h.openGarage === "function") h.openGarage("share");
        return { ok: true, kind: "livery", team: decoded.team, career: true };
      }
      const failed = importValues(store, decoded, values);
      if (failed) return failed;
      if (typeof h.selectTeam === "function") h.selectTeam(decoded.team);
      if (typeof h.openGarage === "function") h.openGarage("share");
      return { ok: true, kind: "livery", team: decoded.team };
    }
    if (decoded.kind === "lap") {
      // Stage only: today's Daily, else free play; never a past day (record() resets the streak).
      if (decoded.day && decoded.day === h.today) { if (typeof h.openDaily === "function") h.openDaily(decoded, { kind: "daily", day: h.today, mode: decoded.class === "open" ? "open" : "standard" }); }
      else if (typeof h.openTrack === "function") h.openTrack(decoded);
      return { ok: true, kind: "lap", track: decoded.track, day: decoded.day || null, time: decoded.time || null };
    }
    if (decoded.kind === "daily") {
      let expired = false, future = false;
      if (h.today && decoded.day) {
        if (decoded.day < h.today) expired = true;
        else if (decoded.day > h.today) future = true;
      }
      const mode = !expired && !future && decoded.class === "open" ? "open" : "standard";
      if (typeof h.openDaily === "function") h.openDaily(decoded, { kind: "daily", day: h.today || decoded.day, mode });
      return { ...decoded, expired, future };
    }
    return CORRUPT;
  }

  function careerLiveryOwner(team) {
    if (team !== "custom" || typeof Career === "undefined" || !Career.inCareer || !Career.inCareer()) return null;
    const c = Career.data && Career.data();
    return c && c.flavour === "myteam" && Career.setIdentityValues && Career.identityValue ? Career : null;
  }
  // Undo of setup/livery codes: keys, the values before the first link (null = absent), next = what links wrote (#5896).
  function durableSet(store, key, value) {
    try { return store.set(key, value) === true; }
    catch (_) { return false; }
  }
  function restoreValues(store, rec) {
    let complete = true;
    for (const k of rec.keys) {
      if (!/^(?:(?:setup|livery(?:\.custom)?)\.|careerSetup\.[a-z0-9_-]+\.\d+\.)[a-z0-9_-]+$/.test(String(k))) continue;
      const v = Object.prototype.hasOwnProperty.call(rec.prev, k) ? rec.prev[k] : null;
      // Try every key; on a failure the record stays for a retry.
      if (!durableSet(store, k, v == null ? undefined : v)) complete = false;
    }
    return complete;
  }
  // What the player STORED, not get()'s default fallback: undo must not pin a default (#2191).
  function storedOf(store, k) {
    const v = typeof store.getStored === "function" ? store.getStored(k) : store.get(k, null);
    return v === undefined ? null : v;
  }
  const same = (a, b) => JSON.stringify(a == null ? null : a) === JSON.stringify(b == null ? null : b);
  const own = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
  function importValues(store, decoded, values) {
    const keys = Object.keys(values);
    const current = {};
    for (const k of keys) current[k] = storedOf(store, k);
    // #5896: a no-op link keeps the undo record; a key still at the last link's value keeps its original.
    if (keys.every(k => same(current[k], values[k]))) return null;
    const oldUndo = store.get(UNDO_KEY, undefined);
    const failed = reason => ({ ok: false, kind: decoded.kind, team: decoded.team, reason });
    if (oldUndo && oldUndo.pending === true) return failed("recovery-pending");
    const prev = {}, next = {}, recKeys = [];
    const old = oldUndo && Array.isArray(oldUndo.keys) && oldUndo.prev && oldUndo.next
      && typeof oldUndo.prev === "object" && typeof oldUndo.next === "object" ? oldUndo : null;
    for (const k of old ? old.keys : []) {
      if (!own(old.prev, k) || !own(old.next, k) || recKeys.includes(k)) continue;
      if (!same(own(current, k) ? current[k] : storedOf(store, k), old.next[k])) continue;
      prev[k] = old.prev[k]; next[k] = old.next[k]; recKeys.push(k);
    }
    for (const k of keys) {
      if (!own(prev, k)) { prev[k] = current[k]; recKeys.push(k); }
      next[k] = values[k];
    }
    const rec = { keys: recKeys, prev, next, at: Date.now(), pending: true };
    const rollback = { keys, prev: current };
    if (!durableSet(store, UNDO_KEY, rec)) {
      // GameStore caches refused writes (SAVE RETRY replays them): put the old record back.
      durableSet(store, UNDO_KEY, oldUndo);
      return failed("undo-save-failed");
    }
    for (const k of keys) {
      if (!durableSet(store, k, values[k])) {
        // A quota failure must not look loaded; a refused rollback keeps the durable backup.
        restoreValues(store, rollback);
        return failed("import-save-failed");
      }
    }
    if (!durableSet(store, UNDO_KEY, Object.assign({}, rec, { pending: false }))) {
      // Still pending: restore the cached record so no import replaces the only originals.
      durableSet(store, UNDO_KEY, rec);
      restoreValues(store, rollback);
      return failed("import-save-failed");
    }
    return null;
  }
  function undo(store) {
    const rec = store && store.get(UNDO_KEY, null);
    if (!rec || !Array.isArray(rec.keys) || !rec.prev || typeof rec.prev !== "object") {
      return { ok: false, kind: "undo", reason: "nothing-to-undo" };
    }
    // As with consecutive links (#5896), a garage edit confirms that import.
    // Persist only the remaining keys so a retry cannot overwrite the edit.
    // A partial restore must still finish, and legacy records lack next.
    let keys = rec.keys;
    if (!rec.pending && rec.next) {
      const changed = new Set(keys.filter(k => own(rec.next, k) && !same(storedOf(store, k), rec.next[k])));
      // A previous selection may no longer exist in an edited paint library.
      for (const k of changed) if (typeof k === "string" && k.startsWith("livery.custom.")) changed.add(k.replace("livery.custom.", "livery."));
      keys = keys.filter(k => !changed.has(k));
    }
    const pending = Object.assign({}, rec, { keys, pending: true });
    if (!durableSet(store, UNDO_KEY, pending)) {
      durableSet(store, UNDO_KEY, rec);
      return { ok: false, kind: "undo", reason: "undo-restore-failed" };
    }
    if (!restoreValues(store, pending)) return { ok: false, kind: "undo", reason: "undo-restore-failed" };
    if (!durableSet(store, UNDO_KEY, undefined)) {
      // A failed removal evicts the cached record: reinstate it so UNDO can retry.
      durableSet(store, UNDO_KEY, pending);
      return { ok: false, kind: "undo", reason: "undo-cleanup-failed" };
    }
    return keys.length ? { ok: true, kind: "undo" } : { ok: false, kind: "undo", reason: "nothing-to-undo" };
  }

  function hashCode(hash) {
    const match = String(hash || "").match(/(?:^#|&)share=([^&]+)/);
    return match ? match[1] : null;
  }
  function withoutShare(href) {
    try {
      const url = new URL(String(href));
      const kept = String(url.hash || "").replace(/^#/, "").split("&")
        .filter(part => part && !/^share=/.test(part));
      url.hash = kept.join("&");
      return url.href;
    } catch (_) { return null; }
  }

  let hashGeneration = 0;
  async function consumeHash(opts) {
    const mine = ++hashGeneration;
    const raw = typeof location !== "undefined" ? hashCode(location.hash) : null;
    if (!raw) return null;
    let result = decode(raw);
    if (result.kind === "undo") result = CORRUPT;   // UNDO is a pasted word, never a link
    if (mine !== hashGeneration || hashCode(location.hash) !== raw ||
        (opts && typeof opts.valid === "function" && !opts.valid())) return null;
    let applied = null;
    if (result.ok && opts && typeof opts.apply === "function") applied = opts.apply(result);
    // A refused apply keeps #share= so a reload can retry after freeing storage or a slot.
    const keepShareHash = applied && applied.ok === false;
    if (!keepShareHash) try {
      const next = withoutShare(location.href);
      if (next && typeof history !== "undefined" && history.replaceState) {
        history.replaceState(history.state, "", next);
      }
    } catch (_) { /* guest apply still works */ }
    const notify = opts && opts.notify;
    // Applying adds outcomes such as expiry or a refused write to the decoded payload.
    const shown = applied || result;
    if (typeof notify === "function") notify(messageFor(shown), shown, applied);
    return result;
  }

  // CONTINUE re-opens the FREE picker: only free play's flow is kept (season/career have own doors, 6-F3).
  const FREE_FLOW = "gp";
  /** A time trial's lap in seconds, else null (a race, or a row saved before #16327). */
  const lapOf = (row) => (row.session === "tt" && typeof row.time === "number" && isFinite(row.time) && row.time > 0 ? row.time : null);
  function recordSession(store, snap) {
    if (!store || !snap || typeof snap.trackId !== "string" || !snap.trackId) return false;
    const session = snap.session === "tt" ? "tt" : "race";
    const row = {
      trackId: snap.trackId,
      session,
      flow: FREE_FLOW,
      trackName: typeof snap.trackName === "string" ? snap.trackName.slice(0, 64) : null,
      at: typeof snap.at === "number" && isFinite(snap.at) ? snap.at : Date.now(),
      time: lapOf(snap),
    };
    store.set(LAST_KEY, row);
    return true;
  }
  function lastSession(store) {
    if (!store) return null;
    const raw = store.get(LAST_KEY, null);
    if (!raw || typeof raw !== "object" || typeof raw.trackId !== "string") return null;
    if (!knownTrack(raw.trackId)) return null;
    return {
      trackId: raw.trackId,
      session: raw.session === "tt" ? "tt" : "race",
      flow: FREE_FLOW,
      trackName: typeof raw.trackName === "string" ? raw.trackName : null,
      at: typeof raw.at === "number" ? raw.at : 0,
      time: lapOf(raw),
    };
  }

  /** Continue-card priority after career: today's daily streak, else lastSession.
      No past-day card: every Daily door (picker chip, share codes) replays only
      today, so a YESTERDAY card opened a different circuit than it named (#2155). */
  function continueHint(G) {
    if (!G) return null;
    if (typeof Career !== "undefined") {
      const c = Career.data ? (Career.data() || (Career.load && Career.load())) : null;
      if (c) {
        // The save's stamped calendar, as the career hub reads it — not this build's (#2160).
        const cal = Career.calendar ? Career.calendar()
          : (typeof Tracks !== "undefined" && Tracks.SEASON) || [];
        const next = cal[c.season.round];
        const myTeam = c.flavour === "myteam";
        const team = myTeam ? c.myTeamIdentity?.customTeam?.name
          : typeof Teams !== "undefined" ? Teams.LIST.find(t => t.id === c.team)?.name : null;
        const round = c.season.round + 1;
        const hire = Career.hirePending?.();
        const step = c.ended ? "CAREER COMPLETE" : hire ? "SIGN A TEAMMATE" : c.offers?.length ? "REVIEW CONTRACT OFFERS" : !next ? "REVIEW " + c.year + " SEASON" : "R" + round + " · " + next.name;
        return {
          kind: "career",
          title: myTeam ? "CONTINUE MY TEAM" : "CONTINUE CAREER",
          sub: (step + (team ? " · " + team : "")).toUpperCase(),
          detail: (team ? team + ", " : "") + (!c.ended && next && !c.offers?.length && !hire
            ? "round " + round + " of " + cal.length + ", " + next.name : step.toLowerCase()),
        };
      }
    }
    if (G.daily && typeof DailyChallenge !== "undefined") {
      const day = G.daily.dayKey();
      const streak = G.daily.liveStreak ? G.daily.liveStreak() : 0;
      const today = G.daily.today ? G.daily.today() : null;
      const todayDone = !!(today && today.best != null);
      if (streak > 0 && !todayDone) {
        const p = DailyChallenge.plan(day);
        return { kind: "daily", day, sub: p.trackName.toUpperCase() + " · STREAK " + streak };
      }
    }
    const last = lastSession(G.store);
    if (last) {
      const name = (last.trackName || last.trackId).toUpperCase();
      if (last.time) {   // the button starts this one (js/ui/title-menu.js), so its name says so
        const sub = name + " · " + clock(last.time, 1);
        return { kind: "session", session: last, sub, detail: sub + ", start this time trial" };
      }
      const mode = last.session === "tt" ? "TIME TRIAL" : "RACE";
      return { kind: "session", session: last, sub: name + " · " + mode };
    }
    return null;
  }

  // KINDS / LAST_KEY / UNDO_KEY stay module-local (codec + undo bag).
  // clock is the one lap formatter (m:ss.mmm). ShareCardData.lapTime reads it at call time.
  return {
    encode, decode, apply, undo, consumeHash, withoutShare, messageFor,
    recordSession, lastSession, continueHint, clock, bytesToB64url, b64urlToBytes,
  };
})();
Object.freeze(ShareCode);
if (typeof module !== "undefined" && module.exports) module.exports = ShareCode;
