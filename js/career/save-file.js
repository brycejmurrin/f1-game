/* Apex 26 — SAVE FILE (#6602 P2/P3, phases 4-5; #7933 m1-m2). Lazy: it rides LAZY_SAVES_DATA beside the
   SAVES & DATA body, so it costs no eager bytes (the eager shell is at its budget, boot-load-budget.test.mjs).

   SaveFile.migrate(section, fromV, data) — THE ONE LADDER (#6602's `SaveMigrate.run`, kept out of the eager
     SaveMigrate for the budget). → { data, v } | { newer: true } | { invalid: true }. One version rule for every
     marker (SaveMigrate.careerVersion: absent = v0). PURE: `data` is never mutated; a newer record is reported,
     never migrated down or filtered (D2). Rungs: career v0→v2 (SaveMigrate.migrateCareer, unchanged); settings
     (the legacy shapes once inline in applySettings, plus steerSchema); ttlb v1→v2 (GameStore's board packer).

   SaveFile.read(textOrObject) turns any save file the game has ever written into ONE shape: the new
     `apex26-save` v1 envelope, and the five legacy formats (settings-v1, garage-v1, career-v1, career-backup-v1,
     recovery-v1) adapted into the same `sections`. PURE: no storage and no DOM. The save-file UI and
     phone-seeding tools use it. D-051 D1 keeps all five legacy readers so previously saved files stay loadable.
   → { ok: false, reason }                         a FILE-level refusal (not JSON, unknown format, too big)
   → { ok: true, format, legacy, kind, exportedAt, build, device, sections, skipped }
     sections: { settings?: {v, mode, data, markers}, garage?: {v, data}, career?: {v, data, recovery?},
                 progress?: {v, data: {ttlb?, progress?}} }
     skipped:  [{ section, key, reason }]   a row or section the file carries but cannot be read (P4)

   SaveFile.write is the ONE builder of a save file and SaveFile.download its ONE sink (#7933 m6, #8404: the SAVES &
     DATA buttons, CAREER MODES' EXPORT and the broken-storage recovery export hand their collectors' files to it); SaveFile.toStorage is the seed emulation the phone tools use. */
"use strict";

