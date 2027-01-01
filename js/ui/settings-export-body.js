/* Apex 26 — SAVES & DATA body (SettingsExportBody, LAZY_SAVES_DATA, #4748): collect / apply for
   the SETTINGS, GARAGE and CAREER files, the optional time-trial ttlb section, and the UI — the
   SETTINGS › FILES page (mount), the GARAGE FILE row and the CAREER FILE row. The module's prose
   and its FULL half (FORMAT, SPEC, the garage key / value gates, the public façade) live in
   js/ui/settings-export.js; callers keep using SettingsExport, which creates this body with the G
   game.js handed it the first time anything asks after the bundle lands. */
const SettingsExportBody = (function () {
  "use strict";

const {
  FORMAT, SPEC, isObj, GARAGE_FORMAT, GARAGE_EXCLUDED, isGarageKey, GARAGE_MAX_BYTES, SETTINGS_MAX_BYTES,
  CAREER_BAG_KEYS_MAX, garageValue, CAREER_FORMAT, CAREER_FLAVOURS, CAREER_SLOT_N, CAREER_EXCLUDED,
  CAREER_SLOT_RE, isCareerKey,
} = SettingsExport._core;

// DEPS (#7923 m8): the one place this body asks whether a sibling is loaded (null = absent), read at CALL
// time: CareerBackup is LAZY_CAREER_UI and can land after this bundle; VM harnesses drop stubs between cases.
const dep = Object.freeze({
  get CareerBackup() { return typeof CareerBackup !== "undefined" ? CareerBackup : null; }, get CustomTracks() { return typeof CustomTracks !== "undefined" ? CustomTracks : null; },
  get GameAudio() { return typeof GameAudio !== "undefined" ? GameAudio : null; }, get GameStore() { return typeof GameStore !== "undefined" ? GameStore : null; },
  get GarageDefaults() { return typeof GarageDefaults !== "undefined" ? GarageDefaults : null; }, get NativeDownload() { return typeof NativeDownload !== "undefined" ? NativeDownload : null; },
  get ProgressBackup() { return typeof ProgressBackup !== "undefined" ? ProgressBackup : null; }, get SaveHealth() { return typeof SaveHealth !== "undefined" ? SaveHealth : null; },
  get SettingsDefaults() { return typeof SettingsDefaults !== "undefined" ? SettingsDefaults : null; }, get SettingsNav() { return typeof SettingsNav !== "undefined" ? SettingsNav : null; },
  get ShareCode() { return typeof ShareCode !== "undefined" ? ShareCode : null; }, get Tracks() { return typeof Tracks !== "undefined" ? Tracks : null; },
  get SteerTuning() { return typeof SteerTuning !== "undefined" ? SteerTuning : null; },
});
const liveStore = () => { const gs = dep.GameStore; return gs ? gs.store : null; };

const EXCLUDED = "photo library and personal background images, garage (parts, liveries, setup sheets, MY TEAM), saves (career, the season save, replays, daily challenge), accounts and network (Spotify, TURN, relays), renderer self-heal latches, developer flags. Time-trial leaderboards are optional in the ttlb section, and season setup, circuit mastery, ghosts, onboarding marks, time-trial medals, LEARN medals and your own circuits in the progress section (best laps and progress merge, season setup is replaced)";
const BUTTON_RESPONSE_SCHEMA = 2;   // Phone and touchscreen now have independent responses.

// ── DATA: collect / apply / reset ───────────────────────────────────────────
// The file logic: what each file holds, how a loaded one is checked and written back,
// what a section reset clears. No DOM is built here and nothing closes over create(G);
// G arrives as an argument. Tests reach the internals through _data.
function same(a, b) {
  if (a === b) return true;
  if (isObj(a) && isObj(b)) {
    const ka = Object.keys(a), kb = Object.keys(b);
    return ka.length === kb.length && ka.every((k) => same(a[k], b[k]));
  }
  if (Array.isArray(a) && Array.isArray(b)) return a.length === b.length && a.every((x, i) => same(x, b[i]));
  return false;
}
// The stored object minus what the default already says — a tuner that saves
// its whole table (sndTune, sndLayers) reports only the fields the player
// moved. A key missing from the default (a knob added after the save) is kept.
function objDiff(v, def) {
  const out = {};
  for (const k of Object.keys(v)) if (!(k in def) || !same(v[k], def[k])) out[k] = v[k];
  return out;
}
// Bounded by the setting's documented structure. Whole-object and full-file restores replace the value.
function mergeChangedFields(existing, incoming, depth) {
  if (!depth || !isObj(existing) || !isObj(incoming)) return incoming;
  const merged = { ...existing, ...incoming };
  if (depth > 1) for (const k of Object.keys(incoming)) {
    if (Object.hasOwn(existing, k)) merged[k] = mergeChangedFields(existing[k], incoming[k], depth - 1);
  }
  return merged;
}
function readStored(row) {
  const s = GameStore.store;
  if (row.lane === "raw") return s.raw(row.k, { storedOnly: true });   // null when unset, never a SettingsDefaults substitute (#11644)
  const v = s.get(row.k, undefined);
  return v === undefined ? null : v;
}
// The SHIPPED default, which is what makes CHANGED honest. js/data/settings-defaults.js
// outranks the row's own `def` for any key it names — otherwise moving a default
// into that file would leave this reporting a stale value, and every exported
// file would list a key as "changed" that the player never touched.
function defaultOf(row, G) {
  const sd = dep.SettingsDefaults; if (sd && sd.has(row.k)) return sd.get(row.k);
  return typeof row.def === "function" ? row.def(G) : row.def;
}

// collect(mode, G) → the file's object. mode "changes" (default) lists only
// what differs from the shipped default; "all" lists every key's effective
// value (stored, else the default). Both carry `changed`, the dotted names of
// the keys that differ, and for those the default replaced and its source.
function collect(mode, G) {
  const all = mode === "all";
  const settings = {};
  const defaults = {};
  const where = {};
  const changed = [];
  for (const row of SPEC) {
    const raw = readStored(row);
    const stored = row.normalize && raw !== null ? row.normalize(raw) ?? null : raw;
    const def = defaultOf(row, G);
    const has = stored !== null;
    // A migration stamp rides in EVERY mode (#14139): an unstamped file reads as v1 on import and re-runs the
    // steering ladder over values already current. Unstored, it is this build's own version, never the v1 default.
    if (row.k === "steerSchema") {
      const now = dep.SteerTuning ? dep.SteerTuning.STEER_SCHEMA : undefined;
      const v = has ? stored : now !== undefined ? now : all ? def : undefined;
      if (v !== undefined) (settings[row.group] ||= {})[row.k] = v;
      continue;
    }
    // An undefined default is not known yet (engineTable): nothing to diff against, so never CHANGED.
    let diff = has && !row.info && def !== undefined && (row.changed ? row.changed(stored) : !same(stored, def));
    // perDevice: an UNSET key whose default depends on this device (a phone's
    // LOW resolution, its touch steering weight) exports as null, so loading
    // the file elsewhere keeps THAT device's default instead of pinning ours.
    let value = has ? stored : (all && row.perDevice ? null : def);
    if (diff && !row.whole && isObj(stored) && isObj(def) && Object.keys(def).length) {
      const d = objDiff(stored, def);
      if (!Object.keys(d).length) diff = false;
      if (!all) value = d;   // CHANGES carries the moved fields; ALL the whole effective value (B·H11 hunt)
    }
    if ((!diff && !all) || value === undefined) continue;
    (settings[row.group] ||= {})[row.k] = value;
    if (diff) {
      const name = `${row.group}.${row.k}`;
      changed.push(name);
      (defaults[row.group] ||= {})[row.k] = def;
      where[name] = row.src;
    }
  }
  let build = null;
  try { const m = document.querySelector('meta[name="apex-build"]'); build = (m && m.content) || null; } catch (_) { /* no DOM */ }
  const desktop = thisDesktop(G);   // the same reading applySettings compares against
  const profileDesktop = buttonProfileDesktop();
  const out = {
    format: FORMAT, mode: all ? "all" : "changes", exportedAt: new Date().toISOString(), build,
    buttonResponseSchema: BUTTON_RESPONSE_SCHEMA,
    device: { desktop, userAgent: (typeof navigator !== "undefined" && navigator.userAgent) || null,
      ...(desktop === null || profileDesktop === null ? {} : { buttonProfileDesktop: profileDesktop }) },
    keys: { json: "went through store.set (JSON)", raw: "bare strings from store.rawSet; null = unset" },
    excluded: EXCLUDED,
    changed, settings, defaults, where,
  };
  if (mode === "preferences") {
    out.excluded = "Progress, leaderboards, garage, career and accounts";
    return out;
  }
  const ttlb = collectTtlb();
  if (ttlb && Object.keys(ttlb).length) out.ttlb = ttlb;
  const pb = dep.ProgressBackup, progress = pb ? pb.collect() : null;   // #5992
  if (progress && Object.keys(progress).length) out.progress = progress;
  return out;
}

// TIME-TRIAL LEADERBOARDS (apex26.ttlb.<trackId>). Optional in the settings
// file: old backups without `ttlb` still import. Export includes refused session writes;
// import validates through GameStore.ttParseBoard (same filter as ttBoard) and
// merges per track via ttBoardAdd so caps and class limits stay enforced.
const TTLB_TRACK_RE = /^[A-Za-z0-9_.-]{1,64}$/;
// Include every supported custom circuit as well as the shipped roster. The
// old 64-track cap refused our own exports once 13 customs joined 52 natives.
// Keep the legacy floor for backups from builds with a different roster.
function ttlbTracksMax() {
  const tr = dep.Tracks, ct = dep.CustomTracks, native = tr && Array.isArray(tr.LIST) ? tr.LIST.filter((t) => t && !t.custom).length : 0;
  const custom = ct && ct.LIMITS ? ct.LIMITS.items : 0;
  return Math.max(64, native + custom);
}
// Read disk without load-time repairs, then overlay refused JSON writes. Those
// values are still usable in GameStore (including keys disk never accepted),
// and exporting them is the player's recovery path. Never retry a write here.
function collectJson(accept) {
  const out = {};
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const full = localStorage.key(i);
      if (!full || !full.startsWith("apex26.")) continue;
      const k = full.slice(7);
      if (!accept(k)) continue;
      const raw = localStorage.getItem(full);
      if (raw !== null) { try { out[k] = JSON.parse(raw); } catch (_) { /* not ours to repair */ } }
    }
  } catch (_) { /* blocked disk: session writes can still be exported below */ }
  const s = liveStore();
  // Refused writes and mirror rows boot restored into the session only (#8167). sessionKeys lists
  // cached keys alone: a serialization refusal never populated the cache, so disk wins there.
  if (s && s.sessionKeys) for (const k of s.sessionKeys()) {
    if (!accept(k)) continue;
    try {
      const value = s.getStored(k);
      if (value == null) delete out[k];   // a refused delete restores from the mirror as null
      else out[k] = JSON.parse(JSON.stringify(value));
    } catch (_) { /* an unserializable session value cannot replace valid disk data */ }
  }
  return out;
}
function ttlbEntryKey(e) {
  return JSON.stringify({ t: e.t, teamId: e.teamId, code: e.code, name: e.name, ts: e.ts, context: e.context || null });
}
function ttlbParseBoard(b) {
  const gs = dep.GameStore; if (gs && gs.ttParseBoard) return gs.ttParseBoard(b);
  let laps = [];
  if (Array.isArray(b)) laps = b;
  else if (b && b.v === 2 && Array.isArray(b.laps)) {
    const cls = Array.isArray(b.classes) ? b.classes : [];
    laps = b.laps.map((e) => {
      if (!e || typeof e !== "object") return null;
      const o = {};
      for (const k of Object.keys(e)) if (k !== "c") o[k] = e[k];
      if (Number.isInteger(e.c) && cls[e.c]) o.context = cls[e.c];
      return o;
    });
  }
  return laps.filter((e) => e && Number.isFinite(e.t) && e.t > 0);
}
function collectTtlb() {
  const out = {};
  const boards = collectJson((k) => k.startsWith("ttlb.") && TTLB_TRACK_RE.test(k.slice(5)));
  for (const [k, raw] of Object.entries(boards)) {
    const laps = ttlbParseBoard(raw);
    if (laps.length) out[k.slice(5)] = GameStore.ttPackBoard && laps.some(lap => lap.context)
      ? GameStore.ttPackBoard(laps) : laps;
  }
  return out;
}
function applyTtlb(bag) {
  if (!bag || typeof bag !== "object" || Array.isArray(bag)) return { applied: 0, skipped: 0, rejected: 0 };
  if (!GameStore || !GameStore.ttBoardAddResult || !GameStore.ttBoard) {
    return { applied: 0, skipped: 0, rejected: 0 };
  }
  const tracks = Object.keys(bag);
  const maxTracks = ttlbTracksMax(), maxLaps = maxTracks * 6 * 10;   // 6 classes × 10 laps per board
  // A saved board can outlive the roster that supplied it (including boards from
  // other profiles). One-lap boards cost less to restore than full 60-lap boards.
  if (tracks.length > maxLaps) return { applied: 0, skipped: tracks.length, rejected: tracks.length };
  let applied = 0, skipped = 0, rejected = 0, failed = 0, lapsSeen = 0;
  for (const trackId of tracks) {
    if (!TTLB_TRACK_RE.test(trackId)) { skipped++; rejected++; continue; }
    const raw = bag[trackId];
    const laps = ttlbParseBoard(raw);
    const rawLen = Array.isArray(raw) ? raw.length : (raw && raw.laps && Array.isArray(raw.laps) ? raw.laps.length : 0);
    rejected += Math.max(0, rawLen - laps.length);
    const seen = new Set(GameStore.ttBoard(trackId).map(ttlbEntryKey));
    const newlySaved = new Set();
    for (const lap of laps) {
      if (lapsSeen >= maxLaps) { skipped++; continue; }
      lapsSeen++;
      const k = ttlbEntryKey(lap);
      if (seen.has(k)) {
        if (GameStore.store.failedKeys().some((f) => f.key === "ttlb." + trackId)) {
          try { if (GameStore.ttBoardSaveResult(trackId).durable) applied++; else failed++; } catch (_) { failed++; }
        } else skipped++;
        continue;
      }
      try {
        const result = GameStore.ttBoardAddResult(trackId, lap);
        if (result.ok) seen.add(k);
        if (!result.durable) failed++;
        else newlySaved.add(k);
      } catch (_) { failed++; }
    }
    const retained = new Set(GameStore.ttBoard(trackId).map(ttlbEntryKey));
    for (const key of newlySaved) {
      if (retained.has(key)) applied++;
      else skipped++;
    }
  }
  return { applied, skipped, rejected, failed };
}

