/* Apex 26 — CAREER BACKUP: versioned export/import of all six career slots
   (plus optional standalone season / badges / daily and the MY TEAM
   identity). Ghosts stay out.
   SettingsExport deliberately excludes saves; the only other career dump is
   exportRecovery on the broken-storage banner. This is the deliberate backup
   path for origin / app-id moves (docs/PACKAGING.md, CAREER-BRAINSTORM §4 #3). */
const CareerBackup = (function () {
  "use strict";

  const FORMAT = "apex26-career-backup-v1";
  const MAX_BYTES = 5 * 1024 * 1024;

  function store() {
    return (typeof GameStore !== "undefined" && GameStore.store) ? GameStore.store : null;
  }
  function migrate(c) {
    if (typeof SaveMigrate !== "undefined" && SaveMigrate.migrateCareer) return SaveMigrate.migrateCareer(c);
    if (typeof GameStore !== "undefined" && GameStore.migrateCareer) return GameStore.migrateCareer(c);
    return null;
  }
  const isObj = M4.isObj;
  function log(level, msg) {
    if (typeof Log !== "undefined" && Log[level]) Log[level]("game", msg);
  }

  // Hostile-payload gate BEFORE migrateCareer: the ladder coerces NaN money to
  // 0, which would silently turn a poisoned file into a zero-credit career.
  // `rowFlavour` is the slot the file files it under; a driver career that
  // claims a MY TEAM row (a hand edit) would load as a driver save in that set.
  function versionOf(data) {
    if (!data || typeof SaveMigrate === "undefined" || !SaveMigrate.careerVersion) return null;
    return SaveMigrate.careerVersion(data.v);
  }
  function destinationVersionIssue(data) {
    if (!isObj(data) || !Object.prototype.hasOwnProperty.call(data, "v")) return null;
    const v = versionOf(data);
    if (v === null) return "invalid-version";
    return v > SaveMigrate.CAREER_V ? "newer-version" : null;
  }
  const inRange = (n, k) => Number.isFinite(n) && n >= 0 && n <= ((typeof SaveMigrate !== "undefined" && SaveMigrate.LIMITS || {})[k] ?? Infinity);
  function slotPayloadOk(data, rowFlavour) {
    if (data == null) return { ok: true };
    if (Array.isArray(data)) return { ok: false, reason: "slot-not-object" };
    if (!isObj(data)) return { ok: false, reason: "slot-not-object" };
    const version = versionOf(data);
    if (version === null) return { ok: false, reason: "invalid-version" };
    if (version > SaveMigrate.CAREER_V) return { ok: false, reason: "newer-version" };
    if (data.flavour != null && Career.flavourIn(data.flavour) !== Career.flavourIn(rowFlavour)) {
      return { ok: false, reason: "flavour-mismatch" };
    }
    if (Object.prototype.hasOwnProperty.call(data, "money")) {
      const m = data.money;
      if (typeof m === "number" && !Number.isFinite(m)) return { ok: false, reason: "nan-money" };
      if (m != null && typeof m !== "number" && typeof m !== "string") return { ok: false, reason: "nan-money" };
      if (typeof m === "string" && m !== "" && !Number.isFinite(Number(m))) return { ok: false, reason: "nan-money" };
      if (m != null && m !== "" && !inRange(Number(m), "MONEY_MAX")) return { ok: false, reason: "money-range" };
    }
    // Every salary paid out (deal, offers, hire, its ask); scalars only, migrateCareer coerces the rest.
    const rows = (a) => (Array.isArray(a) ? a.filter(isObj) : []);
    const pay = [data.deal && data.deal.salary, ...rows(data.offers).map((o) => o.salary),
      ...rows(data.roster).flatMap((d) => [d.salary, isObj(d.pending) ? d.pending.ask : null])];
    if (pay.some((v) => (typeof v === "number" || (typeof v === "string" && v !== "" && Number.isFinite(+v))) && !inRange(+v, "SALARY_MAX"))) return { ok: false, reason: "salary-range" };
    if (data.season != null && (typeof data.season !== "object" || Array.isArray(data.season))) {
      return { ok: false, reason: "season-not-object" };
    }
    if (data.driver != null && (typeof data.driver !== "object" || Array.isArray(data.driver))) {
      return { ok: false, reason: "driver-not-object" };
    }
    // Driver identity is rendered in title/cards and used as a rating key. A
    // JSON object in `code` (or a non-string name) survives JSON.parse but
    // throws during template interpolation, after apply() has already written
    // the slot. Validate the scalar leaves before any persistence instead of
    // allowing an import to brick the career screen.
    if (data.driver != null) {
      const d = data.driver;
      if (Object.prototype.hasOwnProperty.call(d, "name") && typeof d.name !== "string") {
        return { ok: false, reason: "driver-name" };
      }
      if (Object.prototype.hasOwnProperty.call(d, "code") && typeof d.code !== "string") {
        return { ok: false, reason: "driver-code" };
      }
      if (Object.prototype.hasOwnProperty.call(d, "num")
          && (typeof d.num !== "number" || !Number.isFinite(d.num))) {
        return { ok: false, reason: "driver-num" };
      }
    }
    if (data.fitted != null && (typeof data.fitted !== "object" || Array.isArray(data.fitted))) {
      return { ok: false, reason: "fitted-not-object" };
    }
    // team and year are interpolated into the import card; an object with a
    // hostile toString throws "Cannot convert object to primitive value" there.
    if (data.team != null && typeof data.team !== "string") return { ok: false, reason: "team-not-string" };
    if (data.year != null && (typeof data.year !== "number" || !Number.isFinite(data.year))) {
      return { ok: false, reason: "year-not-number" };
    }
    const ct = data.myTeamIdentity && data.myTeamIdentity.customTeam;
    if (ct != null && (!isObj(ct) || (ct.name != null && typeof ct.name !== "string"))) {
      return { ok: false, reason: "custom-team-name" };
    }
    return { ok: true };
  }

  function readSlotRaw(f, i) {
    const s = store();
    if (!s) return null;
    const v = s.get(Career.slotKey(f, i), null);
    return v == null ? null : v;
  }

  // A SLOT'S SETUP SHEETS (#7937 m1): careerSetup.<f>.<i>.<team> (SetupTune.keyFor, #5036) is the
  // career's own sheet, so the career file carries it as the row's `setups` ({ <team>: sheet }).
  // The bounds are the save registry's key pattern and garageValue's 4 KB, plus a per-row count.
  // A slot with no sheet gets no `setups` key, so a file without sheets is byte-identical to before.
  const SHEET_PREFIX = "careerSetup.";
  const SHEET_TEAM_RE = /^[A-Za-z0-9_-]{1,64}$/;
  const SHEET_MAX_BYTES = 4096;
  const SHEETS_PER_SLOT = 12;
  /** The sheet as stored (a clone), or undefined when its team id or value is out of bounds. */
  function sheetValue(team, v) {
    if (typeof team !== "string" || !SHEET_TEAM_RE.test(team) || !isObj(v) || own(v, "__proto__")) return undefined;
    let text;
    try { text = JSON.stringify(v); } catch (_) { return undefined; }
    return text.length <= SHEET_MAX_BYTES ? JSON.parse(text) : undefined;
  }
  /** Why a row's `setups` is refused, or null (absent counts as none). */
  function setupsReason(setups) {
    if (setups == null) return null;
    if (!isObj(setups) || own(setups, "__proto__")) return "setups-not-object";
    const teams = Object.keys(setups);
    if (teams.length > SHEETS_PER_SLOT) return "too-many-setups";
    return teams.every((t) => sheetValue(t, setups[t]) !== undefined) ? null : "setup-invalid";
  }
  /** Every in-bounds sheet stored for slot f:i that carries `seed` (the slot career's: SetupTune.stored ignores
   *  any other, so an earlier career's leftover stays out), team ids sorted; null when there is none. */
  function slotSheets(f, i, seed) {
    const s = store();
    if (!s || typeof s.knownKeys !== "function") return null;
    const prefix = SHEET_PREFIX + f + "." + i + ".";
    const teams = s.knownKeys().filter((k) => k.indexOf(prefix) === 0).map((k) => k.slice(prefix.length)).sort();
    const out = {};
    let n = 0;
    for (const team of teams) {
      if (n >= SHEETS_PER_SLOT) { log("warn", "career backup: " + prefix + "* has more than " + SHEETS_PER_SLOT + " sheets; the rest stay out"); break; }
      const v = sheetValue(team, s.get(prefix + team, null));
      if (v === undefined || v.seed !== seed) continue;
      out[team] = v;
      n++;
    }
    return n ? out : null;
  }

  // IMPORT RE-KEYS THE SHEETS (#7937 m2): a row's `setups` land at careerSetup.<f>.<dst>.<team> for the
  // DESTINATION slot, and every other careerSetup.<f>.<dst>.* key goes, so the slot holds exactly the
  // file's sheets. Their revisions are pinned beside the slot's (applyWithUndo pins them at the dry run):
  // a sheet saved, removed or added meanwhile refuses the import as a conflict, like the slot itself.
  /** { writes, removes, revs } for slot f:i, or null when a pinned sheet moved since `pinned` was taken. */
  function sheetPlan(s, f, i, setups, pinned) {
    const prefix = SHEET_PREFIX + f + "." + i + ".";
    const incoming = {};
    if (isObj(setups)) for (const team of Object.keys(setups)) {
      const v = sheetValue(team, setups[team]);
      if (v !== undefined) incoming[prefix + team] = v;
    }
    const held = s && typeof s.knownKeys === "function"
      ? s.knownKeys().filter((k) => k.indexOf(prefix) === 0 && s.get(k, null) != null) : [];
    const keys = Array.from(new Set(held.concat(Object.keys(incoming)))).sort();
    const revs = {};
    for (const k of keys) revs[k] = s && s.keyRevision ? s.keyRevision(k) : null;
    if (pinned && (Object.keys(pinned).length !== keys.length || keys.some((k) => !own(pinned, k) || pinned[k] !== revs[k]))) return null;
    return { writes: Object.keys(incoming).sort().map((k) => [k, incoming[k]]), removes: held.filter((k) => !own(incoming, k)).sort(), revs };
  }

  // A stored slot that is not an object (a primitive or an array) cannot be a
  // career: it is left out of the file and reported, never exported as junk
  // or allowed to throw and block every other slot's export (#6587).
  function collectSlots(skipped) {
    const out = [];
    for (const f of Career.FLAVOURS) {
      for (let i = 0; i < Career.SLOTS; i++) {
        let raw = readSlotRaw(f, i);
        if (raw != null && !isObj(raw)) {
          log("warn", "career backup: " + Career.slotKey(f, i) + " is not a career object; left out of the export");
          if (skipped) skipped.push({ slot: f + ":" + i, reason: "slot-not-object" });
          raw = null;
        }
        let data = null;
        if (raw != null) {
          // Deep clone so the envelope never holds the store cache object.
          const clone = JSON.parse(JSON.stringify(raw));
          data = migrate(clone) || clone;
          if (f === "myteam" && typeof CareerTeamIdentity !== "undefined") data.myTeamIdentity = data.myTeamIdentity ? CareerTeamIdentity.sanitize(data.myTeamIdentity) : CareerTeamIdentity.capture(store());
        }
        const row = { flavour: f, i: i, data: data };
        const setups = data ? slotSheets(f, i, data.seed) : null;   // an empty slot's leftover sheets stay out
        if (setups) row.setups = setups;
        out.push(row);
      }
    }
    return out;
  }

  function optionalExtras() {
    const s = store();
    const extras = {};
    if (!s) return extras;
    const season = s.get("season", null);
    if (season != null) extras.season = JSON.parse(JSON.stringify(season));
    const badges = s.get("badges", null);
    if (badges != null) extras.badges = JSON.parse(JSON.stringify(badges));
    const daily = s.get("daily.v1", null);
    if (daily != null) extras.daily = JSON.parse(JSON.stringify(daily));
    // Optional records book (not yet a first-class store key): pass through if present.
    const records = s.get("records", null);
    if (records != null) extras.records = JSON.parse(JSON.stringify(records));
    return extras;
  }

  function build(skipped) {
    const envelope = {
      format: FORMAT,
      exportedAt: new Date().toISOString(),
      build: (typeof window !== "undefined" && window.__APEX_BUILD) ? window.__APEX_BUILD : null,
      slots: collectSlots(skipped),
    };
    Object.assign(envelope, optionalExtras());
    return envelope;
  }

  function serialize(envelope) {
    return JSON.stringify(envelope, null, 2);
  }

  function download(envelope, filename) {
    const name = filename || ("apex26-career-backup-" + Date.now() + ".json");
    const text = typeof envelope === "string" ? envelope : serialize(envelope);
    const blob = new Blob([text], { type: "application/json" });
    // Native failures (including a dismissed chooser) stay failures. Falling
    // back to an anchor invokes the native click interceptor a second time.
    if (typeof NativeDownload !== "undefined" && NativeDownload.viable && NativeDownload.viable()
        && typeof NativeDownload.saveBlob === "function") {
      return NativeDownload.saveBlob(blob, name).then(function () {
        return { ok: true, name: name };
      });
    }
    return Promise.resolve(clickDownload(blob, name));
  }

  function clickDownload(blob, name) {
    if (typeof document === "undefined") return { ok: false, reason: "no-document", name: name };
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = name;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(function () { URL.revokeObjectURL(a.href); }, 10000);
    return { ok: true, name: name };
  }

  // One read of the store's boot snapshot (#8218). Absent on a stub store, so
  // those exports stay synchronous. A pending or unread mirror must not download.
  function recoveryBlock() {
    const s = store();
    const st = s && typeof s.recoveryStatus === "function" ? s.recoveryStatus() : null;
    if (!st || (st.known && !st.pending)) return null;
    return { ok: false, reason: st.reason || "recovery-pending" };
  }

  // async: a sync throw becomes a rejection, so EXPORT's .finally re-enables (#6544 r3).
  async function exportAll() {
    const blocked = recoveryBlock();
    if (blocked) return blocked;
    const skipped = [];
    const envelope = build(skipped);
    // Preserve raw future careers for recovery, but never download extras that
    // this reader would reject or truncate. Export has no destination checks.
    for (const k of EXTRA_KEYS) {
      if (envelope[k] == null) continue;
      const checked = cleanExtra(k, envelope[k]);
      if (!checked.ok) return Promise.resolve(checked);
    }
    if (new Blob([serialize(envelope)]).size > MAX_BYTES) {
      return Promise.resolve({ ok: false, reason: "too-large" });
    }
    return download(envelope).then(function (r) {
      return Object.assign({ envelope: envelope, skipped: skipped }, r || { ok: true });
    });
  }

  function validate(raw, rawText) {
    if (rawText != null) {
      const n = typeof rawText === "string" ? new Blob([rawText]).size
        : (rawText && rawText.byteLength) || 0;
      if (n > MAX_BYTES) return { ok: false, reason: "too-large" };
    }
    if (raw == null) return { ok: false, reason: "empty" };
    if (typeof raw === "string") {
      if (new Blob([raw]).size > MAX_BYTES) return { ok: false, reason: "too-large" };
      let parsed = null;
      try { parsed = JSON.parse(raw); } catch (e) { return { ok: false, reason: "bad-json" }; }
      return validate(parsed, raw);
    }
    if (!isObj(raw)) return { ok: false, reason: "not-object" };
    try {
      if (new Blob([JSON.stringify(raw)]).size > MAX_BYTES) return { ok: false, reason: "too-large" };
    } catch (_) { return { ok: false, reason: "bad-json" }; }
    if (raw.format !== FORMAT) return { ok: false, reason: "wrong-format" };
    if (!Array.isArray(raw.slots)) return { ok: false, reason: "slots-not-array" };
    if (raw.slots.length > 12) return { ok: false, reason: "too-many-slots" };
    // A bad ROW (corrupt payload, a newer build's save, a junk index or
    // flavour) is skipped and reported in `rejected`; the rest of the file
    // still imports (#6587, #6601; Bryce's #6602 D2(a)). The index must be an
    // integer slot: `| 0` coercion let "abc", true, 1.5 and 2^32+1 land in
    // slot 0 or 1. One row per slot (build() never exports two): apply()
    // writes row by row, so a second row for the same slot either overwrote
    // the first or, with a pinned revision, wrote the first and THEN reported
    // "conflict". Refused here, before anything is written.
    const seenSlots = {};
    const rejected = [];
    for (let i = 0; i < raw.slots.length; i++) {
      const row = raw.slots[i];
      const reject = (reason) => rejected.push({ row: i, slot: isObj(row) ? slotIdOf(row) : null, reason });
      if (!isObj(row)) { reject("slot-row-not-object"); continue; }
      const f = Career.flavourIn(row.flavour);
      if (row.flavour != null && row.flavour !== "driver" && row.flavour !== "myteam") { reject("bad-flavour"); continue; }
      if (!Number.isInteger(row.i) || row.i < 0 || row.i >= Career.SLOTS) { reject("bad-index"); continue; }
      const idx = row.i;
      const chk = slotPayloadOk(row.data, row.flavour);
      if (!chk.ok) { reject(chk.reason); continue; }
      const setupsWhy = setupsReason(row.setups);
      if (setupsWhy) { reject(setupsWhy); continue; }
      const slotId = f + ":" + idx;
      if (Object.prototype.hasOwnProperty.call(seenSlots, slotId)) return { ok: false, reason: "duplicate-slot" };
      seenSlots[slotId] = true;
    }
    if (raw.season != null && !isObj(raw.season)) return { ok: false, reason: "season-not-object" };
    if (raw.badges != null && !isObj(raw.badges)) return { ok: false, reason: "badges-not-object" };
    if (raw.daily != null && !isObj(raw.daily)) return { ok: false, reason: "daily-not-object" };
    if (raw.records != null && !isObj(raw.records)) return { ok: false, reason: "records-not-object" };
    for (const k of EXTRA_KEYS) {
      if (raw[k] == null) continue;
      const c = cleanExtra(k, raw[k]);
      if (!c.ok) return { ok: false, reason: c.reason };
    }
    // Malformed VALUES inside myTeam are dropped per key at apply, not fatal.
    if (raw.myTeam != null && !isObj(raw.myTeam)) return { ok: false, reason: "myteam-not-object" };
    if (raw.myTeam && raw.myTeam.customTeam != null && (!isObj(raw.myTeam.customTeam)
        || (raw.myTeam.customTeam.name != null && typeof raw.myTeam.customTeam.name !== "string"))) {
      return { ok: false, reason: "custom-team-name" };
    }
    // Ghosts must never ride along — refuse a file that smuggles them in.
    if (raw.ghost != null || raw.ghosts != null || raw["ghost.v1"] != null) {
      return { ok: false, reason: "ghosts-forbidden" };
    }
    for (const r of rejected) log("warn", "career backup: file row " + r.row + " skipped (" + r.reason + ")");
    return { ok: true, envelope: raw, rejected };
  }
  // A rejected row's slot, only when the row names a real one ("driver:1").
  function slotIdOf(row) {
    const f = row.flavour == null ? "driver" : row.flavour;
    return Career.FLAVOURS.includes(f) && Number.isInteger(row.i) && row.i >= 0 && row.i < Career.SLOTS ? f + ":" + row.i : null;
  }
  function rejectedRows(checked) { return new Set((checked.rejected || []).map((r) => r.row)); }
  // Report a rejected row once, with the pass whose flavours own its slot (a
  // row naming no real slot rides with every pass).
  function rejectedFor(checked, allowed) {
    return (checked.rejected || []).filter((r) => !r.slot || allowed.includes(r.slot.split(":")[0]));
  }

  // Recovery exports contain one active snapshot, not six named slots. The
  // destination is explicit and this adapter only reviews; apply owns writes.
  function recoveryEnvelope(raw, target, rawText) {
    if (!target || !Career.FLAVOURS.includes(target.flavour) || !Number.isInteger(target.i) || target.i < 0 || target.i >= Career.SLOTS) return { ok: false, reason: "bad-slot" };
    let clone, text;
    try {
      text = typeof raw === "string" ? raw : JSON.stringify(raw);
      if (!text || text.length > MAX_BYTES || new Blob([text]).size > MAX_BYTES || (rawText && new Blob([rawText]).size > MAX_BYTES)) return { ok: false, reason: "too-large" };
      clone = JSON.parse(text);
    } catch (_) { return { ok: false, reason: "bad-json" }; }
    if (!isObj(clone) || clone.format !== "apex26-recovery-v1") return { ok: false, reason: "wrong-format" };
    if (clone.career == null && clone.season == null) return { ok: false, reason: "empty-recovery" };
    const envelope = { format: FORMAT, slots: [] };
    if (clone.career != null) {
      const data = clone.career;
      if (!isObj(data)) return { ok: false, reason: "slot-not-object" };
      if (data.flavour != null && !Career.FLAVOURS.includes(data.flavour)) return { ok: false, reason: "flavour-mismatch" };
      if ((data.flavour || "driver") !== target.flavour) return { ok: false, reason: "flavour-mismatch" };
      if (typeof SaveMigrate === "undefined" || !Number.isSafeInteger(SaveMigrate.CAREER_V)
        || (data.v != null && (SaveMigrate.careerVersion(data.v) === null || SaveMigrate.careerVersion(data.v) > SaveMigrate.CAREER_V))) return { ok: false, reason: "unsupported-version" };
      envelope.slots.push({ flavour: target.flavour, i: target.i, data });
    }
    // Career calendars use calIds; standalone calendars use config.trackIds.
    // Neither may silently lose circuits when the restored save is opened.
    const careerSeason = clone.career && clone.career.season;
    const knownCalendar = (ids) => Array.isArray(ids) && ids.length > 0 && ids.length <= 64
      && new Set(ids).size === ids.length && typeof Tracks !== "undefined" && Array.isArray(Tracks.LIST)
      && ids.every((id) => typeof id === "string" && Tracks.LIST.some((t) => t.id === id));
    if (careerSeason && careerSeason.calIds != null && !knownCalendar(careerSeason.calIds)) {
      return { ok: false, reason: "unsupported-calendar" };
    }
    for (const season of [clone.career && clone.career.season, clone.season]) {
      if (!season) continue;
      if (!isObj(season)) return { ok: false, reason: "season-not-object" };
      const ids = season.config && season.config.trackIds;
      if (ids != null && !knownCalendar(ids)) return { ok: false, reason: "unsupported-calendar" };
    }
    // Older recovery exporters included G.season even during career play,
    // where it aliases career.season. Keep that snapshot only in its career
    // slot; restoring it as a standalone championship would mix the two modes.
    const careerAlias = isObj(careerSeason) && sameSeasonValue(careerSeason, clone.season);
    if (clone.season != null && !careerAlias) {
      // The allowlist is SaveMigrate.SEASON_FIELDS' standalone backup rows (#7337).
      if (Object.keys(clone.season).some((k) => !SaveMigrate.SEASON_BACKUP_KEYS.includes(k))) return { ok: false, reason: "unsupported-season" };
      if (clone.season.round != null && (!Number.isInteger(clone.season.round) || clone.season.round < 0 || clone.season.round > 200)) return { ok: false, reason: "season-invalid" };
      if (clone.season.config != null) {
        const config = clone.season.config;
        if (!isObj(config) || Object.keys(config).some((k) => !own(SaveMigrate.SEASON_CONFIG, k))) return { ok: false, reason: "unsupported-calendar" };
        const clean = cleanSeasonConfig(config);
        if (Object.keys(config).some((k) => JSON.stringify(config[k]) !== JSON.stringify(clean[k]))) return { ok: false, reason: "unsupported-calendar" };
      }
      if (clone.season.qualiOrder != null && typeof cleanQualifying !== "function") return { ok: false, reason: "unsupported-qualifying" };
      envelope.season = clone.season;
    }
    // A recovery file restores ONE slot: a rejected row refuses it whole.
    const checked = validate(envelope, rawText || text);
    if (checked.ok && checked.rejected.length) return { ok: false, reason: checked.rejected[0].reason };
    return checked.ok ? { ok: true, envelope, recovery: true } : checked;
  }

  // THE OPTIONAL EXTRAS ARE UNTRUSTED. validate() only proved they were objects, and
  // apply() wrote them to storage as given: a 4 MB `junk` key rode a legal file into
  // the 5 MB quota, and `season` came back through SeasonCal.resume(), which keeps
  // every key it does not know. Each extra now goes through an allowlist cleaner
  // that rebuilds it from the fields its reader uses, bounded in size, and a payload
  // that is oversized or carries an own `__proto__` key is refused outright.
  const EXTRA_MAX = 256 * 1024;      // serialised bytes, per small extra; Daily uses its schema + file cap
  const EXTRA_KEYS = Object.freeze(["season", "badges", "daily", "records"]);
  const DAY_RE = /^\d{4}-\d\d-\d\d$/;
  const ID_RE = /^[A-Za-z0-9_.:-]{1,48}$/;
  function own(o, k) { return Object.prototype.hasOwnProperty.call(o, k); }
  function hostile() { const e = new Error("hostile"); e.hostile = true; return e; }
  // Every object the cleaners walk goes through here: an own "__proto__" (what
  // JSON.parse makes of that key) is the signature of a prototype-pollution attempt.
  function plain(o) {
    if (!isObj(o)) return null;
    if (own(o, "__proto__")) throw hostile();
    return o;
  }
  function num(v, lo, hi) { return typeof v === "number" && Number.isFinite(v) && v >= lo && v <= hi ? v : null; }
  // A Daily class key is Ghost.contextKey(): JSON of the car/tune config, never an
  // ID (#2165). Keys are bounded and never prototype names; the whole history
  // uses the file-byte budget, since native play and merges can add classes.
  const CLASS_KEY_MAX = 4096;
  function classKey(k) {
    return k.length > 0 && k.length <= CLASS_KEY_MAX && k !== "__proto__" && k !== "constructor" && k !== "prototype";
  }
  function idMap(raw, max, take, keyOk = (k) => ID_RE.test(k)) {
    const out = {};
    const src = plain(raw);
    if (!src) return out;
    let n = 0;
    for (const id of Object.keys(src)) {
      if (n >= max) break;
      if (!keyOk(id)) continue;
      const v = take(src[id]);
      if (v === undefined) continue;
      out[id] = v;
      n++;
    }
    return out;
  }
  function numArr(raw, max) {
    if (!Array.isArray(raw)) return undefined;
    const out = [];
    for (let i = 0; i < Math.min(raw.length, max); i++) out.push(num(raw[i], 0, 1e6) || 0);
    return out;
  }
  // SeasonCal.normalize resets any lap count or drop rule outside its option
  // lists, so the cleaner must too: a file claiming drop:1 must not pass the
  // recovery equality check and then load under drop:0 (#7309). Both read the
  // option sets from SaveMigrate.SEASON_CONFIG (#7337); an unknown value
  // becomes the set's first option, as normalize does.
  function cleanSeasonConfig(raw) {
    const c = plain(raw);
    if (!c) return undefined;
    const ids = (a) => (Array.isArray(a) ? a.filter((id, i) => typeof id === "string" && ID_RE.test(id) && a.indexOf(id) === i).slice(0, 64) : []);
    const out = {};
    for (const [key, spec] of Object.entries(SaveMigrate.SEASON_CONFIG)) {
      out[key] = spec.ids ? ids(c[key]) : spec.opts.includes(c[key]) ? c[key] : spec.opts[0];
    }
    return out;
  }
  function cleanQualifying(raw, out) {
    if (raw.qualiOrder == null) return;
    // A grid is one classification: never truncate/filter a bad row into a
    // different field. Match the season's bounded driver map (120 entries),
    // retaining legacy ID-only rows that Quali.restoreFromSeason still accepts.
    const order = raw.qualiOrder;
    if (!Array.isArray(order) || order.length > 120) throw new Error("invalid qualifying order");
    const seen = new Set();
    out.qualiOrder = Array.from(order, (row) => {
      const old = typeof row === "string", entry = old ? null : plain(row);
      const id = old ? row : entry && entry.id;
      if (typeof id !== "string" || !ID_RE.test(id) || seen.has(id)) throw new Error("invalid qualifying driver");
      seen.add(id);
      if (old) return id;
      const cleaned = { id };
      if (own(entry, "t")) {
        if (num(entry.t, 0, 1e6) == null) throw new Error("invalid qualifying time");
        cleaned.t = entry.t;
      }
      for (const key of ["human", "noTime"]) if (own(entry, key)) {
        if (typeof entry[key] !== "boolean") throw new Error("invalid qualifying flag");
        cleaned[key] = entry[key];
      }
      return cleaned;
    });
    // Keep the ownership stamps with the grid: dropping one could apply a
    // valid result to the wrong circuit, mode or player seat after restoring.
    const stamp = (key, valid) => {
      if (raw[key] == null) return;   // older backups have no stamps
      if (typeof raw[key] !== "string" || !valid(raw[key])) throw new Error("invalid qualifying stamp");
      out[key] = raw[key];
    };
    stamp("qualiTrack", (v) => ID_RE.test(v));
    stamp("qualiMode", (v) => /^(?:gp|season|career:(?:driver|myteam):[0-2])$/.test(v));
    stamp("qualiSeat", (v) => { const ids = v.split("|"); return ids.length === 2 && ids.every((id) => ID_RE.test(id)); });
  }
  function cleanSeason(raw) {
    const r = plain(raw);
    // Match recovery: a present round that is non-integer or outside 0..200 is
    // season-invalid. Never coerce >200 to 0 while keeping pts/teamPts.
    if (r.round != null && (!Number.isInteger(r.round) || r.round < 0 || r.round > 200)) {
      throw new Error("season-invalid");
    }
    const out = {
      round: Number.isInteger(r.round) && r.round >= 0 && r.round <= 200 ? r.round : 0,
      pts: idMap(r.pts, 120, (v) => { const n = num(v, 0, 1e6); return n == null ? undefined : n; }),
      teamPts: idMap(r.teamPts, 40, (v) => { const n = num(v, 0, 1e6); return n == null ? undefined : n; }),
      driverCodes: idMap(r.driverCodes, 120, (v) => (typeof v === "string" ? v.slice(0, 12) : undefined)),
      finishes: idMap(r.finishes, 120, (v) => numArr(v, 30)),
      roundPts: idMap(r.roundPts, 120, (v) => numArr(v, 64)),
    };
    const cfg = cleanSeasonConfig(r.config);
    if (cfg) out.config = cfg;
    // Every other backup field cleans through its SaveMigrate.SEASON_FIELDS row
    // (#7337): `you` among them, whose loss stranded the player's points on an
    // AI seat after a seat change (#7309). Rows with no `clean` own a cleaner
    // here (the maps above, the config, the qualifying grid below).
    for (const [key, field] of Object.entries(SaveMigrate.SEASON_FIELDS)) {
      if (!field.backup || field.scope === "career" || !field.clean) continue;
      const v = field.clean(r[key]);
      if (v !== undefined) out[key] = v;
    }
    cleanQualifying(r, out);
    return out;
  }
  function cleanBadges(raw) {
    const r = plain(raw);
    return { v: 1, got: idMap(r.got, 200, (v) => { const n = num(v, 1, 8.64e15); return n == null ? undefined : n; }) };
  }
  function cleanBest(v) { const n = num(v, 0, 1e6); return n && n > 0 ? n : null; }
  function cleanDayEntry(raw, nested) {
    const e = plain(raw);
    if (!e) return undefined;
    const out = {};
    if (own(e, "best")) out.best = cleanBest(e.best);
    if (own(e, "laps")) out.laps = num(e.laps, 0, 1e6) | 0;
    if (!nested && isObj(e.classes)) {
      out.classes = idMap(e.classes, Infinity, (v) => cleanDayEntry(v, true), classKey);
    }
    return out;
  }
  function cleanDaily(raw) {
    const r = plain(raw);
    const out = {};
    if (isObj(r.days)) {
      const src = plain(r.days);
      const days = {};
      const dates = Object.keys(src).filter((k) => DAY_RE.test(k)).sort();
      for (const day of dates) {
        const e = cleanDayEntry(src[day], false);
        if (e) days[day] = e;
      }
      out.days = days;
    }
    const st = isObj(r.streak) ? plain(r.streak) : null;
    if (st && Number.isInteger(st.count) && st.count >= 0 && st.count <= 1e5 && typeof st.last === "string" && DAY_RE.test(st.last)) {
      out.streak = { count: st.count, last: st.last };
    }
    return out;
  }
  // The records book has no schema yet (a pass-through key): plain data only,
  // bounded in depth, width and string length.
  function cleanPlain(v, depth) {
    if (typeof v === "number") return Number.isFinite(v) ? v : undefined;
    if (typeof v === "boolean") return v;
    if (typeof v === "string") return v.slice(0, 64);
    if (depth >= 4) return undefined;
    if (Array.isArray(v)) {
      return v.slice(0, 64).map((x) => cleanPlain(x, depth + 1)).filter((x) => x !== undefined);
    }
    if (!isObj(v)) return undefined;
    plain(v);
    const out = {};
    let n = 0;
    for (const k of Object.keys(v)) {
      if (n >= 128) break;
      if (k.length > 40) continue;
      const c = cleanPlain(v[k], depth + 1);
      if (c === undefined) continue;
      out[k] = c;
      n++;
    }
    return out;
  }
  const CLEANERS = { season: cleanSeason, badges: cleanBadges, daily: cleanDaily, records: (r) => cleanPlain(plain(r), 0) };
  // { ok, value } or { ok:false, reason }. Oversized is judged on the INCOMING
  // payload (the junk key is what costs the quota), and again on what is kept.
  function cleanExtra(name, raw) {
    try {
      const incoming = new Blob([JSON.stringify(raw)]).size;
      // Daily context keys contain whole car/tune configs; native histories
      // legitimately exceed 256 KiB. Only schema-checked Daily data
      // gets the file budget; discarded junk retains the original extra cap.
      const limit = name === "daily" ? MAX_BYTES : EXTRA_MAX;
      if (incoming > limit) return { ok: false, reason: name + "-too-large" };
      const value = CLEANERS[name](raw);
      const kept = new Blob([JSON.stringify(value)]).size;
      if (kept > limit || (name === "daily" && incoming - kept > EXTRA_MAX)) {
        return { ok: false, reason: name + "-too-large" };
      }
      return { ok: true, value: value };
    } catch (e) {
      if (e && e.hostile) return { ok: false, reason: name + "-hostile" };
      return { ok: false, reason: name + "-invalid" };
    }
  }

  function revisionOf(f, i) {
    const s = store();
    if (!s || !s.keyRevision) return null;
    return s.keyRevision(Career.slotKey(f, i));
  }

  function liveConflict(f, i) {
    if (typeof Career === "undefined" || !Career) return false;
    const live = Career.slot && Career.slot();
    if (!live || live.flavour !== f || live.i !== i) return false;
    if (Career.conflicted && Career.conflicted()) return true;
    // The ARMED revision, not slotRevision(): that is the store's current
    // revision of this same key, so `seen !== now` compared a value with itself
    // and never fired — only conflicted() guarded the live slot.
    if (Career.armedRevision) {
      const seen = Career.armedRevision();
      const now = revisionOf(f, i);
      if (seen != null && now != null && seen !== now) return true;
    }
    return false;
  }

  function otherFlavourPending(envelope, focusFlavour, bad) {
    const focus = Career.flavourIn(focusFlavour);
    const other = focus === "myteam" ? "driver" : "myteam";
    for (let i = 0; i < (envelope.slots || []).length; i++) {
      const row = envelope.slots[i];
      if (!row || row.data == null || (bad && bad.has(i))) continue;
      if (Career.flavourIn(row.flavour) === other) return true;
    }
    return false;
  }

  // Write one slot through store.write (IndexedDB mirror included). Preserves
  // a destination whose explicit version is invalid or from a newer build.
  function writeSlot(f, i, data, expectedRevision) {
    return writeSlotValue(f, i, data, expectedRevision, false);
  }
  // With local restore history loaded, replacing a saved slot needs its
  // "before-import" point captured AND awaited first (applyWithUndo): a
  // fire-and-forget capture let a blocked or slow IndexedDB lose the undo.
  function undoRequired(s, key) {
    return typeof CareerRestorePoints !== "undefined" && s.get(key, null) != null;
  }
  // Only apply() owns prepared values. Public single-slot writes still migrate.
  function writeSlotValue(f, i, data, expectedRevision, prepared) {
    const s = store();
    if (!s) return { ok: false, durable: false, reason: "no-store" };
    if (s.careerWriteStatus && !s.careerWriteStatus().ok) return s.careerWriteStatus();
    const key = Career.slotKey(f, i);
    const versionIssue = destinationVersionIssue(s.get(key, null));
    if (versionIssue) return { ok: false, durable: false, reason: versionIssue };
    if (expectedRevision != null && s.keyRevision && expectedRevision !== s.keyRevision(key)) {
      return { ok: false, durable: false, reason: "conflict" };
    }
    if (liveConflict(f, i)) return { ok: false, durable: false, reason: "conflict" };
    if (!prepared && undoRequired(s, key)) return { ok: false, durable: false, reason: "undo-required" };
    let value = null;
    if (data != null) {
      const clone = JSON.parse(JSON.stringify(data));
      const migrated = prepared ? clone : migrate(clone);
      if (!migrated) return { ok: false, durable: false, reason: "migrate-failed" };
      value = migrated;
    }
    const result = typeof s.write === "function" ? s.write(key, value) : { ok: true, durable: s.set(key, value) !== false, reason: null };
    if (result.ok && typeof Career !== "undefined" && Career) {
      const live = Career.slot && Career.slot();
      if (live && live.flavour === f && live.i === i && Career.useSlot) {
        // Refresh the in-memory career from the just-written slot (re-arms revision).
        Career.useSlot(f, i);
      }
    }
    return result;
  }

  // A standalone season further along than the backup's (a later round, or
  // more points at the same round) is newer progress: keep it.
  function seasonPts(sz) {
    let n = 0;
    if (isObj(sz.pts)) for (const k of Object.keys(sz.pts)) n += Number.isFinite(sz.pts[k]) ? sz.pts[k] : 0;
    return n;
  }
  function sameSeasonValue(a, b) {
    if (a === b) return true;
    if (!a || !b || typeof a !== "object" || typeof b !== "object") return false;
    const keys = Object.keys(a);
    return keys.length === Object.keys(b).length && keys.every(k => own(b, k) && sameSeasonValue(a[k], b[k]));
  }
  function completeSeasonGrid(order, seat) {
    if (typeof Teams === "undefined" || !Teams.isReal || !Array.isArray(Teams.LIST)) return false;
    if (!Teams.LIST.some(team => team.id === seat[1])) return false;
    const ids = new Set(order.map(row => typeof row === "string" ? row : row.id));
    if (!ids.has(seat[0]) || !seat[0].startsWith(seat[1] + ":")) return false;
    // game.js gridTeams/seatsFor: standalone races use every real team plus
    // the player's custom/Legends team. Legends contributes ONE car, with
    // seat ID 0 regardless of the selected legend; Career's hired seat is out.
    let count = 0;
    for (const team of Teams.LIST) if (Teams.isReal(team) || team.id === seat[1]) {
      const n = Array.isArray(team.drivers) ? (team.legends ? Math.min(1, team.drivers.length) : team.drivers.length) : 0;
      if (!n) return false;
      for (let i = 0; i < n; i++) if (!ids.has(team.id + ":" + i)) return false;
      count += n;
    }
    return ids.size === count;
  }
  // The qualifying grid and its stamps, from SaveMigrate.SEASON_FIELDS (#7337).
  function qualiKeys() { return Object.keys(SaveMigrate.SEASON_FIELDS).filter((k) => SaveMigrate.SEASON_FIELDS[k].group === "quali"); }
  function qualifyingAhead(local, incoming) {
    // Qualifying adds progress without changing the round or points. Only
    // protect an intact, stamped grid for the same championship/weekend;
    // a backup carrying its own grid remains an intentional replacement.
    if (incoming.qualiOrder != null && (!Array.isArray(incoming.qualiOrder) || incoming.qualiOrder.length)) return false;
    const a = cleanExtra("season", local), b = cleanExtra("season", incoming);
    if (!a.ok || !b.ok) return false;
    const mine = a.value, theirs = b.value, order = mine.qualiOrder;
    if (!order || !order.length || mine.qualiMode !== "season" || !mine.qualiSeat
        || !mine.config || !mine.config.quali || mine.qualiTrack !== mine.config.trackIds[mine.round]) return false;
    const seat = mine.qualiSeat.split("|");
    if (!completeSeasonGrid(order, seat)) return false;
    for (const key of qualiKeys().filter((k) => k !== "qualiOrder")) {
      if (incoming[key] != null && incoming[key] !== mine[key]) return false;
    }
    // A first racing draw stamps the seed after a pre-weekend export. Once
    // the backup has one, a different/missing local seed means another season.
    if (incoming.seed != null && incoming.seed !== mine.seed) return false;
    if (local.seed != null && local.seed !== mine.seed) return false;
    // `you` is the seat, not progress: an older backup has none (#7309).
    for (const key of [...qualiKeys(), "seed", "you"]) {
      delete mine[key]; delete theirs[key];
    }
    return sameSeasonValue(mine, theirs);
  }
  function seasonAhead(local, incoming) {
    if (!isObj(local)) return false;
    // apply() writes the CLEANED season; compare that round, not a raw outlier.
    // (round > 200 / non-integer is refused by cleanExtra as season-invalid.)
    if (isObj(incoming)) { const c = cleanExtra("season", incoming); if (c && c.value) incoming = Object.assign({}, incoming, { round: c.value.round }); }
    const a = local.round | 0, b = incoming.round | 0;
    return a !== b ? a > b : seasonPts(local) > seasonPts(incoming)
      || qualifyingAhead(local, incoming) || sprintAhead(local, incoming);
  }
  function sprintAhead(local, incoming) {
    // A shortened sprint can award zero points but still advance to the GP.
    // Protect that stage only within the same championship and weekend.
    if (local.stage !== "race" || incoming.stage === "race") return false;
    const a = cleanExtra("season", local), b = cleanExtra("season", incoming);
    if (!a.ok || !b.ok) return false;
    const mine = a.value, theirs = b.value, c = mine.config;
    const id = c && c.trackIds[mine.round];
    if (!id || !(c.sprint === true || (c.sprint === "rounds" && c.sprintIds.includes(id)))
        || !sameSeasonValue(c, theirs.config) || mine.round !== theirs.round) return false;
    if ((incoming.seed != null && incoming.seed !== mine.seed)
        || (local.seed != null && local.seed !== mine.seed)) return false;
    // award() adds zero-valued rows and display codes even when nobody scores.
    const nonzero = (map) => Object.fromEntries(Object.entries(map).flatMap(([key, value]) => {
      if (Array.isArray(value)) {
        value = value.slice();
        while (value.length && !value[value.length - 1]) value.pop();
      }
      return (Array.isArray(value) ? value.length : value) ? [[key, value]] : [];
    }));
    for (const key of ["pts", "teamPts", "finishes", "roundPts"]) {
      if (!sameSeasonValue(nonzero(mine[key]), nonzero(theirs[key]))) return false;
      delete mine[key]; delete theirs[key];
    }
    for (const id of Object.keys(theirs.driverCodes)) if (mine.driverCodes[id] !== theirs.driverCodes[id]) return false;
    for (const key of ["stage", "seed", "driverCodes", ...qualiKeys(), "you"]) {
      delete mine[key]; delete theirs[key];
    }
    return sameSeasonValue(mine, theirs);
  }

  // Badges are earned once and never revoked: import is a UNION of the two
  // { got: { id: ts } } maps, the earlier unlock time winning.
  function mergeBadges(local, incoming) {
    if (!isObj(local)) return incoming;
    const out = Object.assign({}, incoming, local);
    if (isObj(local.got) || isObj(incoming.got)) {
      const got = Object.assign({}, isObj(incoming.got) ? incoming.got : {});
      const mine = isObj(local.got) ? local.got : {};
      for (const id of Object.keys(mine)) {
        const t = mine[id];
        if (!Number.isFinite(got[id]) || (Number.isFinite(t) && t < got[id])) got[id] = t;
      }
      out.got = got;
    }
    return out;
  }

  // THE DAILY CHALLENGE MERGES PER DAY, like badges: a day's best is the
  // faster of the two (each class too), laps the larger count, and the streak
  // is the one with the later `last` day (the longer one on the same day).
  // Writing the backup wholesale reset today's streak and bests to last week's.
  function betterBest(a, b) {
    const fa = Number.isFinite(a) && a > 0, fb = Number.isFinite(b) && b > 0;
    if (fa && fb) return Math.min(a, b);
    return fa ? a : (fb ? b : null);
  }
  function mergeDayEntry(mine, theirs) {
    if (!isObj(mine)) return theirs;
    if (!isObj(theirs)) return mine;
    const out = Object.assign({}, theirs, mine);
    out.best = betterBest(mine.best, theirs.best);
    out.laps = Math.max(mine.laps | 0, theirs.laps | 0);
    if (isObj(mine.classes) || isObj(theirs.classes)) {
      const a = isObj(mine.classes) ? mine.classes : {}, b = isObj(theirs.classes) ? theirs.classes : {};
      out.classes = {};
      for (const k of Object.keys(Object.assign({}, b, a))) out.classes[k] = mergeDayEntry(a[k], b[k]);
    }
    return out;
  }
  function mergeDaily(local, incoming) {
    if (!isObj(local)) return incoming;
    const out = Object.assign({}, incoming, local);
    const a = isObj(local.days) ? local.days : {}, b = isObj(incoming.days) ? incoming.days : {};
    if (isObj(local.days) || isObj(incoming.days)) {
      out.days = {};
      for (const day of Object.keys(Object.assign({}, b, a)).sort()) out.days[day] = mergeDayEntry(a[day], b[day]);
    }
    const sa = isObj(local.streak) ? local.streak : null, sb = isObj(incoming.streak) ? incoming.streak : null;
    if (sa || sb) out.streak = mergeStreak(sa, sb, out.days);
    return out;
  }
  // #8161: a streak is the run of played days ending at `last`. Picking the later of the two
  // streaks dropped the other side's run: a Nov 26–30 file restored into a Dec 1 profile read
  // 1, not 6. Union both runs with every played day either side kept, then count back from the
  // newer `last`: adjacent runs join, a real gap still breaks, a longer saved run is kept.
  const DAY_MS = 86400000;
  function dayNum(day) {
    const t = typeof day === "string" && DAY_RE.test(day) ? Date.parse(day + "T00:00:00Z") : NaN;
    // A real calendar day only: "2026-02-31" parses (as Mar 3) but no lap ever wrote it.
    return Number.isFinite(t) && new Date(t).toISOString().slice(0, 10) === day ? Math.round(t / DAY_MS) : null;
  }
  function mergeStreak(sa, sb, days) {
    const runs = [];
    let last = null, lastKey = null;
    for (const st of [sa, sb]) {
      const end = st ? dayNum(st.last) : null;
      if (end == null) continue;
      const n = Number.isInteger(st.count) && st.count > 0 ? st.count : 0;
      if (n) runs.push([end - n + 1, end]);
      if (last == null || end > last || (end === last && n > (lastKey.count | 0))) { last = end; lastKey = st; }
    }
    if (last == null) return sa || sb;
    for (const k of Object.keys(isObj(days) ? days : {})) {
      if (!isObj(days[k]) || !((days[k].laps | 0) > 0)) continue;   // recordDay writes laps >= 1
      const d = dayNum(k);
      if (d != null && d <= last) runs.push([d, d]);
    }
    runs.sort((x, y) => y[1] - x[1]);   // newest end first
    let start = null;   // the earliest day of the run that reaches `last`
    for (const [a, b] of runs) {
      if (start == null) { if (b >= last && a <= last) start = a; continue; }
      if (b >= start - 1) start = Math.min(start, a);
    }
    // No played day reaches `last` (a count-0 streak): keep it as saved.
    const kept = Number.isInteger(lastKey.count) && lastKey.count > 0 ? lastKey.count : 0;
    // cleanDaily drops a count past 1e5 (the local side never passed it: clamp both branches).
    return { count: Math.min(start == null ? kept : last - start + 1, 1e5), last: lastKey.last };
  }
  // The records book has no first-class writer yet (a pass-through key), so
  // there is no "better" to compute: the import fills only the entries this
  // device lacks and never replaces one it has.
  function mergeRecords(local, incoming) {
    return isObj(local) ? Object.assign({}, incoming, local) : incoming;
  }

  // Read-only summary of the same writes apply() will attempt. Empty backup
  // rows preserve local slots; shared identity only travels with a MY TEAM save.
  function preview(envelope, opts) {
    const o = opts || {}, checked = validate(envelope);
    if (!checked.ok) return checked;
    const focus = o.focusFlavour != null ? Career.flavourIn(o.focusFlavour) : null;
    const allowed = o.flavours ? o.flavours.map(Career.flavourIn)
      : (focus && !o.otherFlavourConfirmed ? [focus] : Career.FLAVOURS);
    const bad = rejectedRows(checked);
    const slots = envelope.slots.filter((r, n) => !bad.has(n) && r.data != null && allowed.includes(Career.flavourIn(r.flavour)))
      .map(r => ({ flavour: Career.flavourIn(r.flavour), i: Career.slotIn(r.i),
        current: readSlotRaw(Career.flavourIn(r.flavour), Career.slotIn(r.i)), incoming: r.data }));
    const extras = [], s = store();
    if (o.includeExtras !== false && o.includeProgressExtras !== false) {
      if (envelope.season != null) extras.push(seasonAhead(s && s.get("season", null), envelope.season)
        ? "Standalone season: keep newer local progress" : "Standalone season: restore backup progress");
      if (envelope.badges != null) extras.push("Licence badges: combine earned badges");
      if (envelope.daily != null) extras.push("Daily challenges: combine best laps and streaks");
      if (envelope.records != null) extras.push("Records: add missing entries");
    }
    if (slots.some(r => r.flavour === "myteam")) extras.push("MY TEAM identity: restore separately with each imported career; other careers and one-off GP appearance are preserved");
    return { ok: true, slots, extras, rejected: rejectedFor(checked, allowed) };
  }

  const DRY = 1, UNDO_READY = 2;
  function apply(envelope, opts) { return applyCore(envelope, opts, 0); }
  // The import entry point: preflight, then capture a "before-import" restore
  // point for every saved slot the import replaces and await each one. A
  // failed capture refuses the whole import (as CareerRestorePoints.restore
  // refuses an undo it cannot itself undo); nothing has been written yet.
  // Destination revisions are pinned before the awaits, so a slot changed
  // meanwhile refuses as a conflict instead of losing the change.
  // The ONE exception is the live career's own save of its own slot (the hub's
  // lazy Career.objective() draw can land inside the IndexedDB await): no
  // foreign notice touched the key and Career is armed at the new revision, so
  // that slot is captured again and re-pinned instead of the import refusing
  // itself. A foreign write (which an idle Career reloads and re-arms to) or
  // any other change still refuses.
  function ownLiveSave(step, pinned, foreign) {
    if (foreign.all || foreign.keys.has(Career.slotKey(step.f, step.i))) return false;
    if (typeof Career === "undefined" || !Career || !Career.slot || !Career.armedRevision) return false;
    const live = Career.slot();
    if (!live || live.flavour !== step.f || live.i !== step.i || (Career.conflicted && Career.conflicted())) return false;
    const now = revisionOf(step.f, step.i);
    return now != null && now !== pinned && Career.armedRevision() === now;
  }
  // A capture's verdict: null when the restore point is saved, else the
  // refusal applyWithUndo returns. The await itself stays inline there, so the
  // import takes no extra microtask turns.
  function refusedCapture(step, saved) {
    if (saved && saved.ok) return null;
    log("warn", "career backup: import refused, no restore point for " + step.id + " (" + ((saved && saved.reason) || "capture-failed") + ")");
    return { ok: false, durable: false, reason: "undo-unavailable", detail: (saved && saved.reason) || "capture-failed", slot: step.id, written: [] };
  }
  async function applyWithUndo(envelope, opts) {
    const o = opts || {};
    const checked = validate(envelope, o.rawText);
    if (!checked.ok) return checked;
    o._checked = checked;
    const dry = applyCore(envelope, o, DRY);
    if (!dry.ok) return dry;
    const s = store(), expected = Object.assign({}, o.expectedRevisions);
    // The sheets' revisions as the dry run saw them, pinned with the slot's (#7937 m2).
    const expectedSheets = Object.assign({}, o.expectedSheetRevisions);
    for (const step of dry.plan) if (!own(expectedSheets, step.id)) expectedSheets[step.id] = step.sheets.revs;
    const foreign = { all: false, keys: new Set() };
    const unsubscribe = s && s.subscribe ? s.subscribe((ch) => {
      if (!ch || !ch.foreign) return;
      if (ch.clear) foreign.all = true;
      if (typeof ch.key === "string") foreign.keys.add(ch.key);
      if (Array.isArray(ch.keys)) for (const k of ch.keys) foreign.keys.add(k);
    }) : null;
    try {
      const captured = [];
      const previousOf = (step) => s && typeof CareerRestorePoints !== "undefined" ? s.get(Career.slotKey(step.f, step.i), null) : null;
      // Round 0 captures every saved destination; later rounds only a live
      // slot the career itself saved meanwhile (ownLiveSave), re-pinned.
      for (let round = 0; round < 4; round++) {
        const steps = round === 0 ? dry.plan : captured.filter((step) => ownLiveSave(step, expected[step.id], foreign));
        if (!steps.length) break;
        for (const step of steps) {
          if (round === 0) { if (!own(expected, step.id)) expected[step.id] = revisionOf(step.f, step.i); }
          else { log("info", "career backup: live career saved " + step.id + " during its restore point; capturing it again"); expected[step.id] = revisionOf(step.f, step.i); }
          const previous = previousOf(step);
          if (previous == null) continue;
          if (round === 0) captured.push(step);
          let saved;
          try { saved = await CareerRestorePoints.capture(step.f, step.i, previous, { reason: "before-import" }); } catch (_) { saved = null; }
          const refused = refusedCapture(step, saved);
          if (refused) return refused;
        }
      }
      return applyCore(envelope, Object.assign(o, { expectedRevisions: expected, expectedSheetRevisions: expectedSheets }), UNDO_READY);
    } finally {
      if (unsubscribe) unsubscribe();
    }
  }

  function applyCore(envelope, opts, mode) {
    const o = opts || {};
    const checked = o._checked || validate(envelope, o.rawText);
    if (!checked.ok) return checked;

    const focus = o.focusFlavour != null ? Career.flavourIn(o.focusFlavour) : null;
    // Same-flavour slots restore without a confirm; the OTHER mode's slots
    // wait on otherFlavourConfirmed so a driver-card import cannot silently
    // overwrite a MY TEAM save (and the reverse).
    const allowed = o.flavours
      ? o.flavours.map(Career.flavourIn)
      : (focus && !o.otherFlavourConfirmed ? [focus] : Career.FLAVOURS.slice());
    const pendingOther = !!(focus && !o.otherFlavourConfirmed && otherFlavourPending(envelope, focus, rejectedRows(checked)));

    const s = store();
    if (s && s.careerWriteStatus && !s.careerWriteStatus().ok) return s.careerWriteStatus();
    const selected = o.liveSlot;
    if (o.recovery && envelope.season != null && o.expectedSeasonRevision != null && s && s.keyRevision
      && o.expectedSeasonRevision !== s.keyRevision("season")) return { ok: false, reason: "conflict" };
    if (selected != null && !/^(driver|myteam):[0-2]$/.test(selected)) return { ok: false, reason: "bad-slot" };
    if (selected != null && o.expectedSelectionRevision != null && s && s.keyRevision
        && o.expectedSelectionRevision !== s.keyRevision("careerSlot")) return { ok: false, reason: "conflict" };
    const expected = o.expectedRevisions || {};
    const expectedSheets = o.expectedSheetRevisions || {};
    const written = [];
    let failed = 0;
    const issues = [], applied = [];
    const recordWrite = (key, result, removed) => {
      if (result && result.ok !== false && !removed) applied.push(key);
      if (!result || result.ok === false || result.durable === false) {
        failed++;
        issues.push({ key, reason: (result && result.reason) || "write-failed", rejected: !result || result.ok === false });
      }
      return result;
    };
    const skipped = [];
    const rejected = rejectedFor(checked, allowed), bad = rejectedRows(checked);
    const reject = (id, reason) => { rejected.push({ slot: id, reason }); log("warn", "career backup: " + id + " skipped (" + reason + ")"); };

    // Snapshot disk first so a mid-apply conflict can leave nothing half-done
    // for the slots we intended to touch — we write only after every check.
    const plan = [];
    for (let i = 0; i < envelope.slots.length; i++) {
      const row = envelope.slots[i];
      if (!row || bad.has(i)) continue;
      const f = Career.flavourIn(row.flavour);
      const idx = Career.slotIn(row.i);
      if (allowed.indexOf(f) === -1) { skipped.push(f + ":" + idx); continue; }
      const id = f + ":" + idx;
      const chk = slotPayloadOk(row.data, row.flavour);
      if (!chk.ok) return chk;
      // An empty row is "nothing to restore", never "delete": build() exports
      // all six slots, so writing its nulls wiped saves the backup never had.
      if (row.data == null) { skipped.push(id); continue; }
      const versionIssue = s && destinationVersionIssue(s.get(Career.slotKey(f, idx), null));
      if (versionIssue) return { ok: false, reason: versionIssue, slot: id };
      if (Object.prototype.hasOwnProperty.call(expected, id)) {
        const now = revisionOf(f, idx);
        if (expected[id] !== now) return { ok: false, reason: "conflict", slot: id };
      }
      if (liveConflict(f, idx)) return { ok: false, reason: "conflict", slot: id };
      if (mode === 0 && s && undoRequired(s, Career.slotKey(f, idx))) return { ok: false, durable: false, reason: "undo-required", slot: id };
      // Migration is part of preflight: a malformed later row must not throw
      // after earlier destination slots have already been replaced.
      let data;
      try {
        data = migrate(JSON.parse(JSON.stringify(row.data)));
        if (data && f === "myteam" && typeof CareerTeamIdentity !== "undefined") data.myTeamIdentity = CareerTeamIdentity.sanitize(data.myTeamIdentity || envelope.myTeam || CareerTeamIdentity.capture(s));
      } catch (_) { data = null; }
      if (!data) { reject(id, "migrate-failed"); continue; }
      const sheets = sheetPlan(s, f, idx, row.setups, own(expectedSheets, id) ? expectedSheets[id] : null);
      if (!sheets) return { ok: false, reason: "conflict", slot: id };
      plan.push({ f: f, i: idx, data, id: id, setups: row.setups, sheets });
    }

    // Two valid histories can exceed the byte budget when combined. Check the
    // cleaned local input AND the union before any slot/selection/extra writes;
    // raw local prototype keys must not disappear inside Object.assign first.
    let mergedDaily = null;
    if (s && typeof s.write === "function" && envelope.daily != null
        && o.includeExtras !== false && o.includeProgressExtras !== false) {
      const rawLocal = s.get("daily.v1", null);
      const local = cleanExtra("daily", isObj(rawLocal) ? rawLocal : {});
      if (!local.ok) return local;
      const incoming = cleanExtra("daily", envelope.daily);
      if (!incoming.ok) return incoming;
      const merged = cleanExtra("daily", mergeDaily(local.value, incoming.value));
      if (!merged.ok) return merged;
      mergedDaily = merged.value;
    }
    if (mode === DRY) return { ok: true, plan };

    for (let p = 0; p < plan.length; p++) {
      const step = plan[p];
      const id = step.id;
      const exp = Object.prototype.hasOwnProperty.call(expected, id) ? expected[id] : revisionOf(step.f, step.i);
      // Re-check revision immediately before write (race with another tab).
      if (exp != null && revisionOf(step.f, step.i) !== exp) {
        return { ok: false, reason: "conflict", slot: id, written: written };
      }
      if (liveConflict(step.f, step.i) || !sheetPlan(s, step.f, step.i, step.setups, step.sheets.revs)) {
        return { ok: false, reason: "conflict", slot: id, written: written };
      }
      const result = writeSlotValue(step.f, step.i, step.data, exp, true);
      if (!result.ok || result.reason === "conflict") {
        return { ok: false, reason: result.reason || "write-failed", slot: id, written: written };
      }
      recordWrite(Career.slotKey(step.f, step.i), result);
      written.push(id);
      // The slot is written: its sheets follow, the file's in, every other one out.
      // `applied` counts the file's keys; a removed leftover only reports a failed removal.
      const put = (k, v) => recordWrite(k, typeof s.write === "function" ? s.write(k, v) : { ok: true, durable: s.set(k, v) !== false }, v === undefined);
      for (const [k, v] of step.sheets.writes) put(k, v);
      for (const k of step.sheets.removes) put(k, undefined);
    }

    // The legacy all-careers file also restores its selected slot. Preflight
    // that revision above, before any slot writes; keep selection on failure.
    let selectionWritten = false;
    // No pointer for a slot whose own row was skipped/rejected; one absent from the file still gets it.
    const selectedSkipped = selected != null && (skipped.indexOf(selected) !== -1
      || rejected.some((r) => r && r.slot === selected));
    if (selected != null && s && !failed && !selectedSkipped) {
      const result = recordWrite("careerSlot", typeof s.write === "function" ? s.write("careerSlot", selected)
        : { ok: true, durable: s.set("careerSlot", selected) !== false });
      selectionWritten = !!result && result.ok !== false;
    }
    const identity = [];
    let seasonWritten = false;
    // The second mode confirmation must not replay already-restored global progress.
    // MY TEAM identity still accompanies its slot on that confirmation.
    const progressExtras = o.includeExtras !== false && o.includeProgressExtras !== false && !(o.recovery && failed);
    if (s && typeof s.write === "function") {
      // validate() proved every extra cleans; what is written is the cleaned copy.
      // recordWrite tracks durable/issues the same way slot restores do (#1296).
      const extra = (k) => (envelope[k] != null && isObj(envelope[k]) && progressExtras ? cleanExtra(k, envelope[k]).value : null);
      const season = extra("season");
      if (season && !seasonAhead(s.get("season", null), envelope.season)) {
        const result = recordWrite("season", s.write("season", season));
        // A refused write keeps the old stored season: re-arming from it would
        // load (and possibly migrate) what the import meant to replace (#7309).
        seasonWritten = !!result && result.ok !== false;
      }
      const badges = extra("badges");
      if (badges) recordWrite("badges", s.write("badges", mergeBadges(s.get("badges", null), badges)));
      if (mergedDaily && progressExtras) recordWrite("daily.v1", s.write("daily.v1", mergedDaily));
      const records = extra("records");
      if (records) recordWrite("records", s.write("records", mergeRecords(s.get("records", null), records)));
      // Identity is embedded in each slot above. Global GP garage keys are never replaced by career import.

    }

    // Recovery restores storage for later deliberate slot selection; load()
    // would auto-adopt the first imported slot on a fresh install.
    if (!o.recovery && typeof Career !== "undefined" && Career && Career.load) Career.load();
    // The write above bumped the season key's revision under SeasonCal's armed one,
    // so its next save() read as a conflict and the title kept showing the old
    // championship until something re-entered SEASON. Re-arm it from the store.
    if (seasonWritten && typeof SeasonCal !== "undefined" && SeasonCal && SeasonCal.load) {
      try { SeasonCal.load(); } catch (e) { log("warn", "career backup: SeasonCal.load failed: " + ((e && e.message) || e)); }
    }
    log("info", "career backup imported " + written.length + " slot(s)");
    return {
      ok: !issues.some(r => r.rejected),
      durable: failed === 0,
      issues,
      applied,
      written: written,
      failed: failed,
      selectionWritten: selectionWritten,
      skipped: skipped,
      rejected: rejected,
      identity: identity,
      reason: issues.length ? issues[0].reason : null,
      needsConfirm: pendingOther,
    };
  }

  // Career.slotKey and otherFlavourPending stay internal (applyCore owns them).
  return {
    FORMAT: FORMAT,
    MAX_BYTES: MAX_BYTES,
    build: build,
    serialize: serialize,
    download: download,
    exportAll: exportAll,
    validate: validate,
    recoveryEnvelope: recoveryEnvelope,
    apply: apply,
    applyWithUndo: applyWithUndo,
    preview: preview,
    writeSlot: writeSlot,
    revisionOf: revisionOf,
    slotSheets: slotSheets,
    sheetValue: sheetValue,
    SHEETS_PER_SLOT: SHEETS_PER_SLOT,
  };
})();
Object.freeze(CareerBackup);
