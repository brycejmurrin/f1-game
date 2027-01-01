/* CareerRestorePoints — bounded local history at explicit round/import boundaries.
   This is local storage, not an off-device backup; clearing site data removes it. */
const CareerRestorePoints = (function () {
  "use strict";
  const LIMIT = 3, PROGRESS_BYTES = 128 * 1024, IDENTITY_BYTES = 800000, OPEN_MS = 4000, TX_MS = 8000;
  const SNAPSHOT_BYTES = PROGRESS_BYTES + IDENTITY_BYTES;
  const SLOT_RE = /^(driver|myteam)\.[0-2]$/;
  // A SLOT'S SETUP SHEETS ride with its point (#7937 m3): careerSetup.<f>.<i>.<team> under the career
  // file's bounds (CareerBackup.sheetValue: team id pattern, 4 KB a sheet, 12 a slot), in their own
  // budget beside the snapshot's. A point without `setups` (taken before m3) leaves the sheets alone.
  const SHEET_PREFIX = "careerSetup.", SHEET_TEAM_RE = /^[A-Za-z0-9_-]{1,64}$/, SHEET_CHARS = 4096, SHEETS = 12;
  const SETUP_BYTES = SHEETS * (SHEET_CHARS + 80) * 2;
  function create(opts) {
    opts = opts || {};
    const store = opts.store || (typeof GameStore !== "undefined" && GameStore.store);
    // Browser storage getters may throw, and policy can recover without reload.
    const safe = (read) => { try { return read(); } catch (_) { return null; } };
    const getDisk = () => safe(() => opts.localStorage || (typeof localStorage !== "undefined" && localStorage));
    const now = opts.now || (() => Date.now());
    const previews = new WeakMap();
    let opening = null, handle = null, sequence = 0;
    // iOS drops the connection behind a suspended page, often with no close
    // event: a throwing transaction() or an UnknownError abort is the only
    // sign. Forget that handle and run the operation once more on a fresh one.
    const LOST = { lost: true };
    const lost = (e) => !!e && (e.name === "InvalidStateError" || e.name === "UnknownError");
    const ended = (tx, ev) => lost(tx.error) || lost(ev?.target?.error);
    function invalidate(db) {
      if (handle !== db) return;
      handle = null; opening = null;
      try { db.close(); } catch (_) { /* already closed */ }
    }
    async function withDb(run, unavailable, failed) {
      for (let attempt = 0; attempt < 2; attempt++) {
        const db = await open(); if (!db) return unavailable;
        const out = await new Promise((resolve) => { try { run(db, resolve); } catch (_) { resolve(LOST); } });
        if (out !== LOST) return out;
        invalidate(db);
      }
      return failed;
    }
    const priorTo = new WeakMap();   // capture() result -> the stored rows before it, unread until uncapture()
    const claimed = new Set();       // ids of points a capture with another reason was told already hold its save
    const captureHealth = new Map(), captureOwners = new Map();
    function health() {
      return [...captureHealth].map(([key, value]) => Object.assign({ flavour: key.split(".")[0], slot: +key.split(".")[1] }, value));
    }
    function slotKey(flavour, i) { const key = flavour + "." + i; return SLOT_RE.test(key) ? key : null; }
    // Every stored sheet key of slot f:i (any value), sorted; null when the store cannot list keys.
    const pre = (flavour, i) => SHEET_PREFIX + flavour + "." + i + ".";
    function heldSheets(prefix) {
      if (!store || typeof store.knownKeys !== "function") return null;
      return store.knownKeys().filter((k) => k.indexOf(prefix) === 0 && store.get(k, null) != null).sort();
    }
    const plainObj = (v) => !!v && typeof v === "object" && !Array.isArray(v) && !Object.hasOwn(v, "__proto__");
    const sheetOk = (team, v) => SHEET_TEAM_RE.test(team) && plainObj(v) && JSON.stringify(v).length <= SHEET_CHARS;
    // The slot's sheets as one JSON string ({ <team>: sheet }, teams sorted), or undefined when the point
    // cannot hold them ALL: the store cannot list keys, or one is out of bounds (team id, 4 KB, past the 12th).
    // A point without `setups` leaves the sheets alone on restore, so it never removes a sheet it did not keep.
    function captureSheets(flavour, i) {
      const prefix = pre(flavour, i), keys = heldSheets(prefix), out = {};
      if (!keys || keys.length > SHEETS) return undefined;
      for (const k of keys) {
        const team = k.slice(prefix.length), v = store.get(k, null);
        if (!sheetOk(team, v)) return undefined;
        out[team] = v;
      }
      return JSON.stringify(out);
    }
    // A stored point's `setups` back as { <team>: sheet }, or null when it is out of bounds.
    function parseSheets(text) {
      if (typeof text !== "string" || text.length * 2 > SETUP_BYTES) return null;
      const v = parse(text), teams = plainObj(v) ? Object.keys(v) : null;
      return teams && teams.length <= SHEETS && teams.every((t) => sheetOk(t, v[t])) ? v : null;
    }
    const sheetRevs = (flavour, i) => (heldSheets(pre(flavour, i)) || []).map((k) => k + "@" + store.keyRevision(k)).join("|");
    function refused(reason) { return { ok: false, durable: false, reason }; }
    function open() {
      if (opening) return opening;
      const idb = safe(() => opts.indexedDB || (typeof indexedDB !== "undefined" && indexedDB));
      if (!idb) return Promise.resolve(null);
      opening = new Promise((resolve) => {
        let settled = false, timer = null;
        const finish = (db) => {
          if (settled) { if (db) { try { db.close(); } catch (_) { /* late handle */ } } return; }
          settled = true; if (timer !== null) clearTimeout(timer);
          if (db) { handle = db; db.onclose = db.onversionchange = () => invalidate(db); }
          resolve(db);
        };
        try {
          const r = idb.open("apex26-restore-points", 1);
          r.onupgradeneeded = () => { if (!r.result.objectStoreNames.contains("slots")) r.result.createObjectStore("slots", { keyPath: "k" }); };
          r.onsuccess = () => finish(r.result);
          r.onerror = r.onblocked = () => finish(null);
          timer = setTimeout(() => finish(null), OPEN_MS);
        } catch (_) { finish(null); }
      }).then((db) => { if (!db) opening = null; return db; });
      return opening;
    }
    function withinBudget(data, raw, flavour) {
      const bytes = raw.length * 2;
      if (bytes <= PROGRESS_BYTES) return true;
      if (bytes > SNAPSHOT_BYTES || flavour !== "myteam" || typeof CareerTeamIdentity === "undefined") return false;
      const logo = data.myTeamIdentity && data.myTeamIdentity.customLogo;
      // Only a supported, unchanged emblem earns the authored identity budget.
      // Progress and arbitrary extra fields retain their original bounded budget.
      return typeof logo === "string" && logo.length * 2 <= IDENTITY_BYTES &&
        CareerTeamIdentity.value("customLogo", logo) === logo && bytes - logo.length * 2 <= PROGRESS_BYTES;
    }
    function clean(data, flavour) {
      if (!data || typeof data !== "object" || Array.isArray(data)) return null;
      try {
        const raw = JSON.stringify(data);
        if (!withinBudget(data, raw, flavour)) return null;
        const copy = JSON.parse(raw), v = SaveMigrate.careerVersion(copy.v);
        if (v === null || SaveMigrate.newerBuild(copy) || (copy.flavour && copy.flavour !== flavour)) return null;
        copy.v = v;
        const migrated = SaveMigrate.migrateCareer(copy);
        if (!migrated || migrated.flavour !== flavour) return null;
        const json = JSON.stringify(migrated);
        return withinBudget(migrated, json, flavour) ? json : null;
      } catch (_) { return null; }
    }
    // Parses, but is no career of this flavour (#6604). A numeric v this build
    // can't read, a newer v or a save that is only too big is NOT damaged: it
    // still needs its snapshot, so capture() refuses it as before.
    function damaged(d, f) {
      if (d == null) return false;
      if (typeof d !== "object" || Array.isArray(d)) return true;
      const v = SaveMigrate.careerVersion(d.v);
      if (v === null) return typeof d.v !== "number";
      if (v > SaveMigrate.CAREER_V) return false;
      if (d.flavour && d.flavour !== f) return true;
      try { const m = SaveMigrate.migrateCareer(SaveMigrate.cloneJson(Object.assign({}, d, { v }))); return !m || m.flavour !== f; } catch (_) { return true; }
    }
    // validItems keeps each point's parse so list() never parses a row twice (#12466 P3).
    const parsedOf = new WeakMap();
    function summary(json, row) {
      const d = row && parsedOf.has(row) ? parsedOf.get(row) : JSON.parse(json), season = d.season || {};
      return { year: d.year, round: Number.isInteger(season.round) ? season.round : 0,
        team: typeof d.team === "string" ? d.team.slice(0, 64) : "", money: Number(d.money) || 0 };
    }
    async function capture(flavour, i, data, options) {
      const writer = store?.careerWriteStatus?.();
      if (writer && !writer.ok) return writer;
      const key = slotKey(flavour, i);
      if (!key) return refused("invalid-or-too-large");
      const reason = options?.reason;
      // The cheap boundary check runs before clean() serialises and migrates the save (#12466 P3).
      if (!["round", "before-import", "before-restore"].includes(reason)) return refused("explicit-boundary-required");
      const json = clean(data, flavour);
      const owner = (captureOwners.get(key) || 0) + 1; captureOwners.set(key, owner);
      captureHealth.set(key, { state: "saving", at: now(), boundary: reason, reason: null });
      const finish = (result) => {
        if (captureOwners.get(key) === owner) captureHealth.set(key, {
          state: result.ok && result.durable ? "saved" : "unavailable", at: now(), boundary: reason, reason: result.reason || null,
        });
        return result;
      };
      const setups = json && captureSheets(flavour, i);
      // An import or restore that replaces sheets must be reversible even when one exceeds the snapshot budget.
      if (!json || (options.requireSheets && setups === undefined)) {
        // A newer build's save has no faithful copy here: migrating it would lose its team (#16298).
        return finish(refused(!json && safe(() => SaveMigrate.newerBuild(data)) ? "newer-version" : "invalid-or-too-large"));
      }
      return finish(await change(key, (stored) => {
        const items = validItems(stored, LIMIT - 1);
        if (items[0] && items[0].json === json && items[0].setups === setups) {
          if (items[0].reason !== reason) claimed.add(items[0].id);
          return { result: { ok: true, durable: true, id: items[0].id, duplicate: true } };
        }
        const at = now(), id = at.toString(36) + "-" + (++sequence).toString(36) + "-" + Math.random().toString(36).slice(2, 8);
        const result = { ok: true, durable: true, id };
        priorTo.set(result, stored);
        items.unshift(setups === undefined ? { id, at, reason, json } : { id, at, reason, json, setups });
        return { result, items };
      }));
    }
    // Take back a capture whose restore or import wrote nothing: the points before it return, under any taken
    // since (#15494, #15523). Two captures of one slot are taken back newest first, one after the other.
    // Best effort: if this write fails too, the history stays as the capture left it and the result says so.
    async function uncapture(flavour, i, saved) {
      const key = slotKey(flavour, i);
      if (!key || !saved || !priorTo.has(saved)) return { ok: true, durable: true };   // nothing captured, or a duplicate that added no point
      return change(key, (stored) => {
        const items = validItems(stored), at = items.findIndex((x) => x.id === saved.id);
        // Newer points may have pushed ours out already, or another capture relies on it: leave that history alone.
        return { result: { ok: true, durable: true }, items: at < 0 || claimed.has(saved.id) ? null : items.slice(0, at).concat(validItems(priorTo.get(saved))).slice(0, LIMIT) };
      });
    }
    // One transaction over a slot's stored points: edit(stored) returns { result, items? }; no items writes nothing.
    function change(key, edit) {
      return withDb((db, resolve) => {
        let result = null, settled = false;
        const done = (value) => {
          if (settled) return;
          settled = true; clearTimeout(timer);
          resolve(value);
        };
        let timer = setTimeout(() => done(refused("history-write-failed")), TX_MS);
        const tx = db.transaction("slots", "readwrite"), os = tx.objectStore("slots"), req = os.get(key);
        req.onsuccess = () => {
          const out = edit(req.result?.items);
          if (out.items) os.put({ k: key, items: out.items });
          result = out.result;
        };
        tx.oncomplete = () => done(result || refused("history-write-failed"));
        tx.onerror = tx.onabort = (ev) => done(ended(tx, ev) ? LOST : refused("history-write-failed"));
      }, refused("history-unavailable"), refused("history-write-failed"));
    }
    // Structural only: a point this build cannot read (a newer v after a downgrade) stays
    // stored, so capture() keeps it; preview/restore refuse it through clean().
    function validItems(items, capacity = LIMIT) {
      if (!Array.isArray(items)) return [];
      let remaining = capacity;
      return items.slice(0, LIMIT).filter((x) => {
        if (!remaining || !x || typeof x.id !== "string" || x.id.length > 96 ||
            !Number.isFinite(x.at) || typeof x.json !== "string" || x.json.length * 2 > SNAPSHOT_BYTES ||
            (x.setups !== undefined && parseSheets(x.setups) === null) ||
            !keepParse(x)) return false;
        remaining--;
        return true;
      });
    }
    function parse(json) { try { return JSON.parse(json); } catch (_) { return null; } }
    function keepParse(x) { const d = parse(x.json); if (d === null) return false; parsedOf.set(x, d); return true; }
    async function read(flavour, i) {
      const key = slotKey(flavour, i); if (!key) return { ok: false, reason: "invalid-slot", items: [] };
      const failed = { ok: false, reason: "history-read-failed", items: [] };
      return withDb((db, resolve) => {
        const tx = db.transaction("slots", "readonly"), r = tx.objectStore("slots").get(key);
        r.onsuccess = () => resolve({ ok: true, items: validItems(r.result?.items) });
        r.onerror = (ev) => resolve(ended(tx, ev) ? LOST : failed);
      }, { ok: false, reason: "history-unavailable", items: [] }, failed);
    }
    async function list(flavour, i) {
      const r = await read(flavour, i);
      return { ok: r.ok, reason: r.reason || null, items: r.items.map((x) => ({ id: x.id, at: x.at, reason: x.reason, bytes: x.json.length * 2, summary: summary(x.json, x) })) };
    }
    function engaged() {
      return opts.inCareer ? opts.inCareer() : typeof Career !== "undefined" && Career.inCareer && Career.inCareer();
    }
    async function preview(flavour, i, id) {
      const disk = getDisk();
      if (!store || !disk || engaged()) return refused(engaged() ? "leave-career-first" : "storage-unavailable");
      const r = await read(flavour, i), row = r.items.find((x) => x.id === id);
      if (!r.ok || !row) return refused(r.reason || "point-missing");
      const key = "career." + slotKey(flavour, i);
      try {
        const raw = disk.getItem("apex26." + key), current = store.get(key, null);
        const currentDamaged = damaged(current, flavour);
        const token = Object.freeze({ ok: true, flavour, slot: i, id, currentDamaged,
          current: current && !currentDamaged ? summary(JSON.stringify(current)) : null, point: summary(row.json, row), at: row.at, reason: row.reason });
        previews.set(token, { key, revision: store.keyRevision(key), raw, session: JSON.stringify(current), json: row.json,
          setups: row.setups, sheets: sheetRevs(flavour, i) });
        return token;
      } catch (_) { return refused("storage-unavailable"); }
    }
    async function restore(token) {
      const p = token && previews.get(token);
      if (!p) return refused("preview-required");
      previews.delete(token);
      if (engaged()) return refused("leave-career-first");
      const writer = store?.careerWriteStatus?.();
      if (writer && !writer.ok) return writer;
      try {
        const disk = getDisk();
        if (!disk) return refused("storage-unavailable");
        // The slot's sheets are pinned with it (#7937 m3): one saved, removed or added since the preview refuses too.
        const unchanged = () => store.keyRevision(p.key) === p.revision && disk.getItem("apex26." + p.key) === p.raw &&
          JSON.stringify(store.get(p.key, null)) === p.session && sheetRevs(token.flavour, token.slot) === p.sheets;
        if (!unchanged()) return refused("slot-changed");
        // Validate first: capturing the current slot can evict the selected point from a full history (#15449).
        const value = parse(p.json), checked = clean(value, token.flavour);
        if (!checked) return refused(SaveMigrate.newerBuild(value) ? "newer-version" : "invalid-point");
        const sheets = p.setups === undefined ? null : parseSheets(p.setups);
        if (p.setups !== undefined && !sheets) return refused("invalid-point");
        // Keep the value being replaced when possible; failure to retain it is
        // explicit and prevents an undo operation from silently losing its undo.
        // A damaged slot can't be kept: skip its snapshot and say so (#6604).
        const current = parse(p.session), snapshot = damaged(current, token.flavour) ? "skipped-damaged" : null;
        let saved = null;
        const undone = async (result) => { await uncapture(token.flavour, token.slot, saved); return result; };
        if (current && !snapshot) {
          saved = await capture(token.flavour, token.slot, current, { reason: "before-restore", requireSheets: p.setups !== undefined });
          if (!saved.ok) return saved;
        }
        if (engaged()) return undone(refused("leave-career-first"));
        if (!unchanged()) return refused("slot-changed");   // something replaced the slot: the copy is its undo
        const result = store.write(p.key, JSON.parse(checked), { requireDurable: true });
        // Otherwise a small sheet write or deletion can outlive a failed slot write.
        if (!result.durable) return undone(Object.assign({}, result, { ok: false, reloadRequired: false }));
        // The point's sheets follow the slot: each written back, every other one of the slot removed.
        if (result.ok && sheets) {
          const prefix = pre(token.flavour, token.slot);
          const writes = Object.keys(sheets).sort().map((team) => [prefix + team, sheets[team]]);
          for (const k of heldSheets(prefix) || []) if (!Object.hasOwn(sheets, k.slice(prefix.length))) writes.push([k, undefined]);
          // The career key is written: a sheet the store refuses now is reported by name (sheetsFailed), never silent.
          const bad = [];
          for (const [k, v] of writes) {
            const r = store.write(k, v);
            if (!r.ok || r.durable === false) bad.push(k);
            if (r.durable === false) { result.durable = false; result.reason = result.reason || r.reason; }
          }
          if (bad.length) return Object.assign({}, result, { ok: false, reason: "sheets-partial", sheetsFailed: bad,
            primaryDurable: true, reloadRequired: true });
        }
        if (result.ok && opts.onRestored) opts.onRestored(token.flavour, token.slot);
        return Object.assign({}, result, { reloadRequired: result.ok === true }, snapshot && { snapshot });
      } catch (_) { return refused("restore-failed"); }
    }
    return { capture, uncapture, list, preview, restore, health, limits: { perSlot: LIMIT, snapshotBytes: SNAPSHOT_BYTES, progressBytes: PROGRESS_BYTES, identityBytes: IDENTITY_BYTES, setupBytes: SETUP_BYTES, totalBytes: LIMIT * SNAPSHOT_BYTES * 6 } };   // sheets add at most setupBytes a point
  }
  let instance;
  const current = () => instance || (instance = create());
  return { create, capture: (...args) => current().capture(...args), uncapture: (...args) => current().uncapture(...args), list: (...args) => current().list(...args),
    preview: (...args) => current().preview(...args), restore: (...args) => current().restore(...args), health: () => current().health() };
})();
Object.freeze(CareerRestorePoints);