// SAVE GARAGE FILE waits for the boot mirror restore: until then a mirror-only row is unknown (#8167).
const garageExport = () => Promise.resolve(GameStore.store.mirror && GameStore.store.mirror.ready).catch(() => null).then(collectGarage);
// Every disk and refused-session key passes the same garage allowlist.
function collectGarage() {
  const out = collectJson(isGarageKey);
  let build = null;
  try { const m = document.querySelector('meta[name="apex-build"]'); build = (m && m.content) || null; } catch (_) { /* no DOM */ }
  return { format: GARAGE_FORMAT, exportedAt: new Date().toISOString(), build,
           excluded: GARAGE_EXCLUDED, count: Object.keys(out).length, garage: out };
}

// Both importers return {ok, applied, skipped, reason}. Treat files as player input.
// Silently skip unknown keys. Only SPEC settings and isGarageKey garage entries
// may write to the storage namespace.
// The longest string setting a real file carries is a short id, a hex colour or a log namespace list.
const FREE_STRING_MAX = 1024;
function typeOk(v, def, row) {
  // A null default normally accepts any shape. Keep IDs for circuits absent from this device.
  if (row?.k === "favTracks") return v === null || (Array.isArray(v) && v.every(id => typeof id === "string" && id.trim().length > 0));
  if (v === null && row && row.nullable) return true;  // legacy empty race draft clears its override
  if (row && row.table) return isObj(v);               // an engine table, known or not yet (engineTable)
  // The scale.js sliders use null for automatic and only read numbers.
  if (["uiScale", "hudScale", "hudBtnScale", "hudBtnOpacity", "hudPanelOpacity"].includes(row?.k)) return v === null || Number.isFinite(v);
  if (row && row.lane === "raw" && v !== null && typeof v === "object") return false;
  if (def === null || def === undefined) return true;   // "unset" default: any shape
  if (typeof def === "object") return v !== null && typeof v === "object" && Array.isArray(v) === Array.isArray(def);
  // A free string row (no oneOf, no normalize) would otherwise take up to SETTINGS_MAX_BYTES into storage (#13100 m1).
  if (typeof def === "string") return typeof v === "string" && v.length <= FREE_STRING_MAX;
  if (typeof def === "number") return Number.isFinite(v);
  return typeof v === typeof def;
}
// Which kind of device this page runs on, read the way collect() writes file.device.desktop.
function thisDesktop(G) {
  if (typeof document !== "undefined" && document.body && document.body.classList) return Dom.isDesktop();
  return G && G.gfx && typeof G.gfx.isMobile === "boolean" ? !G.gfx.isMobile : null;
}
// The primary pointer can change when a tablet docks. Use the same hardware
// signals as the renderer facade, without its forceMobileTier test override.
function buttonProfileDesktop() {
  if (typeof navigator === "undefined" || !navigator.userAgent) return null;
  const { userAgent, maxTouchPoints } = navigator;
  if (/iPhone|iPad|iPod|Android/i.test(userAgent)) return false;
  if (!Number.isFinite(maxTouchPoints)) return null;
  return !(maxTouchPoints > 1 && /Mac/.test(userAgent));
}
// Backup groups predate the settings navigation. Reset scopes follow the visible
// pages instead: Controls must include the input keys historically filed as driving.
const RESET_INFO = Object.freeze({
  controls: "Steering input and feel, touch pedals and button layout, keyboard bindings, and all controller mappings and calibration.",
  advanced: "Steering response, curves, smoothing, dead zones, sensitivity, handling, overall speed and feedback.",
  driving: "Driving assistance, gears, throttle and active aero. Race rules and circuit setup stay saved.",
  display: "HUD layout and visibility, driving line colour and opacity, camera framing, helmet and visor settings.",
  appearance: "Menu appearance, sizing and layouts. Garage room, crew and lighting choices, saved appearance profiles and personal photos stay saved.",
  a11y: "Accessibility, captions, text size, contrast and hold/toggle controls. Reduced motion returns to the device setting.",
  audio: "Music, sound, radio, volumes and audio tuning. Connected music accounts stay connected.",
  graphics: "Graphics quality, renderer, resolution and feature overrides. Defaults adapt to this device.",
  files: "All game preferences, control bindings and controller profiles. Saves, best laps, garage builds, photos, favourite circuits and saved appearance profiles stay saved.",
});
// Which reset pages own a row beyond its group: the row's own `scope` tags in SPEC (settings-export.js, #7923).
// input: Controls; aids: Driving; access: Accessibility; line, ui: HUD & Camera; advanced: Advanced.
// autoThrottle is both input and aids: Controls and Driving each reset it.
const scoped = (row, tag) => !!row.scope && row.scope.includes(tag);
function resetInfo(section) { return Object.hasOwn(RESET_INFO, section) ? RESET_INFO[section] : null; }
function resetOwns(row, section) {
  if (row.info || row.k === "favTracks" || row.k === "appearanceProfiles") return false;
  if (section === "files") return true;
  if (row.k === "controlButtonPresets") return false;
  const steering = row.group === "steering" && !scoped(row, "aids");
  if (section === "advanced") return steering || scoped(row, "advanced");
  if (section === "controls") return steering || row.group === "controls" || scoped(row, "input");
  if (section === "driving") return row.k === "preset" || scoped(row, "aids");
  if (section === "a11y") return row.group === "a11y" || scoped(row, "access");
  if (section === "appearance") {
    if (row.k === "garageLook" || row.k === "crewLook" || row.k === "garageMood") return false;
    return (row.group === "appearance" && !scoped(row, "access")) || row.k === "uiScale";
  }
  if (section === "display") return (row.group === "hud" || row.group === "camera" || scoped(row, "line") || scoped(row, "ui")) && row.k !== "uiScale" && !scoped(row, "input");
  if (section === "graphics") return row.group === "display" && !scoped(row, "ui") && !scoped(row, "input");
  return section === "audio" && row.group === "audio";
}
function resetSettings(section) {
  if (!resetInfo(section)) return { ok: false, reason: "Unknown reset section", applied: 0, failed: 0 };
  // Remove overrides rather than copying defaults: boot owns adaptive/device
  // defaults and migrations. Never enumerate storage or touch progress stores.
  const writes = SPEC.filter(row => resetOwns(row, section)).map(row => [row, null]);
  try {
    const result = writePreferences(writes);
    return { ...result, ok: result.failed === 0, reason: result.failed ? result.reason : null };   // its own reason (#14284)
  } catch (_) { return { ok: false, applied: 0, failed: 1, reason: "Storage is unavailable. Nothing was reset." }; }
}