const SaveFile = (function () {

  const FORMAT = "apex26-save";
  const V = 1;
  const MAX_BYTES = 8 * 1024 * 1024;   // the biggest legacy cap (settings); a section's own cap is apply's
  const SECTIONS = Object.freeze(["settings", "garage", "career", "progress"]);
  const CAREER_ROW_RE = /^career\.(driver|myteam)\.([0-2])$/;
  const isObj = M4.isObj;
  const has = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
  const str = (v) => (typeof v === "string" ? v : null);
  const steer = () => (typeof SteerTuning !== "undefined" ? SteerTuning : null);   // read at call time: lazy siblings


  // ── THE LADDER ─────────────────────────────────────────────────────────
  // SETTINGS FILE legacy shapes (moved from applySettings). The file is `v:1` forever, so these rungs sniff
  // the shape; each one is idempotent and leaves a current file unchanged.
  // `file` is the envelope the groups came from; only its `mode` and `build` are read.
  function settingsGroups(settings, file) {
    const groups = isObj(settings) ? Object.assign({}, settings) : {};
    // REDUCE MOTION lived under appearance before ACCESSIBILITY.
    if (isObj(groups.appearance) && has(groups.appearance, "motion")
        && (groups.a11y == null || isObj(groups.a11y)) && !(groups.a11y && has(groups.a11y, "motion"))) {
      groups.a11y = Object.assign({}, groups.a11y, { motion: groups.appearance.motion });
    }
    // Old changes-only files can carry the line-speed flag in the predictive slider row.
    const oldCue = groups.steering?.brakeCue;
    if (oldCue === "on" || oldCue === "off") {
      if ((groups.driving == null || isObj(groups.driving)) && !has(groups.driving || {}, "lineBrakeCue")) {
        groups.driving = { ...groups.driving, lineBrakeCue: oldCue };
      }
      groups.steering = { ...groups.steering };
      delete groups.steering.brakeCue;
    }
    // A STEERING SHEET FROM AN OLDER SCHEMA (#5004): the boot migration never runs over imported values (this
    // device is already at STEER_SCHEMA), so the file's own steerSchema runs the same ladder: a v2 PACE 3
    // is 0.750 of ground speed there and would read as 0.527 on today's grid.
    const ST = steer();
    if (isObj(groups.steering) && ST && ST.migrateValues) {
      // A CHANGES export left the stamp out until #14139, though its `build` says the game wrote it from migrated
      // values: read it as current, or the ladder rewrites PACE, DRIVING HELP and RACE LINE (#16041).
      if (groups.steering.steerSchema === undefined && file?.mode === "changes" && str(file.build)) {
        groups.steering = Object.assign({}, groups.steering, { steerSchema: ST.STEER_SCHEMA });
      }
      groups.steering = ST.migrateValues(groups.steering.steerSchema, groups.steering);
    }
    return groups;
  }
  const clone = (d) => SaveMigrate.cloneJson(d);
  const LADDER = Object.freeze({
    career: { v: () => SaveMigrate.CAREER_V, up: (d, v) => (isObj(d) ? SaveMigrate.migrateCareer(Object.assign(clone(d), { v })) : null) },
    settings: { v: () => 1, up: (d, _v, file) => settingsGroups(d, file) },
    // v1 = the bare lap array (store.js reads both; its next write stores v2); a v2 board comes back as it was.
    ttlb: { v: () => 2, up: (d, v) => (v === 2 ? d : Array.isArray(d) ? GameStore.ttPackBoard(GameStore.ttParseBoard(d)) : null) },
  });
  function migrate(section, fromV, data, file) {
    const rung = has(LADDER, section) ? LADDER[section] : null;
    const v = SaveMigrate.careerVersion(fromV);
    if (!rung || v === null) return { invalid: true };
    const top = rung.v();
    if (v > top || (section === "career" && isObj(data) && SaveMigrate.newerBuild(Object.assign({}, data, { v })))) return { newer: true };
    const out = rung.up(data, v, file);
    return out == null ? { invalid: true } : { data: out, v: top };
  }
  // The marker a ttlb record carries: a bare array is v1, else its own `v`.
  const ttlbVersion = (b) => (Array.isArray(b) ? 1 : isObj(b) ? b.v : null);

  // ── THE READER ─────────────────────────────────────────────────────────
  function careerV() { return SaveMigrate.CAREER_V; }
  // A career row's marker, by the one version rule; D2: a newer build's slot is skipped and reported.
  function careerRowIssue(data) {
    if (data == null) return null;
    if (!isObj(data)) return "not-object";
    const v = SaveMigrate.careerVersion(data.v);
    if (v === null) return "invalid-version";
    return SaveMigrate.newerBuild(data) ? "newer-version" : null;
  }
  // Copies the career bag's slot rows; a bad one goes to skipped and stays out of `data`.
  // An own "__proto__" from JSON.parse would re-prototype the copy under [[Set]] (#11604 H7).
  function ownCopy(o) {
    const out = {};
    for (const k of Object.keys(o)) if (k !== "__proto__") out[k] = o[k];
    return out;
  }
  function careerRows(bag, skipped) {
    const data = {};
    for (const k of Object.keys(bag)) {
      if (k === "__proto__") continue;
      if (CAREER_ROW_RE.test(k)) {
        if (bag[k] == null) continue;
        const issue = careerRowIssue(bag[k]);
        if (issue) { skipped.push({ section: "career", key: k, reason: issue }); continue; }
      }
      data[k] = bag[k];
    }
    return data;
  }

  // ── the five legacy adapters ────────────────────────────────────────────
  const LEGACY = {
    "apex26-settings-v1"(f, skipped) {
      const sections = {};
      // The legacy shapes and the steerSchema rung run here (the ladder above): data is current-shape.
      sections.settings = { v: 1, mode: f.mode === "changes" ? "changes" : "all",
        data: settingsGroups(f.settings, f),
        markers: { buttonResponseSchema: f.buttonResponseSchema } };
      const progress = {};
      if (f.ttlb !== undefined) progress.ttlb = f.ttlb;
      if (f.progress !== undefined) progress.progress = f.progress;
      if (Object.keys(progress).length) sections.progress = { v: 1, data: progress };
      if (f.settings !== undefined && !isObj(f.settings)) skipped.push({ section: "settings", key: null, reason: "not-object" });
      return { kind: "backup", sections };
    },
    "apex26-garage-v1"(f, skipped) {
      if (!isObj(f.garage)) {
        skipped.push({ section: "garage", key: null, reason: "not-object" });
        return { kind: "share", sections: {} };
      }
      return { kind: "share", sections: { garage: { v: 1, data: Object.assign({}, f.garage) } } };
    },
    "apex26-career-v1"(f, skipped) {
      if (!isObj(f.careers)) {
        skipped.push({ section: "career", key: null, reason: "not-object" });
        return { kind: "backup", sections: {} };
      }
      const data = careerRows(f.careers, skipped);
      for (const k of ["season", "badges", "daily", "records"]) if (f[k] !== undefined) data[k === "daily" ? "daily.v1" : k] = f[k];
      return { kind: "backup", sections: { career: { v: careerV(), data } } };
    },
    "apex26-career-backup-v1"(f, skipped) {
      if (!Array.isArray(f.slots)) {
        skipped.push({ section: "career", key: null, reason: "slots-not-array" });
        return { kind: "backup", sections: {} };
      }
      const bag = {};
      for (const row of f.slots) {
        const ok = isObj(row) && (row.flavour === "driver" || row.flavour === "myteam") && Number.isInteger(row.i) && row.i >= 0 && row.i <= 2;
        const key = ok ? "career." + row.flavour + "." + row.i : null;
        if (!ok) { skipped.push({ section: "career", key, reason: "bad-slot" }); continue; }
        if (has(bag, key)) { skipped.push({ section: "career", key, reason: "duplicate-slot" }); continue; }
        bag[key] = row.data;
        // A slot's setup sheets (#7937 m1) read as the career file's careerSetup.<f>.<i>.<team> rows.
        if (isObj(row.setups) && !careerRowIssue(row.data)) {
          for (const team of Object.keys(row.setups)) bag["careerSetup." + row.flavour + "." + row.i + "." + team] = row.setups[team];
        }
      }
      const data = careerRows(bag, skipped);
      for (const k of ["season", "badges", "daily", "records"]) if (f[k] !== undefined) data[k === "daily" ? "daily.v1" : k] = f[k];
      // An older backup's MY TEAM identity rode the envelope (`myTeam`), not the slot: CareerBackup's door keeps it.
      return { kind: "backup", teamIdentity: f.myTeam != null, sections: { career: { v: careerV(), data } } };
    },
    // One live career with no slot of its own: the RECOVER SLOT door picks the target at apply.
    "apex26-recovery-v1"(f, skipped) {
      const recovery = {};
      const issue = f.career == null ? null : isObj(f.career) ? careerRowIssue(f.career) : "not-object";
      if (issue) skipped.push({ section: "career", key: "career", reason: issue });
      else if (f.career != null) recovery.career = f.career;
      if (f.season !== undefined && (f.season !== null || recovery.career) && !SaveMigrate.recoverySeasonAlias(f.career, f.season)) recovery.season = f.season;
      if (!Object.keys(recovery).length) return { kind: "recovery", sections: {} };
      return { kind: "recovery", sections: { career: { v: careerV(), data: {}, recovery } } };
    },
  };

  // ── the new envelope ───────────────────────────────────────────────────
  function envelope(f, skipped) {
    const sections = {};
    const src = isObj(f.sections) ? f.sections : {};
    if (!isObj(f.sections)) skipped.push({ section: null, key: "sections", reason: "not-object" });
    for (const name of Object.keys(src)) {
      const s = src[name];
      if (!SECTIONS.includes(name)) { skipped.push({ section: name, key: null, reason: "unknown-section" }); continue; }
      if (!isObj(s) || !isObj(s.data)) { skipped.push({ section: name, key: null, reason: "not-object" }); continue; }
      const v = SaveMigrate.careerVersion(s.v);
      const top = name === "career" ? careerV() : 1;
      if (v === null) { skipped.push({ section: name, key: null, reason: "invalid-version" }); continue; }
      if (v > top) { skipped.push({ section: name, key: null, reason: "newer-version" }); continue; }
      if (jsonBytes(s.data) > SECTION_CAP[name]) { skipped.push({ section: name, key: null, reason: "too-large" }); continue; }
      // A settings section climbs the same ladder as the legacy file (its own steerSchema drives the rung):
      // settingsFile then stamps it current, so nothing else rescales it (#12404 S1).
      const data = name === "career" ? careerRows(s.data, skipped) : name === "settings" ? settingsGroups(ownCopy(s.data)) : ownCopy(s.data);
      const out = Object.assign(ownCopy(s), { data });
      sections[name] = out;
    }
    // Rows the writer could not export travel in the file; they stay reported.
    if (Array.isArray(f.skipped)) for (const r of f.skipped) if (isObj(r)) skipped.push({ section: str(r.section), key: str(r.key), reason: str(r.reason) || "skipped-at-save" });
    const kind = ["backup", "recovery", "share"].includes(f.kind) ? f.kind : "backup";
    return { kind, sections };
  }

  function byteSize(text) {
    return typeof Blob === "function" ? new Blob([text]).size : text.length * 3;
  }
  // Each legacy format's LOAD cap (the numbers its own picker and writer use, #6478-8). The reader owns them
  // now (#7933 m3), so a door that hands over a parsed object is held to its cap too.
  const CAREER_CAP = 5 * 1024 * 1024;
  const FILE_CAP = Object.freeze({ "apex26-settings-v1": 8 * 1024 * 1024, "apex26-garage-v1": 1024 * 1024,
    "apex26-career-v1": CAREER_CAP, "apex26-career-backup-v1": CAREER_CAP, "apex26-recovery-v1": CAREER_CAP });
  // The career door re-wraps the section into CareerBackup's envelope (slot wrappers, migrated rows: ~0.6 KB
  // a slot today) and validate() holds that to the same 5 MiB, so read() keeps this headroom below it: a section
  // read() accepts is never refused too-large on apply (#12466 B5).
  const CAREER_HEADROOM = 64 * 1024;
  const SECTION_CAP = Object.freeze({ settings: 8 * 1024 * 1024, garage: 1024 * 1024, career: CAREER_CAP - CAREER_HEADROOM, progress: 8 * 1024 * 1024 });
  const ENVELOPE_CAP = MAX_BYTES;   // one file, the settings file's cap; each section also meets its own
  const jsonBytes = (v) => { try { return byteSize(JSON.stringify(v)); } catch (_) { return Infinity; } };
  // Migrating a minimal v0 row and re-wrapping it grows it by ~0.6 KB (measured, #14126 R5); 1 KiB a row keeps margin.
  const CAREER_ROW_GROWTH = 1024;
  function careerFits(data) {
    const rows = {};
    let n = 0;
    for (const k of Object.keys(data || {})) {
      if (/^career(Setup)?\./.test(k)) rows[k] = data[k];
      if (CAREER_ROW_RE.test(k)) n++;
    }
    return jsonBytes(rows) <= SECTION_CAP.career && jsonBytes(data) <= CAREER_CAP - n * CAREER_ROW_GROWTH;
  }

  const settingsEntryCount = groups => Object.values(isObj(groups) ? groups : {}).reduce(
    (total, group) => total + (isObj(group) ? Object.keys(group).length : 0), 0);
  function read(input) {
    let f = input, bytes = null;
    if (typeof input === "string") {
      bytes = byteSize(input);
      if (bytes > ENVELOPE_CAP) return { ok: false, reason: "too-large" };
      try { f = JSON.parse(input); } catch (_) { return { ok: false, reason: "bad-json" }; }
    }
    if (!isObj(f)) return { ok: false, reason: "not-object" };
    const cap = f.format === FORMAT ? ENVELOPE_CAP : typeof f.format === "string" && has(FILE_CAP, f.format) ? FILE_CAP[f.format] : MAX_BYTES;
    if ((bytes == null ? jsonBytes(f) : bytes) > cap) return { ok: false, reason: "too-large" };
    const skipped = [];
    let out;
    if (f.format === FORMAT) {
      const v = SaveMigrate.careerVersion(f.v);
      if (v === null) return { ok: false, reason: "invalid-version" };
      if (v > V) return { ok: false, reason: "newer-version" };
      out = envelope(f, skipped);
    } else if (typeof f.format === "string" && has(LEGACY, f.format)) {
      out = LEGACY[f.format](f, skipped);
      // A legacy career file meets the section cap too (its file cap is the whole 5 MiB; #12466 B5). The slot rows
      // alone meet SECTION_CAP; the whole section, extras included, keeps only each row's re-wrap growth below
      // validate()'s 5 MiB, so a near-cap file with a big daily history still loads (#14126 R5).
      const c = out.sections.career;
      if (c && !c.recovery && !careerFits(c.data)) {
        delete out.sections.career; skipped.push({ section: "career", key: null, reason: "too-large" });
      }
    } else return { ok: false, reason: "wrong-format" };
    return { ok: true, format: f.format, legacy: f.format !== FORMAT, kind: out.kind, teamIdentity: !!out.teamIdentity,
      exportedAt: str(f.exportedAt), build: str(f.build), device: isObj(f.device) ? f.device : null,
      settingsEntryCount: f.format === "apex26-settings-v1" ? settingsEntryCount(f.settings) : undefined,
      sections: out.sections, skipped };
  }

  // ── THE APPLIER (#6602 P4, phase 6; #7933 m3) ─────────────────────────
  // ONE corruption policy over read()'s sections: a file-level fault is refused (read), a bad section or row
  // is skipped and named, the rest applies. Each section applies ATOMICALLY through the writer that already
  // owns it: settings + progress (applySettings: writePreferences' snapshot/rollback), garage (applyGarage's
  // one-unit write) and career (applyCareer → CareerBackup.applyWithUndo: every replaced slot gets a restore
  // point first, all destination revisions are preflighted). This module adds the policy, not a new writer.
  // apply(readResult, { G, only, revisions, target, rawText }) →
  //   { ok, reason, applied, skipped, failed, rows: [{section, key, reason}], sections: {settings?, garage?, career?} }
  //   SYNCHRONOUS for settings/progress/garage (the receipt and the reload follow in the same tick, as before);
  //   a Promise of it only when a career section applies (CareerBackup.applyWithUndo is async).
  // applied/skipped/failed are totals (the receipt counts); `rows` names every skip read() and the recovery
  // policy found. `only` limits it to the sections one door owns; `target` {flavour, i} is RECOVER SLOT's.
  const CAREER_EXTRAS = Object.freeze({ season: "season", badges: "badges", "daily.v1": "daily", records: "records" });
  const body = () => (typeof SettingsExportBody !== "undefined" ? SettingsExportBody : null);
  // The read already ran the settings ladder; stamp the steering sheet current so applySettings's own rung
  // (SaveFile.migrate) does not scale an imported PACE a second time (SteerTuning.migrateValues keys off it).
  function settingsFile(sec, progress, rd) {
    const settings = Object.assign({}, sec ? sec.data : {});
    const ST = steer();
    if (isObj(settings.steering) && ST && Number.isInteger(ST.STEER_SCHEMA)) {
      settings.steering = Object.assign({}, settings.steering, { steerSchema: ST.STEER_SCHEMA });
    }
    const file = { format: "apex26-settings-v1", mode: sec ? sec.mode : "all", settings };
    if (rd.device) file.device = rd.device;
    if (sec && sec.markers && sec.markers.buttonResponseSchema !== undefined) file.buttonResponseSchema = sec.markers.buttonResponseSchema;
    if (progress && progress.data.ttlb !== undefined) file.ttlb = progress.data.ttlb;
    if (progress && progress.data.progress !== undefined) file.progress = progress.data.progress;
    return file;
  }
  function careerFile(sec) {
    const careers = {}, file = { format: "apex26-career-v1", careers };
    for (const k of Object.keys(sec.data)) {
      if (has(CAREER_EXTRAS, k)) file[CAREER_EXTRAS[k]] = sec.data[k];
      else careers[k] = sec.data[k];
    }
    return file;
  }
  // RECOVER SLOT (P4): the file restores ONE slot, so its career row is the row a bad part costs. A refused
  // row is skipped and named and the rest of the file (its standalone season) still restores; before #7933
  // m3 one bad row refused the whole file. → { ok, reason?, envelope (null: nothing left), skipped: rows }
  const RECOVERY_FILE_FAULT = new Set(["bad-slot", "too-large", "bad-json", "wrong-format", "empty-recovery"]);
  function recovery(input, target, rawText) {
    const rd = isObj(input) && input.ok === true && isObj(input.sections) ? input : read(input);
    if (!rd.ok) return { ok: false, reason: rd.reason, envelope: null, skipped: [] };
    if (rd.kind !== "recovery") return { ok: false, reason: "wrong-format", envelope: null, skipped: [] };
    const rows = rd.skipped.slice();
    const rec = rd.sections.career && rd.sections.career.recovery;
    const file = { format: "apex26-recovery-v1" };
    if (rec && rec.career !== undefined) file.career = rec.career;
    if (rec && rec.season !== undefined && !SaveMigrate.recoverySeasonAlias(rec.career, rec.season)) file.season = rec.season;
    if (file.career == null && file.season == null) return { ok: true, envelope: null, skipped: rows };
    let r = CareerBackup.recoveryEnvelope(file, target, rawText);
    if (!r.ok && file.career != null && !RECOVERY_FILE_FAULT.has(r.reason)) {
      rows.push({ section: "career", key: "career", reason: r.reason });
      delete file.career;
      if (file.season == null) return { ok: true, envelope: null, skipped: rows };
      r = CareerBackup.recoveryEnvelope(file, target, rawText);
    }
    return r.ok ? { ok: true, envelope: r.envelope, skipped: rows } : { ok: false, reason: r.reason, envelope: null, skipped: rows };
  }
  function apply(rd, opts) {
    const o = opts || {};
    if (!rd || !rd.ok) return { ok: false, reason: (rd && rd.reason) || "not-read", applied: 0, skipped: 0, failed: 0, rows: [], sections: {} };
    const want = (name) => !o.only || o.only.includes(name);
    const rows = rd.skipped.filter((r) => r.section == null || want(r.section));
    const out = { ok: true, reason: null, applied: 0, skipped: rows.length, failed: 0, rows, sections: {} };
    const add = (name, r) => {
      out.sections[name] = r;
      if (r?.rows) out.rows.push(...r.rows);
      out.applied += r?.applied || 0;
      out.skipped += r?.skipped || 0;
      out.failed += r?.failed || (r?.ok ? 0 : 1);
      if (!out.reason && (!r?.ok || r.failed)) out.reason = r?.reason || "refused";
    };
    const S = rd.sections, B = body();
    if (!B) return Object.assign(out, { ok: false, reason: "saves body unavailable" });
    if ((S.settings && want("settings")) || (S.progress && want("progress"))) {
      add("settings", B.applySettings(settingsFile(want("settings") ? S.settings : null, want("progress") ? S.progress : null, rd), o.G));
    }
    if (S.garage && want("garage")) add("garage", B.applyGarage({ format: "apex26-garage-v1", garage: S.garage.data }));
    // A door's refusal stays a refusal only when nothing of its own applied.
    // `finish` (a door's mapping) runs in the same tick: the career doors' callers count microtasks.
    const done = () => { if (out.reason && !out.applied) out.ok = false; return o.finish ? o.finish(out) : out; };
    if (!S.career || !want("career")) return done();
    if (!S.career.recovery) return B.applyCareer(careerFile(S.career), o.revisions).then((r) => { add("career", r); return done(); });
    const plan = o.target ? recovery(rd, o.target, o.rawText) : { ok: false, reason: "bad-slot", skipped: [] };
    const recoverySkips = plan.skipped.filter((r) => !out.rows.includes(r));
    out.rows.push(...recoverySkips);
    out.skipped += recoverySkips.length;
    if (!plan.ok) { add("career", plan); return Promise.resolve(done()); }
    if (!plan.envelope) return Promise.resolve(done());
    return CareerBackup.applyWithUndo(plan.envelope, Object.assign({ flavours: [o.target.flavour],
      otherFlavourConfirmed: true, rawText: o.rawText, recovery: true }, o.recoveryOptions)).then((r) => {
      add("career", r && r.ok ? Object.assign({}, r, { applied: Array.isArray(r.applied) ? r.applied.length
        : (r.written || []).length + (r.selectionWritten ? 1 : 0), skipped: (r.rejected || []).length }) : r);
      return done();
    });
  }
  // ONE DOOR, one section family: what the SAVES & DATA load buttons call. The door's receipt keeps that
  // section's own result shape (counts, preferences/leaderboards/progress); a file carrying none of the
  // door's sections is refused as before ("not an apex26-…-v1 file"). → the door result (career: a Promise).
  const DOOR = Object.freeze({ settings: ["settings", "progress"], garage: ["garage"], career: ["career"] });
  const DOOR_FORMAT = Object.freeze({ settings: "apex26-settings-v1", garage: "apex26-garage-v1", career: "apex26-career-v1" });
  function applyDoor(door, input, opts) {
    const only = DOOR[door];
    const refused = (reason) => ({ ok: false, reason, applied: 0, skipped: 0, failed: 0 });
    if (!only) return refused("unknown door");
    const rd = read(input);
    if (!rd.ok) return refused(rd.reason === "too-large" ? "too-large" : `not an ${DOOR_FORMAT[door]} file`);
    // Each door still takes its own legacy format (and the new envelope); one LOAD FILE for all is #7933 m4.
    if (rd.format !== FORMAT && rd.format !== DOOR_FORMAT[door]) return refused(`not an ${DOOR_FORMAT[door]} file`);
    const mine = only.filter((n) => rd.sections[n]);
    const mineSkipped = rd.skipped.filter((r) => only.includes(r.section));
    if (!mine.length && !mineSkipped.length) return refused(`not an ${DOOR_FORMAT[door]} file`);
    return apply(rd, Object.assign({}, opts, { only, finish: (x) => doorResult(x, door, mineSkipped) }));
  }
  function doorResult(r, door, mineSkipped) {
    const refused = (reason) => ({ ok: false, reason, applied: 0, skipped: 0, failed: 0 });
    const own = r.sections[door];
    if (!own) return Object.assign(refused(r.reason), { ok: r.ok, skipped: r.skipped, rows: r.rows });
    return Object.assign({}, own, { ok: r.ok, reason: r.reason || own.reason,
      skipped: (own.skipped || 0) + mineSkipped.length, rows: r.rows });
  }

  // ── LOAD FILE's review (#6602 P5, phase 7; #7933 m4) ────────────────────
  // preview(readResult) → { sections: [{ name, label, count, text }], skipped: rows, door: null | reason }
  // PURE: what each section of the file holds, before anything is written. `door` names the CAREER MODES
  // door a file must use instead (a recovery file targets one slot; an old backup's team identity rides
  // CareerBackup's own envelope), else null.
  const LABEL = Object.freeze({ settings: "Settings", progress: "Progress", garage: "Garage", career: "Career" });
  const plural = (n, one) => n + " " + one + (n === 1 ? "" : "s");
  function preview(rd) {
    if (!rd || !rd.ok) return { sections: [], skipped: [], door: null };
    const out = [];
    const S = rd.sections;
    if (S.settings) {
      const n = rd.settingsEntryCount ?? settingsEntryCount(S.settings.data);
      out.push({ name: "settings", label: LABEL.settings, count: n,
        text: n + (n === 1 ? " settings entry in file" : " settings entries in file") + (S.settings.mode === "changes" ? " (changed only)" : "") });
    }
    if (S.progress) {
      const d = S.progress.data, parts = [];
      if (isObj(d.ttlb)) parts.push("time-trial boards for " + plural(Object.keys(d.ttlb).length, "circuit"));
      if (isObj(d.progress)) parts.push(plural(Object.keys(d.progress).length, "progress record"));
      out.push({ name: "progress", label: LABEL.progress, count: parts.length, text: parts.join(", ") || "empty" });
    }
    if (S.garage) {
      const n = Object.keys(S.garage.data).length;
      out.push({ name: "garage", label: LABEL.garage, count: n, text: plural(n, "garage row") });
    }
    if (S.career && !S.career.recovery) {
      const keys = Object.keys(S.career.data);
      const slots = keys.filter((k) => CAREER_ROW_RE.test(k)).length;
      const extras = keys.filter((k) => has(CAREER_EXTRAS, k)).map((k) => CAREER_EXTRAS[k]);
      out.push({ name: "career", label: LABEL.career, count: slots,
        text: plural(slots, "career slot") + (extras.length ? " + " + extras.join(", ") : "") });
    }
    const door = rd.kind === "recovery" ? "recovery" : rd.format === "apex26-career-backup-v1" && rd.teamIdentity ? "team-identity" : null;
    return { sections: out, skipped: rd.skipped.slice(), door };
  }

  // ── THE WRITER (#6602 P6, phase 8; #7933 m5) ────────────────────────────
  // write(files, { only, exportedAt, build }) → { ok: true, file, bytes, skipped } | { ok: false, reason, skipped }
  // The settings file's `device` rides the envelope (apply keeps device-specific preferences local by it).
  // ONE builder of the apex26-save v1 envelope. `files` are the collectors' own files (settings, garage, career:
  // their legacy formats); each runs through its legacy READER above, so read(write(x)) gives exactly the sections
  // read(x) gives. `only` keeps the ticked sections. Save-side caps (#6478 row 8: never save what cannot be loaded
  // back): a section over its SECTION_CAP is left out and named in the file's `skipped`; a file over ENVELOPE_CAP,
  // measured as the download writes it (one-space indent), is refused.
  const SAVE_INDENT = 1;
  // A newer build's career slot is carried raw, as the legacy career writers kept it (D2: the reader skips and
  // reports it on load; a newer build loads it). Only the rows this file's reader skipped as newer-version.
  function keepNewer(f, career, skipped, from) {
    const src = isObj(f.careers) ? f.careers : null;
    const rows = Array.isArray(f.slots) ? f.slots : null;
    for (let j = skipped.length - 1; j >= from; j--) {
      const r = skipped[j];
      if (!career || r.section !== "career" || r.reason !== "newer-version" || !CAREER_ROW_RE.test(r.key || "")) continue;
      const m = CAREER_ROW_RE.exec(r.key);
      const row = src ? src[r.key] : rows && rows.find((x) => isObj(x) && x.flavour === m[1] && x.i === Number(m[2]));
      const data = src ? row : row && row.data;
      if (data === undefined) continue;
      career.data[r.key] = data;
      // Its setup sheets ride along as careerSetup.<f>.<i>.<team> rows, as the reader would have kept them.
      if (!src && isObj(row.setups)) for (const team of Object.keys(row.setups)) career.data["careerSetup." + m[1] + "." + m[2] + "." + team] = row.setups[team];
      skipped.splice(j, 1);
    }
  }
  // kind "recovery" (#8404): the broken-storage export. It writes ONLY a recovery file (one live career, no slot of its
  // own: RECOVER SLOT picks the target) and carries its `persistence` note; a backup never takes one.
  function write(files, opts) {
    const o = opts || {}, want = (n) => !Array.isArray(o.only) || o.only.includes(n);
    const kind = o.kind === "recovery" ? "recovery" : "backup";
    const sections = {}, skipped = [];
    let device = null, persistence = null;   // the settings file's device: apply keeps device-specific preferences local by it
    for (const f of Object.values(isObj(files) ? files : {})) {
      if (!isObj(f) || typeof f.format !== "string" || !has(LEGACY, f.format) || (f.format === "apex26-recovery-v1") !== (kind === "recovery")) continue;
      if (!persistence && isObj(f.persistence)) persistence = f.persistence;
      const mark = skipped.length;
      const got = LEGACY[f.format](f, skipped);
      keepNewer(f, got.sections.career, skipped, mark);
      if (!device && isObj(f.device) && (want("settings") || want("progress"))) device = f.device;
      for (const name of Object.keys(got.sections)) {
        if (!want(name) || has(sections, name)) continue;
        if (jsonBytes(got.sections[name].data) > SECTION_CAP[name]) { skipped.push({ section: name, key: null, reason: "too-large" }); continue; }
        sections[name] = got.sections[name];
      }
    }
    const rows = skipped.filter((r) => want(r.section));
    if (!Object.keys(sections).length) return { ok: false, reason: "nothing-to-save", skipped: rows };
    const file = { format: FORMAT, v: V, kind, exportedAt: str(o.exportedAt) || new Date().toISOString() };
    if (str(o.build)) file.build = o.build;
    if (device) file.device = device;
    if (persistence) file.persistence = persistence;
    file.sections = sections;
    if (rows.length) file.skipped = rows;
    let bytes;
    try { bytes = byteSize(JSON.stringify(file, null, SAVE_INDENT)); } catch (_) { bytes = Infinity; }
    if (bytes > ENVELOPE_CAP) return { ok: false, reason: "too-large", skipped: rows };
    return { ok: true, file, bytes, skipped: rows };
  }

  // ── THE SAVE DOOR (#6602 phase 10; #7933 m6): every SAVES & DATA button's download ───────────────────
  // saveable(file) → { ok: true, file } | { ok: false, reason }. A collector's own file (settings, garage, career:
  // the legacy shapes, kept as write's input) goes through write; SAVE FILE's envelope passes as built. One
  // button, one file: a section over its load cap refuses the whole file, never a silent partial.
  function saveable(f) {
    if (isObj(f) && f.format === FORMAT) return { ok: true, file: f };
    const w = write({ file: f }, { exportedAt: isObj(f) ? f.exportedAt : null, build: isObj(f) ? f.build : null });
    if (w.skipped.some((r) => r.reason === "too-large" && r.key == null) || w.reason === "too-large") return { ok: false, reason: "too-large" };
    return w.ok ? { ok: true, file: w.file } : { ok: false, reason: w.reason };
  }
  // ── THE SINK (#8404): every save file's download, as write measured it (SAVE_INDENT) ─────────────────
  // download(file, name) → Promise<{ ok: true, name }>. A native failure or a dismissed chooser rejects and never
  // falls back to an anchor (that would run the native click interceptor twice). The anchor's URL lives 10 s:
  // Safari and several Android browsers fetch the href after click(), so a 0 ms revoke can lose the save.
  async function download(file, name) {
    const blob = new Blob([JSON.stringify(file, null, SAVE_INDENT)], { type: "application/json" });
    if (typeof NativeDownload !== "undefined" && NativeDownload.viable()) {
      await NativeDownload.saveBlob(blob, name);
      return { ok: true, name };
    }
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = name;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 10000);
    return { ok: true, name };
  }
  // EXPORT RECOVERY (the storage banner, #8404): the live career and season as one kind "recovery" envelope, for
  // RECOVER SLOT. → the notice to announce. A newer build's career is re-teamed in memory (#16298), so it stays
  // out, with the season when that is the career's own, and the notice says so.
  async function exportRecovery(season, reason) {
    const live = typeof Career !== "undefined" && Career.data ? Career.data() : null, newer = !!live && !!Career.newerSave?.();
    const w = write({ recovery: {
      format: "apex26-recovery-v1",
      career: newer ? null : live,
      season: newer && SaveMigrate.recoverySeasonAlias(live, season) ? null : season || null,
      persistence: { durable: false, reason },
    } }, { kind: "recovery", build: window.__APEX_BUILD || null });
    if (!w.ok) return newer ? "CAREER NOT EXPORTED — UPDATE THE GAME FIRST" : "NOTHING TO RECOVER";
    await download(w.file, "apex26-recovery-" + Date.now() + ".json");
    return newer ? "SEASON EXPORTED, CAREER LEFT OUT — UPDATE THE GAME FIRST" : "RECOVERY EXPORTED";
  }
  // settingsView(file) → the settings-file shape SETTINGS' review reads ({ settings, ttlb, progress }), from a
  // settings file or an envelope; null for anything else.
  function settingsView(f) {
    if (isObj(f) && f.format === "apex26-settings-v1") return f;
    if (!isObj(f) || f.format !== FORMAT || !isObj(f.sections)) return null;
    const s = f.sections.settings, p = isObj(f.sections.progress) && isObj(f.sections.progress.data) ? f.sections.progress.data : {};
    return { settings: isObj(s) ? s.data : null, ttlb: p.ttlb, progress: p.progress };
  }

  // ── SEED EMULATION (#6602 phase 9; #7933 m6) ────────────────────────────
  // toStorage(readResult, rawKeys) → { ok, reason?, json: {k: v}, raw: {k: v} }: the store keys a file's
  // settings section boots as (k after the `apex26.` prefix). PURE. `rawKeys` names the raw-lane rows (the settings
  // SPEC's `lane: "raw"` keys); an unset (null) row is left out, as writePreferences removes it. When
  // SteerTuning is loaded, the steering sheet is migrated and stamped current as apply() does (the ladder runs
  // once); without it (the phone tools' VM) the sheet keeps its own steerSchema and the boot migrates it.
  function toStorage(rd, rawKeys) {
    const out = { ok: true, json: {}, raw: {} };
    if (!rd || !rd.ok) return Object.assign(out, { ok: false, reason: (rd && rd.reason) || "not-read" });
    if (!rd.sections.settings) return out;
    const raw = new Set(rawKeys || []);
    for (const group of Object.values(settingsFile(rd.sections.settings, null, rd).settings)) {
      if (!isObj(group)) continue;
      for (const k of Object.keys(group)) if (group[k] !== null) (raw.has(k) ? out.raw : out.json)[k] = group[k];
    }
    return out;
  }

  return Object.freeze({ migrate, read, apply, applyDoor, recovery, preview, write, saveable, download, exportRecovery, settingsView, toStorage, MAX_BYTES, FILE_CAP,
    /* test seam (#12680): no js/ or tools/ reader; the save-file unit tests pin the format with these */
    ttlbVersion, FORMAT, V, SECTION_CAP, SAVE_INDENT, LEGACY_FORMATS: Object.freeze(Object.keys(LEGACY)) });
})();