function writePreferences(writes) {
  const stored = (k) => (GameStore.store.getStored ? GameStore.store.getStored(k) : GameStore.store.get(k, undefined));
  const before = writes.map(([row]) => [row, row.lane === "raw" ? GameStore.store.raw(`apex26.${row.k}`, { storedOnly: true }) : stored(row.k)]);
  const rows = [];
  function write(row, value, reason) {
    try {
      const key = `apex26.${row.k}`;
      const ok = row.lane !== "raw" ? GameStore.store.set(row.k, value)
        : value == null ? GameStore.store.rawDel(key) : GameStore.store.rawSet(key, String(value));
      if (ok !== false) return;
    } catch (_) { /* use the same receipt for exceptions and refused writes */ }
    rows.push({ section: "settings", key: row.k, status: "failed", reason });
  }
  // An imported null unsets a key. A stored JSON null in the snapshot is kept verbatim.
  for (const [row, value] of writes) write(row, value === null ? undefined : value, "write refused");
  const failed = rows.length;
  if (!failed) return { applied: writes.length, failed };
  for (const [row, prev] of before) write(row, prev, "rollback refused");
  const reason = rows.length === failed ? "Preferences were not changed." : "Some preferences could not be restored.";
  return { applied: 0, failed, rows, reason };
}

function applySettings(file, G) {
  if (!file || file.format !== FORMAT) return { ok: false, reason: `not an ${FORMAT} file`, applied: 0, skipped: 0 };
  // A file is player input: a non-object `settings` or group is "nothing here",
  // never a value to assign into (strict mode throws on a primitive, #2191).
  const groups = SaveFile.migrate("settings", 1, file.settings, file).data;   // legacy shapes + steerSchema (#7933 m1)
  // A FILE FROM THE OTHER KIND OF DEVICE (#5005): a desktop's renderer, quality and resolution pinned on the
  // phone boot desktop graphics. Every perDevice row stays this device's own; the receipt counts them skipped.
  const device = isObj(file.device) ? file.device : null;
  const here = thisDesktop(G), there = device?.desktop;
  // A file that does not say which kind of device saved it (no or a broken `device` block: hand-built, older)
  // is treated as the other kind on a page that knows its own: pinning its resolution and renderer here is
  // the #5005 failure (#5743 S4).
  const crossDevice = typeof here === "boolean" && (typeof there !== "boolean" || here !== there);
  const restoreAdaptiveDefaults = file.mode === "all" && typeof here === "boolean" && here === there;
  const profileHere = buttonProfileDesktop();
  const hasProfileClass = device && Object.hasOwn(device, "buttonProfileDesktop");
  // Older undocked tablet files already say desktop:false. A desktop:true
  // legacy file cannot distinguish a docked iPad with a Mac UA from a Mac.
  const profileMatches = hasProfileClass
    ? typeof there === "boolean" && typeof profileHere === "boolean" && profileHere === device.buttonProfileDesktop
    : (profileHere === false ? there === false : !crossDevice);
  const restoreProfileDefaults = file.mode === "all" && profileMatches &&
    (hasProfileClass || profileHere === false || restoreAdaptiveDefaults);
  const writes = [], rows = [];
  let skipped = 0, deviceSkipped = 0;
  for (const row of SPEC) {
    // A migration VERSION is context in the file and must never be written
    // back: an older number would re-run migrations that have already run.
    if (row.info) continue;
    const g = groups[row.group];
    if (!isObj(g) || !Object.prototype.hasOwnProperty.call(g, row.k)) continue;
    // An unset (null) value is nothing to keep out, so it is not a skip either.
    const profile = row.k === "touchButtonProfiles" || row.k === "phoneButtonProfiles";
    if (row.noImport || (profile ? !profileMatches : crossDevice && (row.perDevice || row.deviceBound))) {
      if (g[row.k] !== null) {
        skipped++;
        if (row.noImport) rows.push({ section: "settings", key: row.k, reason: "device-local" });
        else deviceSkipped++;
      }
      continue;
    }
    // normalizeReport also counts the parts a partial clean drops (#14141 H5).
    const report = row.normalizeReport ? { dropped: 0 } : null;
    const v = report ? row.normalizeReport(g[row.k], report) : row.normalize ? row.normalize(g[row.k]) : g[row.k];
    if (v === undefined) { skipped++; continue; }
    if (report && report.dropped) {
      skipped += report.dropped;
      rows.push({ section: "settings", key: row.k, reason: report.dropped + (report.dropped === 1 ? " part" : " parts") + " not on this build", dropped: report.dropped });
      // Nothing usable left: keep the receiver's own value rather than clearing it.
      if (v === null) continue;
    }
    if (v === null && row.perDevice) {
      // An ALL backup from the same device class records that this preference was unpinned.
      if (profile ? restoreProfileDefaults : restoreAdaptiveDefaults) writes.push([row, null]);
      continue;
    }
    const def = defaultOf(row, G);
    // null restores OS-following motion; it is not an unknown enum member.
    if ((!row.freeShape && !typeOk(v, def, row)) || (row.oneOf && !(v === null && def === null) && !row.oneOf.includes(v))) { skipped++; continue; }
    // collect("changes") omits fields matching the sender's defaults on these rows.
    // Merge at the same depth as objDiff, retaining the receiver's unrelated edits.
    const depth = row.mergeDepth || (!row.whole && isObj(def) && Object.keys(def).length ? 1 : 0);
    const sparse = file.mode === "changes" && depth && isObj(v);
    const stored = sparse ? readStored(row) : null;
    // The profile cleaner fills in an empty list even for a marker-only file.
    // Keep the receiver's list unless the changes file explicitly supplies one.
    if (sparse && row.k === "padProfiles" && !Object.hasOwn(g[row.k], "devices") && Array.isArray(stored?.devices)) {
      v.devices = stored.devices;
    }
    // Same for the claim: the cleaner fills legacyClaimed:false, and a reset claim re-migrates the legacy pad map (#6446).
    if (sparse && row.k === "padProfiles" && !Object.hasOwn(g[row.k], "legacyClaimed") && typeof stored?.legacyClaimed === "boolean") {
      v.legacyClaimed = stored.legacyClaimed;
    }
    writes.push([row, sparse ? mergeChangedFields(stored, v, depth) : v]);
  }
  // A file from before ADAPTIVE help (no such key) sets a fixed level: a new phone's first-boot ADAPTIVE would raise it (#16069).
  if (writes.some(([row]) => row.k === "drivingHelp") && !Object.hasOwn(groups.steering, "assistsAdaptive")) {
    const adaptive = SPEC.find(row => row.k === "assistsAdaptive");
    if (readStored(adaptive) === true) writes.push([adaptive, false]);
  }
  // Earlier files shared one response across both surfaces. Only copy a
  // validated Touch write, so the same device and unset rules apply to Phone.
  if ((file.buttonResponseSchema === undefined || file.buttonResponseSchema === 1) &&
      isObj(groups.driving) && !Object.hasOwn(groups.driving, "phoneButtonProfiles")) {
    const touch = writes.find(([row]) => row.k === "touchButtonProfiles");
    if (touch) {
      const phone = SPEC.find(row => row.k === "phoneButtonProfiles");
      const store = GameStore.store;
      const existing = store.getStored ? store.getStored(phone.k) : store.get(phone.k, undefined);
      if (existing === undefined || existing?.inherited === true) {
        writes.push([phone, { ...(touch[1] ?? defaultOf(phone, G)), inherited: true }]);
      }
    }
  }
  const result = writePreferences(writes);
  let { applied, failed } = result;
  const preferences = { applied, skipped, failed };
  if (failed) rows.push(...result.rows);
  const ttlb = applyTtlb(file.ttlb);
  applied += ttlb.applied;
  skipped += ttlb.skipped;
  failed += ttlb.failed || 0;
  // PROGRESS (#5992, js/ui/progress-backup.js): merged like ttlb; a file without it imports as before.
  const pb = dep.ProgressBackup, progress = pb ? pb.apply(file.progress) : { applied: 0, skipped: 0, rejected: 0, failed: 0 };
  applied += progress.applied;
  skipped += progress.skipped;
  failed += progress.failed;
  return { ok: !failed || applied > 0, applied, skipped, failed, rows, rejectedTtlb: ttlb.rejected || 0, rejectedProgress: progress.rejected, deviceSkipped, sections: { preferences, leaderboards: ttlb, progress }, reason: result.reason || null };
}
function applyGarage(file) {
  if (!file || file.format !== GARAGE_FORMAT) return { ok: false, reason: `not an ${GARAGE_FORMAT} file`, applied: 0, skipped: 0 };
  const g = file.garage || {};
  const prepared = {};
  let applied = 0, skipped = 0, failed = 0, droppedLiveries = 0, remappedLiveries = 0;
  for (const k of Object.keys(g)) {
    const sheet = k.startsWith("careerSetup.") ? "setup." + k.slice(12) : null;   // a pre-#7937-m4 file: same key and size rule
    if (!isGarageKey(sheet || k)) { skipped++; continue; }
    const v = garageValue(sheet || k, g[k]);
    if (v === undefined) { skipped++; continue; }
    if (k.indexOf("livery.custom.") === 0 && Array.isArray(g[k])) droppedLiveries += g[k].length - v.length;
    prepared[k] = v;
  }
  // Repair each team as one import unit so a selected colliding id follows the
  // custom paint to its new id regardless of key order in the JSON file.
  for (const k of Object.keys(prepared)) {
    if (k.indexOf("livery.custom.") !== 0) continue;
    const teamId = k.slice("livery.custom.".length), selectedKey = "livery." + teamId;
    const hasImportedSelection = Object.prototype.hasOwnProperty.call(prepared, selectedKey);
    const normalized = CustomLiveries.normalizeImported(
      teamId, prepared[k], hasImportedSelection ? prepared[selectedKey] : undefined);
    prepared[k] = normalized.liveries;
    if (hasImportedSelection) prepared[selectedKey] = normalized.selectedId;
    else if (normalized.catalogAvailable) {
      prepared[selectedKey] = CustomLiveries.coherentImportedSelection(
        teamId, normalized.liveries, GameStore.store.get(selectedKey, "default"));
    }
    remappedLiveries += normalized.repaired;
  }
  for (const k of Object.keys(prepared)) {
    if (k.indexOf("livery.") !== 0 || k.indexOf("livery.custom.") === 0) continue;
    const teamId = k.slice("livery.".length), customKey = "livery.custom." + teamId;
    const customs = Object.prototype.hasOwnProperty.call(prepared, customKey)
      ? prepared[customKey] : GameStore.store.get(customKey, []);
    prepared[k] = CustomLiveries.coherentImportedSelection(teamId, customs, prepared[k]);
  }
  // One unit, like writePreferences: a refused write puts every prepared key back (#6478 row 3).
  const store = GameStore.store;
  const before = Object.keys(prepared).map((k) => [k, store.getStored ? store.getStored(k) : store.get(k, undefined)]);
  for (const k of Object.keys(prepared)) {
    try { if (store.set(k, prepared[k]) !== false) applied++; else failed++; } catch (_) { failed++; }
  }
  if (failed) {
    restoreKeys(store, before);
    applied = 0;
  }
  // A rollback applied nothing: the file did not load (#11000 G268).
  const res = { ok: !failed, applied, skipped, failed, reason: failed ? `storage refused — ${failed} not saved` : null };
  if (droppedLiveries) { res.droppedLiveries = droppedLiveries; Log.warn("ui", "garage file: livery rows failed the shape check", { droppedLiveries }); }
  if (remappedLiveries) res.remappedLiveries = remappedLiveries;
  return res;
}
// RESET TO THE SHIPPED GARAGE. Fresh installs never need this — GameStore.get
// already answers from GarageDefaults on a miss — but a player who diverged
// and wants the factory look back does. Clear every garage-shaped key first
// so extras the shipped file does not name (an invented team, a one-off
// setup.*) cannot linger, then apply GarageDefaults.file() through the same
// loader a hand-picked export uses. Career / season / settings stay out.
// Put [key, storedValue] pairs back (undefined removes); a refusing store keeps what it can.
function restoreKeys(store, pairs) {
  for (const [k, prev] of pairs) {
    try { store.set(k, prev); } catch (_) { /* storage is refusing */ }
  }
}
// Every sibling is read through `dep` at call time (:16): a harness or lazy unload can drop
// GarageDefaults or GameStore while mirror.ready is pending (#13100 m2).
async function resetGarage() {
  const noDefaults = { ok: false, reason: "no shipped garage defaults", applied: 0, skipped: 0 };
  const noStore = { ok: false, reason: "garage storage is unavailable", applied: 0, skipped: 0 };
  if (!dep.GarageDefaults?.file) return noDefaults;
  const store = dep.GameStore?.store; if (!store) return noStore;
  try { if (store.mirror) await store.mirror.ready; }
  catch (_) { return noStore; }
  if (store.mirror && !store.mirror.inventoryKnown) return { ok: false, reason: "garage recovery is unavailable — reload and retry", applied: 0, skipped: 0 };
  // Read the shipped file before clearing anything, so a missing one costs the player nothing.
  const gd = dep.GarageDefaults;
  let shipped = null;
  try { shipped = gd && gd.file ? gd.file() : null; } catch (_) { shipped = null; }
  if (!isObj(shipped)) return noDefaults;
  const doomed = store.knownKeys().filter(isGarageKey);
  // A refused default write must not cost the player the team, liveries and setups it cleared (#6478 row 1).
  const snapshot = doomed.map((k) => [k, store.getStored ? store.getStored(k) : store.get(k, undefined)]);
  let failed = 0;
  for (const k of doomed) {
    try { if (store.set(k, undefined) === false) failed++; } catch (_) { failed++; }
  }
  // A refused delete leaves a half-cleared garage: put it back and apply nothing (#11000 G268).
  const result = failed ? { ok: false, applied: 0, skipped: 0, failed: 0 } : applyGarage(shipped);
  if (result.failed || failed) { restoreKeys(store, snapshot); result.restored = true; }
  result.failed = (result.failed || 0) + failed;
  // A reload must not restore a quota-refused garage row from its old mirror.
  if (store.mirror && (store.mirror.pending || store.mirror.inFlight)) {
    try { if (!await store.mirrorFlush()) result.failed++; } catch (_) { result.failed++; }
  }
  if (result.failed) { result.ok = false; result.reason = `storage refused — ${result.failed} not saved`; }
  return result;
}

function migrateSlot(raw, flavour) {
  if (raw == null) return null;
  // Clone before migrateCareer: it mutates in place, and export must not
  // rewrite the live Career.data() object sitting in the store cache.
  let copy = raw;
  try { copy = JSON.parse(JSON.stringify(raw)); } catch (_) { return null; }
  // A flavour-less row takes its key's flavour first: migrateCareer would stamp "driver" on a
  // career.myteam.N row and the backup gate would refuse the whole file (#14126 R1; #12464 B2).
  if (flavour && copy && typeof copy === "object" && !Array.isArray(copy) && copy.flavour == null) copy.flavour = flavour;
  const gs = dep.GameStore; if (gs && gs.migrateCareer) return gs.migrateCareer(copy);
  return copy && typeof copy === "object" && !Array.isArray(copy) ? copy : null;
}
// Ask the shared authority about opaque future saves before migration can
// discard them. It reads only the version and the team, so unrelated legacy
// coercion, shape and size decisions cannot hide a newer build's save.
// validate() skips a bad row and names it in `rejected` instead of refusing the file.
function careerRowReason(flavour, data) {
  const r = CareerBackup.validate({ format: CareerBackup.FORMAT, slots: [{ flavour, i: 0, data }] });
  return r.reason || (r.rejected && r.rejected[0] && r.rejected[0].reason) || null;
}
const futureCareerSlot = (raw) => SaveMigrate.newerBuild(raw);
// migrateSlot coerces money:"abc" to 0, which would restore a poisoned file as
// a zero-credit career; ask the backup gate about the RAW money first.
function poisonedCareerMoney(raw, flavour) {
  if (!dep.CareerBackup || !raw || typeof raw !== "object"
      || !Object.prototype.hasOwnProperty.call(raw, "money")) return false;
  return careerRowReason(flavour, { money: raw.money }) === "nan-money";
}
// A slot's own setup sheet (#7937 m1; the save registry's careerSetup.* row) rides with that slot.
const CAREER_SHEET_RE = new RegExp("^careerSetup\\.(driver|myteam)\\.([0-2])\\.(" + SaveMigrate.SETUP.TEAM_ID + ")$");
// Clean-room fix 70: the season save, licence badges and daily history travel in the career
// file too, under CareerBackup's envelope names, so a player with no career still backs them up.
// `records` is CareerBackup's pass-through extra (#6478 row 11).
const CAREER_EXTRA_KEYS = Object.freeze({ season: "season", badges: "badges", daily: "daily.v1", records: "records" });
function collectCareer() {
  const out = {};
  let n = 0;
  const store = liveStore(), cb = dep.CareerBackup;
  for (const f of CAREER_FLAVOURS) {
    for (let i = 0; i < CAREER_SLOT_N; i++) {
      const k = "career." + f + "." + i;
      let raw = null;
      if (store && store.get) raw = store.get(k, null);
      else {
        try {
          const s = localStorage.getItem("apex26." + k);
          if (s != null) raw = JSON.parse(s);
        } catch (_) { raw = null; }
      }
      const c = futureCareerSlot(raw) ? JSON.parse(JSON.stringify(raw)) : migrateSlot(raw, f);
      if (!c) continue;
      out[k] = c;
      n++;
      // Its setup sheets ride right after it (#7937 m1).
      const sheets = cb ? cb.slotSheets(f, i, c.seed) : null;
      for (const team of Object.keys(sheets || {})) out["careerSetup." + f + "." + i + "." + team] = sheets[team];
    }
  }
  let live = null;
  if (store && store.get) live = store.get("careerSlot", null);
  else {
    try {
      const s = localStorage.getItem("apex26.careerSlot");
      if (s != null) live = JSON.parse(s);
    } catch (_) { live = null; }
  }
  if (typeof live === "string" && /^((driver|myteam):[0-2])$/.test(live)) {
    out.careerSlot = live;
    n++;
  }
  let build = null;
  try { const m = document.querySelector('meta[name="apex-build"]'); build = (m && m.content) || null; } catch (_) { /* no DOM */ }
  const extras = {};
  const dropped = [];   // validate() refuses the WHOLE file over one bad extra (#7737 row 2): drop and name it
  for (const [name, key] of Object.entries(CAREER_EXTRA_KEYS)) {
    const v = store && store.get ? store.get(key, null) : null;
    const why = isObj(v) && careerExtraReason(name, v);
    if (why) { dropped.push(why); Log.warn("ui", "career file: extra dropped", { name, why }); } else if (isObj(v)) { extras[name] = JSON.parse(JSON.stringify(v)); n++; }
  }
  return Object.assign({ format: CAREER_FORMAT, exportedAt: new Date().toISOString(), build,
           excluded: CAREER_EXCLUDED, count: n, careers: out }, extras, dropped.length ? { dropped } : null);
}
// null when CareerBackup.validate keeps this extra, else its reason; without the lazy module, its byte caps.
function careerExtraReason(name, v) {
  const cb = dep.CareerBackup; if (cb) { const r = cb.validate({ format: cb.FORMAT, slots: [], [name]: v }); return r.ok ? null : r.reason; }
  try { return new Blob([JSON.stringify(v)]).size > (name === "daily" ? CAREER_FILE_MAX_BYTES : 256 * 1024) ? name + "-too-large" : null; } catch (_) { return name + "-invalid"; }
}
function careerMirror() {
  const s = liveStore();
  return !s || typeof s.recoveryStatus !== "function" ? { pending: false, known: true, reason: null } : s.recoveryStatus();
}
const careerReady = () => SaveFileUI.careerReady();   // read at call time (js/ui/save-file-ui.js, #7933 m4)
// A snapshot armed before the bundle landed holds no revisions: take it at apply time.
// The doors read through SaveFile (#7933 m3): one reader, one skip-the-bad-part policy, the same writers.
const loadCareer = (file, revisions) => careerReady().then(() => SaveFile.applyDoor("career", file, {
  revisions: revisions && Object.keys(revisions.expectedRevisions).length ? revisions : undefined }));
// Freeze all possible destinations before opening the asynchronous picker.
function careerRevisions() {
  const expectedRevisions = {};
  const cb = dep.CareerBackup; if (cb) for (const f of CAREER_FLAVOURS) {
    for (let i = 0; i < CAREER_SLOT_N; i++) expectedRevisions[f + ":" + i] = cb.revisionOf(f, i);
  }
  const s = liveStore();
  return { expectedRevisions, expectedSelectionRevision: s && s.keyRevision ? s.keyRevision("careerSlot") : null };
}
async function applyCareer(file, revisions) {
  const refused = (reason) => ({ ok: false, reason, applied: 0, skipped: 0, failed: 0 });
  if (!file || file.format !== CAREER_FORMAT) return refused(`not an ${CAREER_FORMAT} file`);
  const bag = file.careers;
  if (!bag || typeof bag !== "object" || Array.isArray(bag)) return refused("invalid careers");
  if (Object.keys(bag).length > CAREER_BAG_KEYS_MAX) return refused("too many careers");
  const cb = dep.CareerBackup;
  if (!cb) return refused("career backup unavailable");
  const slots = [];
  let skipped = 0, liveSlot;
  const skippedSlots = new Set();
  const sheets = {};   // "f:i" → { team: sheet } (#7937 m1)
  for (const k of Object.keys(bag)) {
    const sheet = CAREER_SHEET_RE.exec(k);
    if (!sheet && !isCareerKey(k)) { skipped++; continue; }
    if (sheet) {
      const id = sheet[1] + ":" + sheet[2], v = cb.sheetValue(sheet[3], bag[k]);
      const row = sheets[id] || (sheets[id] = {});
      if (v === undefined || Object.keys(row).length >= cb.SHEETS_PER_SLOT) skipped++;
      else row[sheet[3]] = v;
      continue;
    }
    if (k === "careerSlot") {
      if (typeof bag[k] === "string" && /^(driver|myteam):[0-2]$/.test(bag[k])) liveSlot = bag[k];
      else skipped++;
      continue;
    }
    const match = CAREER_SLOT_RE.exec(k);
    // A newer build's slot is skipped and counted, never written; the rest imports (#6602 D2(a)).
    const skip = () => { skipped++; skippedSlots.add(match[1] + ":" + match[2]); };
    if (futureCareerSlot(bag[k])) { skip(); continue; }
    if (poisonedCareerMoney(bag[k], match[1])) { skip(); continue; }
    const c = migrateSlot(bag[k], match[1]);
    if (!c) { skip(); continue; }
    slots.push({ flavour: match[1], i: Number(match[2]), data: c });
  }
  for (const id of Object.keys(sheets)) {   // a sheet whose slot this file does not import is skipped
    const row = slots.find((s) => s.flavour + ":" + s.i === id), n = Object.keys(sheets[id]).length;
    if (row && n) row.setups = sheets[id]; else skipped += n;
  }
  // Never point the device at a slot this file's own row was skipped for.
  if (liveSlot != null && skippedSlots.has(liveSlot)) { liveSlot = undefined; skipped++; }
  const envelope = { format: cb.FORMAT, slots };
  for (const name of Object.keys(CAREER_EXTRA_KEYS)) if (file[name] != null) envelope[name] = file[name];
  const hasExtras = Object.keys(envelope).length > 2;
  if (!slots.length && liveSlot == null && !hasExtras) return { ok: true, applied: 0, skipped, failed: 0, reason: null };
  // Both file formats share the same live-conflict gate and preflight of ALL
  // destination revisions. No slot is written if any destination changed.
  // applyWithUndo keeps each replaced slot as a restore point first, or refuses.
  // applyWithUndo merges the extras: a newer local season stays, badges combine, daily bests are kept.
  const r = await cb.applyWithUndo(envelope,
    Object.assign({}, revisions || careerRevisions(), { liveSlot, includeExtras: hasExtras }));
  // A stop after earlier slots were written is partial, not refused: storage holds them (#11464 U2).
  if (!r.ok && Array.isArray(r.written) && r.written.length) {
    return { ok: true, applied: r.written.length, skipped, failed: 1, reason: r.reason, slot: r.slot };
  }
  if (!r.ok) return { ...refused(r.reason), slot: r.slot };
  const failed = r.failed || 0;
  const applied = Array.isArray(r.applied) ? r.applied.length : r.written.length + (r.selectionWritten ? 1 : 0);
  return { ok: true, applied, skipped: skipped + (Array.isArray(r.rejected) ? r.rejected.length : 0), failed, reason: null };
}

// ── FILE I/O: the thin edge between data and page: save caps, the download, restore summaries ──
const RESTORE_LIMIT_MSG = "File exceeds the restore limit";
const CAREER_FILE_MAX_BYTES = 5 * 1024 * 1024;   // CareerBackup.MAX_BYTES before that lazy module lands
function saveCap(format) {
  if (format === FORMAT) return SETTINGS_MAX_BYTES;
  if (format === GARAGE_FORMAT) return GARAGE_MAX_BYTES;
  if (format === CAREER_FORMAT) { const cb = dep.CareerBackup; return cb ? cb.MAX_BYTES : CAREER_FILE_MAX_BYTES; }
  return Infinity;
}
async function download(obj, name) {   // SaveFile.write builds every file: the legacy writers are retired (#7933 m6)
  const w = SaveFile.saveable(obj);   // its load caps too, so a file that cannot be loaded back is never saved (#6478 row 8)
  if (!w.ok) throw w.reason === "too-large" ? new RangeError(RESTORE_LIMIT_MSG) : new Error("save file: " + w.reason);
  await SaveFile.download(w.file, name);
}
function settingsScope(file) {
  const descriptions = [];
  const groups = isObj(file.settings) ? file.settings : {};
  // The steering stamp is context (#14139), not a setting: a no-change file still reads as empty.
  const settings = Object.entries(groups).reduce((n, [g, group]) => n + (isObj(group) ? Object.keys(group).filter((k) => !(g === "steering" && k === "steerSchema")).length : 0), 0);
  if (settings) descriptions.push(settings + (settings === 1 ? " settings entry in file" : " settings entries in file"));
  if (isObj(file.ttlb)) descriptions.push("time-trial boards merged for " + Object.keys(file.ttlb).length + " circuits");
  const progress = file.progress || {};
  if (progress.seasonCfg) descriptions.push("season setup replaced");
  if (progress.circuitMastery) descriptions.push("circuit mastery merged");
  if (progress.ghosts) descriptions.push("fastest ghosts kept");
  if (progress.learnMedals) descriptions.push("best LEARN medals merged");
  if (progress.circuits) descriptions.push("custom circuits merged");
  if (["onboarded", "onboardRaces", "pitTaught"].some(key => key in Object(progress))) descriptions.push("onboarding progress merged");
  return descriptions.length ? descriptions.join(", ") : "No supported settings or progress";
}
function restoreSummary(result) {
  const parts = [];
  for (const [label, values] of Object.entries(result.sections || { preferences: result })) {
    const totals = [];
    for (const outcome of ["applied", "skipped", "rejected", "failed"]) {
      if (values[outcome]) totals.push(values[outcome] + " " + outcome);
    }
    if (totals.length) parts.push(label + " (" + totals.join(", ") + ")");
  }
  if (result.deviceSkipped) parts.push(result.deviceSkipped + " device-specific preferences kept local");
  if (result.reason) parts.push(result.reason.replace(/\.$/, ""));
  for (const row of result.rows || []) parts.push((row.key || row.section || "File") + " (" + row.reason + ")");
  if (result.sections?.progress?.circuitNote) parts.push(result.sections.progress.circuitNote);
  return "Restore result: " + (parts.join(". ") || "No changes") + ".";
}
function stamp() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}`;
}

// ── UI: the SETTINGS › FILES page, the reset prompt, the GARAGE / CAREER rows ─
/** @type {null | (() => void)} */
let resetPrompt = null;
let resetLeave = false;
/** @param {{ focus?: boolean }} [opts] */
function resetRow(section, button, opts) {
  const scope = resetInfo(section);
  if (!scope || !button?.parentNode) return;
  resetPrompt?.();
  const host = document.createElement("div"), note = document.createElement("p");
  const confirm = document.createElement("button"), cancel = document.createElement("button");
  note.className = "adv-help"; note.setAttribute("data-help", "keep"); note.setAttribute("role", "status");
  note.textContent = scope + " The game reloads after resetting, ending the current race. Saved progress is kept.";
  host.setAttribute("data-reset-prompt", ""); confirm.setAttribute("data-reset-confirm", "");
  confirm.type = cancel.type = "button";
  confirm.textContent = "CONFIRM RESET & RELOAD"; cancel.textContent = "CANCEL";
  confirm.setAttribute("aria-label", "Confirm reset. " + scope + " Reload ends the current race.");
  const clear = () => { host.remove(); resetPrompt = null; };
  cancel.onclick = () => { clear(); button.focus(); };
  confirm.onclick = () => {
    confirm.disabled = cancel.disabled = true;
    const result = resetSettings(section);
    if (!result.ok) {
      note.textContent = result.reason; confirm.disabled = cancel.disabled = false; return;
    }
    location.reload();
  };
  host.append(note, cancel, confirm); button.parentNode.insertBefore(host, button.nextSibling);
  resetPrompt = clear;
  const nav = dep.SettingsNav; if (!resetLeave && nav && nav.onLeave) {
    nav.onLeave(() => resetPrompt?.()); resetLeave = true;
  }
  if (opts?.focus !== false) cancel.focus(); // A repeated Enter must never end a race.
}

// Settings backups have their own page; renderer diagnostics stay in DISPLAY.
//
// FIVE buttons, two files. Saving is one tap. LOADING IS TWO: it overwrites
// what is already stored and then reloads the page, which is not something a
// mis-tap should do, so the first tap arms and says so and the second commits.
// The arm clears itself after ARM_MS, and arming either loader disarms the
// other.
const ARM_MS = 4000;
// The live UI half, set by create(). js/garage/setup-sheet.js reaches the
// garage row through the module rather than through the G façade: the row is
// UI this module owns, and G's contract is for state game.js hands out.
let _ui = null;
function create(G) {
  const tick = () => { const au = dep.GameAudio; if (G.soundOn && au && au.uiTick) au.uiTick(); };
  let picker = null;
  let _slot = null;   // one armed loader at a time (Dom.armSlot, #9576 m1), made at first use
  const slot = () => _slot || (_slot = Dom.armSlot({ ms: ARM_MS }));
  let leaveSubscribed = false;
  let pickVersion = 0;
  let reloading = false;
  const transfer = SaveFileUI.restoreRunner(() => reloading, () => { ++pickVersion; });
  let review = null;
  const receiptKey = "apex26.settingsRestoreReceipt";
  function clearReview() {
    if (!review) return;
    review.button.textContent = review.label;
    review.cancel.hidden = true;
    if (review.box) { review.box.textContent = ""; review.box.hidden = true; }   // LOAD FILE's preview (#7933 m4)
    review = null;
    receipt("");
  }
  function reloadOffer(show) {
    const button = document.getElementById("pm-restore-reload");
    if (show && button) button.hidden = false;
  }
  function receipt(message, persist = false) {
    const node = document.getElementById("pm-restore-result");
    if (node) { node.textContent = message; node.hidden = !message; }
    if (persist) try { sessionStorage.setItem(receiptKey, message); } catch (_) { /* private browsing */ }
  }

  // ONE hidden <input type="file">, retargeted per use: iOS re-uses the sheet
  // and a second input would open a second one. `value = ""` before every click so
  // choosing the SAME file twice still fires change.
  function pick(onJson, maxBytes) {
    const chooserVersion = ++pickVersion;   // a new chooser supersedes pending reads
    if (!picker) {
      picker = document.createElement("input");
      picker.type = "file";
      picker.accept = "application/json,.json";
      picker.hidden = true;
      document.body.appendChild(picker);
    }
    picker.onchange = () => {
      if (reloading || chooserVersion !== pickVersion) return;
      const version = ++pickVersion;
      const f = picker.files && picker.files[0];
      if (!f) return;
      const done = (text) => {
        if (version !== pickVersion) return;
        let obj = null;
        try { obj = JSON.parse(text); } catch (_) { obj = null; }
        const legacyLimit = obj && Object.hasOwn(SaveFile.FILE_CAP, obj.format) && SaveFile.FILE_CAP[obj.format];
        if (legacyLimit && f.size > legacyLimit) { onJson(null, "big"); return; }
        onJson(obj, undefined, f.name);
      };
      const fail = (why) => { if (version === pickVersion) onJson(null, why === "big" ? "big" : "read"); };
      if (maxBytes && f.size > maxBytes) { fail("big"); return; }   // refused before it is read, let alone parsed
      if (typeof f.text === "function") f.text().then(done, fail);
      else { const r = new FileReader(); r.onload = () => done(String(r.result || "")); r.onerror = fail; r.readAsText(f); }
    };
    picker.value = "";
    picker.click();
  }

  // One label timer per button: a FAILED / NOT A JSON FILE restore landing after
  // the button was armed wiped "OVERWRITE …?" while the next tap still loaded.
  const flashT = new Map();
  const unflash = (b) => { clearTimeout(flashT.get(b)); flashT.delete(b); };
  const flash = (b, label, msg, ms) => { unflash(b); b.textContent = `${label} — ${msg}`; flashT.set(b, setTimeout(() => { flashT.delete(b); b.textContent = label; }, ms || 1800)); };
  const disarm = () => { if (_slot) _slot.disarm(); };

  const saveFail = (e) => e instanceof RangeError && e.message === RESTORE_LIMIT_MSG ? "TOO LARGE TO RESTORE" : dep.NativeDownload && dep.NativeDownload.isCancelled(e) ? "CANCELLED" : "FAILED";
  const saveBtn = (id, label, title, make, name) => {
    const b = document.createElement("button");
    b.id = id; b.type = "button"; b.textContent = label; b.title = title;
    b.onclick = async () => {
      if (b.disabled || SaveFileUI.isBusy(b) || transfer.applying || reloading) return;
      disarm(); unflash(b);
      SaveFileUI.setBusy(b, true);
      b.textContent = `${label} — SAVING…`;
      try {
        tick();
        let file = make();
        if (file && typeof file.then === "function") file = await file;   // CAREER FILE waits for CareerBackup
        await download(file, name(file));
        const n = file.changed ? `${file.changed.length} changed` : `${file.count} keys`;
        flash(b, label, `SAVED (${n}${file.dropped ? `, ${file.dropped.length} DROPPED` : ""})`, file.dropped ? 3200 : undefined);
        Log.info("ui", "file saved", { id, n });
      } catch (e) {
        flash(b, label, saveFail(e));
        Log.warn("ui", "file save failed", e && e.message);
      } finally {
        SaveFileUI.setBusy(b, false);
      }
    };
    return b;
  };
  // #8218: both CAREER FILE buttons stay closed until the mirror snapshot is known.
  // collectCareer is synchronous, so the download still starts on the fresh tap.
  function careerSaveBtn(id, title) {
    const label = "SAVE CAREER FILE";
    const button = saveBtn(id, label, title, collectCareer, () => `apex26-career-${stamp()}.json`);
    let watched = false;
    const arm = () => {
      const st = careerMirror();
      const open = !!(st.known && !st.pending);
      button.disabled = !open;
      button.textContent = open ? label : label + " — " + (st.pending ? "PREPARING BACKUP…" : "NOT READY — A COMPLETE BACKUP CANNOT BE READ YET");
      const ls = liveStore(), ready = st.pending && ls && ls.mirror && ls.mirror.ready;
      if (ready && typeof ready.then === "function" && !watched) { watched = true; ready.then(arm, arm); }
    };
    arm();
    return button;
  }
  const loadBtn = (id, label, title, apply, what, snapshot) => {
    const b = document.createElement("button");
    b.id = id; b.type = "button"; b.textContent = label; b.title = title;
    let box = null;
    b.onclick = () => {
      if (reloading || transfer.applying) return;
      const settingsFile = id === "pm-settings-load";
      if (review && review.button === b) {
        const applyReviewed = review.apply;
        clearReview();
        applyReviewed();
        return;
      }
      clearReview();
      if (!settingsFile && !slot().is(b)) {
        ++pickVersion;
        disarm(); unflash(b);
        slot().arm(b, `${label} — OVERWRITE ${what}?`, { label, data: { snapshot: snapshot ? snapshot() : null } });
        tick();
        return;
      }
      const revisions = _slot && _slot.armed() && _slot.armed().snapshot;
      disarm(); unflash(b);
      const loaded = (r) => {
        if (!r || (!r.ok && !(settingsFile && r.failed))) { flash(b, label, r && r.reason === "newer-version" ? "UPDATE THE GAME FIRST" : String((r && r.reason) || "REFUSED").toUpperCase(), 2600); return; }
        Log.info("ui", "file loaded", { id, applied: r.applied, skipped: r.skipped, failed: r.failed });
        // Storage refused some writes: a reload would drop them, so say so and stay.
        // Prefs can land while ttlb/progress are refused (#7736 row 1): stay so a retry can save the rest, but say so.
        const prefsLanded = !!(r.sections && r.sections.preferences && r.sections.preferences.applied > 0);
        // Onboard caches progress after the first race. Reload before its old counters can overwrite a restore.
        const reloadNeeded = prefsLanded || r.sections?.progress?.applied > 0;
        if (settingsFile && r.failed) reloadOffer(reloadNeeded);
        if (settingsFile) receipt(restoreSummary(r) + (r.failed && prefsLanded
          ? " Preferences are saved and apply after a reload; retry to save the rest."
          : r.failed && reloadNeeded ? " Reload to use saved changes, or retry to save the rest." : ""), r.applied > 0 && (!r.failed || reloadNeeded));
        // A career stop on a changed slot is no storage fault (#11464 U2).
        if (r.failed) { flash(b, label, `${settingsFile ? "COULD NOT SAVE" : r.reason === "conflict" ? "DESTINATION CHANGED" : "STORAGE FULL"} — ${r.failed} NOT SAVED${prefsLanded ? "; PREFERENCES SAVED, RELOAD TO APPLY" : ""}${SaveFileUI.updateHint(r.rows)}`, prefsLanded ? 6000 : 3200); return; }
        const skips = r.skipped ? `${r.skipped} SKIPPED${SaveFileUI.updateHint(r.rows)}` : "";
        if (!r.applied) { flash(b, label, `NO CHANGES${skips && " — " + skips}`, SaveFileUI.updateHint(r.rows) ? 3200 : 2200); return; }
        if (settingsFile && !reloadNeeded) { flash(b, label, `${r.applied} APPLIED`, 3200); return; }
        // A reload is the honest way to apply this: half these values are read once at boot (the backend pick,
        // the grid, every tuner's first paint), so without one the page would show a mix of old and new.
        b.textContent = `${label} — ${r.applied} APPLIED${skips && ", " + skips}${r.droppedLiveries ? `, ${r.droppedLiveries} LIVERIES SKIPPED` : ""}, RELOADING…`;
        reloading = true; SaveFileUI.setBusy(b, true);
        setTimeout(() => { try { location.reload(); } catch (_) { /* file:// */ } }, SaveFileUI.updateHint(r.rows) ? 3200 : 600);   // time to read it
      };
      pick((obj, why) => {
        // Over the size cap is its own reason: "NOT A JSON FILE" for a 2 MB .json misled (#5743 S5).
        if (!obj) { flash(b, label, why === "big" ? "FILE TOO LARGE" : "NOT A JSON FILE", 2200); return; }
        const perform = () => transfer.run(b, () => apply(obj, revisions), loaded);
        const scope = settingsFile && SaveFile.settingsView(obj);   // a settings file or SAVE's own envelope (#7933 m6)
        if (scope) {
          const cancel = document.getElementById("pm-restore-cancel");
          receipt("Review this file: " + settingsScope(scope) + ".");
          b.textContent = "APPLY SETTINGS FILE";
          cancel.hidden = false;
          box?.remove(); box = SaveFileUI.reloadWarning();
          b.parentNode.insertBefore(box, b);   // beside APPLY: the pane's own warning can be scrolled off (#16041)
          review = { button: b, label, cancel, box, apply: perform };
          b.focus();
        } else perform();
      }, SaveFile.MAX_BYTES);
      tick();
    };
    return b;
  };

  function mount() {
    const host = document.getElementById("pm-panel-files");
    if (!host || document.getElementById("pm-files-nav")) return;
    careerReady();   // warm CareerBackup before the first CAREER FILE tap
    const settingsNav = dep.SettingsNav; if (!leaveSubscribed && settingsNav && settingsNav.onLeave) {
      settingsNav.onLeave((page) => { if (page === "files") { disarm(); clearReview(); ++pickVersion; } });
      leaveSubscribed = true;
    }
    const note = document.createElement("p");
    note.className = "adv-help";
    note.setAttribute("data-help", "keep");   // HELP TEXT: HIDE keeps it — it is the only word on what LOAD does
    note.id = "pm-settings-file-scope";
    note.textContent = "SAVE ALL SETTINGS includes preferences, appearance profiles, tuners and control bindings. SAVE CHANGED SETTINGS includes only preference differences from defaults. The performance overlay is recorded for reference and keeps its current setting on restore. Both files also include saved time-trial leaderboards, season setup, circuit mastery, ghosts, onboarding marks and your own circuits when present; loading merges them with yours and keeps the best laps. A season setup in the file replaces yours. SHARE CHANGED PREFERENCES excludes all progress. LOAD SETTINGS FILE previews the selected file before applying it, then reloads. Neither file is a complete game backup: garage builds, career and season saves, photos, personal background images, replays, accounts and network credentials are not included.";
    const otherFiles = document.createElement("p");
    otherFiles.id = "pm-other-save-files";
    otherFiles.className = "adv-help";
    otherFiles.setAttribute("data-help", "keep");
    otherFiles.textContent = "Individual backups: GARAGE → TEAM → SAVE GARAGE FILE saves parts, setups, liveries and your team. CAREER → CAREER MODES → SAVE CAREER FILE saves all six career slots, the season save, licence badges and daily history. The same separate file controls are on the Save and Restore pages here. Garage and career LOAD ask twice and replace their corresponding data, then reload. The combined backup can include settings, garage and career in one file. Photos, personal backgrounds, replays and accounts are excluded. Ghosts travel with progress. STORAGE HEALTH & RESTORE POINTS below reports browser storage and local career history; local history is not an exported backup.";

    const shareNote = document.createElement("p");
    shareNote.id = "pm-share-code-help";
    shareNote.className = "adv-help";
    shareNote.setAttribute("data-help", "keep");
    shareNote.textContent = "Paste a shared setup, livery, daily challenge or ghost code, link, or downloaded ghost file. Your previous setup or livery is kept after an import: paste UNDO here to restore it. Ghost codes stage a time trial from the title.";
    // textarea — not <input>: settings-export tests pick the LOAD file input via querySelector("input"), and a text field here would steal that match.
    const shareIn = document.createElement("textarea");
    shareIn.id = "pm-share-code-in";
    shareIn.className = "sel-chip";
    shareIn.rows = 2;
    shareIn.spellcheck = false;
    shareIn.autocomplete = "off";
    shareIn.placeholder = "Paste a shared setup, livery, challenge or ghost";
    shareIn.setAttribute("aria-label", "Share code");
    shareIn.setAttribute("aria-describedby", "pm-share-code-help pm-share-code-status");
    const shareStatus = document.createElement("p");
    shareStatus.id = "pm-share-code-status";
    shareStatus.className = "adv-help";
    shareStatus.setAttribute("data-help", "keep");
    shareStatus.setAttribute("role", "status");
    shareStatus.setAttribute("aria-live", "polite");
    shareStatus.setAttribute("aria-atomic", "true");
    const shareBtn = document.createElement("button");
    shareBtn.type = "button";
    shareBtn.id = "pm-share-code-import";
    shareBtn.className = "sel-chip";
    shareBtn.textContent = "IMPORT SHARE CODE";
    shareBtn.onclick = () => {
      const raw = String(shareIn.value || "").trim(); if (/^APXG1\./.test(raw.replace(/\s+/g, "")) || /(?:^|[#&])ghost=/.test(raw) || (raw[0] === "{" && /"kind"\s*:\s*"ghost"/.test(raw))) { if (G.paused || UiLayers.inRace()) { shareStatus.textContent = "Return to the title screen and paste the ghost code there."; return; } const hooks = TitleFlow.challengeHooks(); if (!hooks) { shareStatus.textContent = "Ghost codes are unavailable. Reload the page and try again."; return; } DeepLink.openChallenge(raw, G, hooks).then((r) => { shareStatus.textContent = r && r.ok ? "Rival ghost loaded — " + String(r.track).toUpperCase() + "." : r && r.reason === "unknown-track" ? "That ghost uses a circuit this version does not know." : "That ghost code is incomplete or corrupt."; if (r && r.ok && G.closeSettings) G.closeSettings(); }, () => { shareStatus.textContent = "That ghost code is incomplete or corrupt."; }); return; }
      const sc = dep.ShareCode; if (!sc) { shareStatus.textContent = "Share codes are unavailable. Reload the page and try again."; return; }
      const started = { n: 0 };
      const decoded = sc.decode(shareIn.value);
      if (!decoded.ok) {
        shareStatus.textContent = sc.messageFor(decoded);
        return;
      }
      const opensTrial = decoded.kind === "lap" || decoded.kind === "daily";
      if (opensTrial && G.paused) {
        shareStatus.textContent = "Return to the main menu before opening a shared time trial.";
        return;
      }
      const openPicker = request => {
        if (G.closeSettings) G.closeSettings();
        G.openTimeTrialPicker(request);
      };
      const applied = sc.apply(decoded, {
        store: G.store,
        startRace: () => { started.n++; },
        selectTeam: (teamId) => {
          const ti = Teams.LIST.findIndex((t) => t.id === teamId);
          if (ti >= 0) G.teamIdx = ti;
        },
        openGarage: (from) => { if (G.closeSettings) G.closeSettings(); if (G.state === "menu" && (G.flow === "season" || G.session === "tt")) GameModes.enter(G, "race"); G.openGarage(from || "share"); },   // from the title, as title-flow.js's share door (#14618); a paused race or its results keep their mode
        today: G.daily && G.daily.dayKey(),
        openDaily: (_decoded, staged) => openPicker(staged),
        openTrack: openPicker,
      });
      shareStatus.textContent = sc.messageFor(started.n ? { ok: false } : applied);
      if (opensTrial && applied.ok && G.announce) G.announce(shareStatus.textContent, 3, "info");
    };

    const nav = document.createElement("div");
    nav.id = "pm-files-nav";
    nav.setAttribute("role", "tablist");
    nav.setAttribute("aria-orientation", "horizontal");
    nav.setAttribute("aria-label", "Backup actions");
    const sections = [], choices = [];
    const selectSection = (index) => {
      if (choices[index].getAttribute("aria-selected") === "true") return;
      disarm(); resetPrompt?.(); clearReview();
      ++pickVersion; // A chooser or read from the previous pane may still complete.
      sections.forEach((section, i) => { section.hidden = i !== index; });
      choices.forEach((button, i) => {
        button.setAttribute("aria-selected", String(i === index));
        button.tabIndex = i === index ? 0 : -1;
      });
    };
    for (const [id, label] of [["save", "Save"], ["restore", "Restore"], ["share", "Import share code"]]) {
      const section = document.createElement("section");
      section.id = "pm-files-" + id;
      section.setAttribute("role", "tabpanel");
      const button = document.createElement("button");
      button.id = "pm-files-show-" + id;
      button.type = "button";
      button.textContent = label;
      button.setAttribute("role", "tab");
      button.setAttribute("aria-controls", section.id);
      section.setAttribute("aria-labelledby", button.id);
      const index = sections.length;
      button.onclick = () => selectSection(index);
      button.onkeydown = (event) => {
        let next;
        if (event.key === "ArrowRight") next = (index + 1) % choices.length;
        else if (event.key === "ArrowLeft") next = (index - 1 + choices.length) % choices.length;
        else if (event.key === "Home") next = 0;
        else if (event.key === "End") next = choices.length - 1;
        else return;
        event.preventDefault();
        selectSection(next);
        choices[next].focus();
      };
      sections.push(section); choices.push(button); nav.append(button);
    }
    // Settings, garage and career stay separate files: each action page keeps
    // the three in that order under their own sub-heading.
    const groupHead = (text) => {
      const head = document.createElement("h4");
      head.className = "pm-group-h"; head.textContent = text;
      return head;
    };

    const inventory = document.createElement("details");
    const inventoryTitle = document.createElement("summary");
    inventoryTitle.textContent = "Review backup contents";
    const inventoryText = document.createElement("p");
    inventory.append(inventoryTitle, inventoryText);
    inventory.addEventListener("toggle", () => {
      if (inventory.open) inventoryText.textContent = "Changed settings backup: " + settingsScope(collect("changes", G)) +
        ". All settings backup: " + settingsScope(collect("all", G)) + ".";
    });
    const fileUi = { G, pick, flash, unflash, receipt, clearReview, disarm, tick, runRestore: transfer.run,
      get applying() { return transfer.applying; }, reloadOffer, careerRevisions, careerMirror, saveFail, download, stamp, collect, garageExport, collectCareer,   // SaveFileUI (#7933 m4-m5)
      get review() { return review; }, set review(v) { review = v; }, get reloading() { return reloading; }, set reloading(v) { reloading = v; } };
    const individual = document.createElement("details");
    const individualTitle = document.createElement("summary");
    individualTitle.textContent = "Download individual backups";
    individual.append(individualTitle, inventory,
      saveBtn("pm-settings-share-preferences", "SHARE CHANGED PREFERENCES", "Changed preferences only, without progress or leaderboards.",
        () => collect("preferences", G), () => `apex26-preferences-${stamp()}.json`),
      saveBtn("pm-settings-changed", "SAVE CHANGED SETTINGS",
        "Changed preferences plus saved time-trial leaderboards, when present. This is not a full game backup.",
        () => collect("changes", G), () => `apex26-settings-changes-${stamp()}.json`),
      saveBtn("pm-settings-all", "SAVE ALL SETTINGS",
        "All exportable preferences plus saved time-trial leaderboards, when present. This is not a full game backup.",
        () => collect("all", G), () => `apex26-settings-all-${stamp()}.json`),
      groupHead("GARAGE FILE"),
      saveBtn("pm-garage-save", "SAVE GARAGE FILE", "Parts, setups, liveries and your team. Career progress and settings are excluded.",
        garageExport, () => `apex26-garage-${stamp()}.json`),
      groupHead("CAREER FILE"),
      careerSaveBtn("pm-career-save", "All six career slots, the active slot, the season save, licence badges and daily history. Settings and garage builds are excluded."));
    sections[0].append(...SaveFileUI.saveButton(fileUi), individual);
    const restoreHelp = document.createElement("p");
    restoreHelp.className = "adv-help";
    restoreHelp.setAttribute("data-help", "keep");
    restoreHelp.textContent = "Choose a backup to review its contents and select which sections to restore. Restoring preferences, progress, garage or career data reloads the game and ends any race in progress.";
    const result = document.createElement("p");
    result.id = "pm-restore-result";
    result.className = "adv-help";
    result.setAttribute("data-help", "keep");
    result.setAttribute("role", "status");
    try {
      result.textContent = sessionStorage.getItem(receiptKey) || "";
      sessionStorage.removeItem(receiptKey);
    } catch (_) { /* private browsing */ }
    const cancel = document.createElement("button");
    cancel.id = "pm-restore-cancel";
    cancel.type = "button"; cancel.hidden = true;
    cancel.textContent = "CANCEL RESTORE";
    const settingsLoad = loadBtn("pm-settings-load", "LOAD SETTINGS FILE",
      "Read an apex26-settings file back in. Only allowlisted keys are written; the garage, career and accounts are never touched.",
      (obj) => SaveFile.applyDoor("settings", obj, { G }), "SETTINGS");
    cancel.onclick = () => { const origin = review?.button; clearReview(); receipt("Restore cancelled."); origin?.focus(); };
    result.hidden = !result.textContent;
    const reloadSaved = document.createElement("button");
    reloadSaved.id = "pm-restore-reload";
    reloadSaved.type = "button"; reloadSaved.hidden = true;
    reloadSaved.textContent = "RELOAD TO USE SAVED CHANGES";
    reloadSaved.onclick = () => { if (!transfer.applying) location.reload(); };
    const restoreOptions = document.createElement("details");
    const restoreOptionsTitle = document.createElement("summary");
    restoreOptionsTitle.textContent = "Restore individual sections";
    restoreOptions.append(restoreOptionsTitle, settingsLoad,
      groupHead("GARAGE FILE"),
      loadBtn("pm-garage-load", "LOAD GARAGE FILE", "Read an apex26-garage file back in. Only keys in the file are written; other garage builds stay. Settings and career saves are kept.",
        (obj) => SaveFile.applyDoor("garage", obj), "THE GARAGE"),
      groupHead("CAREER FILE"),
      loadBtn("pm-career-load", "LOAD CAREER FILE", "Replace career slots only, with protection against changes made after confirmation.",
        loadCareer, "CAREER SAVES", careerRevisions));
    sections[1].append(restoreHelp, ...SaveFileUI.button(fileUi, cancel), cancel, reloadSaved, restoreOptions);
    sections[2].append(shareNote, shareIn, shareBtn, shareStatus);
    const scope = document.createElement("details");
    scope.id = "pm-files-included";
    const summary = document.createElement("summary");
    summary.textContent = "What is included in each backup?";
    scope.append(summary, note, otherFiles);
    // Exclusions remain visible on every action page, even with help hidden.
    const exclusions = document.createElement("p");
    exclusions.className = "adv-help";
    exclusions.setAttribute("data-help", "keep");
    exclusions.textContent = "A backup can include settings, progress, garage and career. Photos, background images, replays and accounts are excluded.";
    selectSection(0);
    // Above the static DAILY HISTORY fold (index.html), so the panel opens on its backup actions (#11118); null appends.
    const daily = host.querySelector(":scope > #daily-history");
    for (const n of [nav, result, ...sections, exclusions, scope]) host.insertBefore(n, daily);
    const sh = dep.SaveHealth; if (sh && sh.mount) sh.mount(host, {
      restore: (button, apply) => transfer.applying || reloading
        ? { ok: false, reason: "another restore is running" }
        : new Promise(resolve => transfer.run(button, apply, resolve)),
    });
  }

  // The contextual garage pair remains in the Garage: a player looking to back up
  // a livery looks where liveries are. js/garage/setup-sheet.js calls this at
  // the end of its TEAM tab and appends what comes back. It rebuilds that tab
  // on every change, so this returns FRESH nodes each call and holds no
  // singleton — the id-guard mount() uses would leave an empty section behind
  // the first time the tab was rebuilt.
  function garageRow() {
    if (typeof document === "undefined") return null;
    const wrap = document.createElement("div");
    wrap.id = "cs-garage-file";
    wrap.className = "sel-edit-row";
    // Same two-tap arm as LOAD, but no file picker — the second tap clears
    // garage-shaped keys and re-applies js/data/garage-defaults.js.
    const resetLabel = "RESET GARAGE TO DEFAULTS";
    const resetBtn = document.createElement("button");
    resetBtn.id = "cs-garage-reset";
    resetBtn.type = "button";
    resetBtn.textContent = resetLabel;
    resetBtn.title = "Clear parts, liveries, setups (career setup sheets included) and team/driver back to the shipped garage. Career saves and settings are never touched.";
    resetBtn.onclick = async () => {
      if (reloading || transfer.applying) return;
      if (!slot().is(resetBtn)) {
        disarm(); unflash(resetBtn);
        slot().arm(resetBtn, `${resetLabel} — OVERWRITE THE GARAGE WITH DEFAULTS?`, { label: resetLabel });
        tick();
        return;
      }
      disarm();
      reloading = true; SaveFileUI.setBusy(resetBtn, true);
      let r;
      try { r = await resetGarage(); }
      catch (_) { r = { ok: false, reason: "garage storage is unavailable" }; }
      reloading = false; SaveFileUI.setBusy(resetBtn, false);
      if (!r.ok) { flash(resetBtn, resetLabel, String((r && r.reason) || "REFUSED").toUpperCase(), 2600); return; }
      Log.info("ui", "garage reset to shipped defaults", { applied: r.applied, skipped: r.skipped, failed: r.failed });
      if (r.failed) { flash(resetBtn, resetLabel, `STORAGE FULL — ${r.failed} NOT SAVED`, 3200); return; }
      if (!r.applied) { flash(resetBtn, resetLabel, "NOTHING TO RESET", 2200); return; }
      resetBtn.textContent = `${resetLabel} — ${r.applied} APPLIED, RELOADING…`;
      reloading = true; SaveFileUI.setBusy(resetBtn, true);
      setTimeout(() => { try { location.reload(); } catch (_) { /* file:// */ } }, 600);
      tick();
    };
    wrap.append(
      saveBtn("cs-garage-save", "SAVE GARAGE FILE",
        "Parts, liveries, setup sheets and your own team, for every team. Career money, results and lap records are never in it.",
        garageExport, () => `apex26-garage-${stamp()}.json`),
      loadBtn("cs-garage-load", "LOAD GARAGE FILE",
        "Read an apex26-garage file back in. Career money, results and lap records are never touched.",
        (obj) => SaveFile.applyDoor("garage", obj), "THE GARAGE"),
      resetBtn);
    return wrap;
  }
  // CAREER MODES mounts this the same way GARAGE mounts garageRow: fresh
  // nodes each call, no static shell tags, id-guard against a double append.
  function careerRow() {
    if (typeof document === "undefined") return null;
    const wrap = document.createElement("div");
    wrap.id = "cr-career-file";
    wrap.className = "sel-edit-row";
    wrap.append(
      careerSaveBtn("cr-career-save", "All six career slots and which one is live. Settings, garage builds and accounts stay out."),
      loadBtn("cr-career-load", "LOAD CAREER FILE",
        "Read an apex26-career file back in. Only career slots are written; settings and the garage are never touched.",
        (obj, revisions) => SaveFile.applyDoor("career", obj, { revisions }), "CAREER SAVES", careerRevisions));
    const protection = document.createElement("button");
    protection.type = "button";
    protection.textContent = "PROTECT LOCAL SAVES";
    const status = document.createElement("p");
    status.className = "adv-help";
    status.style.flexBasis = "100%";
    status.setAttribute("role", "status");
    status.setAttribute("data-help", "keep");
    const storage = typeof navigator !== "undefined" && navigator.storage;
    let revision = 0;
    async function checkProtection(request) {
      const current = ++revision;
      SaveFileUI.setBusy(protection, true);
      try {
        const protectedSaves = await (request ? storage.persist() : storage.persisted());
        if (current !== revision) return;
        SaveFileUI.setBusy(protection, protectedSaves);   // a grant leaves nothing to press, but native disabled drops focus (#14856)
        protection.style.cursor = protectedSaves ? "default" : "";   // granted is final, not in progress
        protection.textContent = protectedSaves ? "LOCAL SAVES PROTECTED" : "PROTECT LOCAL SAVES";
        status.textContent = protectedSaves
          ? "Browser storage protection is enabled. Clearing site data still removes saves. Save a career file for a separate backup."
          : "Browser storage protection is not enabled. Save a career file regularly to keep a separate backup.";
      } catch (_) {
        if (current !== revision) return;
        SaveFileUI.setBusy(protection, false);
        status.textContent = "Storage protection could not be confirmed. Save a career file to keep a separate backup.";
      }
    }
    protection.onclick = () => { if (!protection.disabled && !SaveFileUI.isBusy(protection)) { tick(); checkProtection(true); } };
    status.textContent = "Storage protection is unavailable in this browser. Save a career file to keep a separate backup.";
    protection.disabled = !storage || typeof storage.persist !== "function";
    if (storage && typeof storage.persisted === "function") {
      status.textContent = "Checking browser storage protection…";
      checkProtection(false);
    }
    wrap.append(protection, status);
    return wrap;
  }
  if (typeof document === "undefined") return { collect: (mode) => collect(mode, G) };
  // #4798 Settings gate. The body mounts the health disclosure inside the Files page.
  if (document.readyState !== "complete") document.addEventListener("DOMContentLoaded", () => { const nav = dep.SettingsNav; return nav && nav.lazy ? nav.lazy(mount) : mount(); }, { once: true });
  else mount();
  Log.info("ui", "SettingsExport.create");
  _ui = { collect: (mode) => collect(mode, G), collectGarage, collectCareer,
          applySettings: (o) => applySettings(o, G), applyGarage, applyCareer, resetGarage,
          garageRow, careerRow, mount };
  return _ui;
}

/** Remount the SAVES & DATA controls if create already ran (idempotent).
 *  SettingsNav calls this when the files page opens so a missed boot mount
 *  cannot leave an empty panel (title + Back only). */
function ensureMounted() { if (_ui && typeof _ui.mount === "function") _ui.mount(); }

return { collect, collectGarage, collectCareer, collectTtlb, ttlbParseBoard, applySettings, applyGarage, applyCareer,
         applyTtlb, resetGarage, resetSettings, resetInfo, resetRow, create, ensureMounted,
         // Test-visible internals of the DATA and FILE I/O sections (#7053); not a caller API.
         _data: Object.freeze({ same, objDiff, mergeChangedFields, typeOk, thisDesktop, resetOwns, migrateSlot,
                                careerRowReason, futureCareerSlot, poisonedCareerMoney, saveCap, settingsScope,
                                restoreSummary, RESET_INFO, garageExport }),
         garageRow: () => (_ui && _ui.garageRow ? _ui.garageRow() : null),
         careerRow: () => (_ui && _ui.careerRow ? _ui.careerRow() : null) };
})();
Object.freeze(SettingsExportBody);
SettingsExport._bind(SettingsExportBody);
