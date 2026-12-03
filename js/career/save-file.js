/* Apex 26 — SAVE FILE (#6602 P2/P3, phases 4-5; #7933 m1-m2). Lazy: it rides LAZY_SAVES_DATA beside the
   SAVES & DATA body, so it costs no eager bytes (the eager shell is at its budget, boot-load-budget.test.mjs).

   SaveFile.migrate(section, fromV, data) — THE ONE LADDER (#6602's `SaveMigrate.run`, kept out of the eager
     SaveMigrate for the budget). → { data, v } | { newer: true } | { invalid: true }. One version rule for every
     marker (SaveMigrate.careerVersion: absent = v0). PURE: `data` is never mutated; a newer record is reported,
     never migrated down or filtered (D2). Rungs: career v0→v2 (SaveMigrate.migrateCareer, unchanged); settings
     (the legacy shapes once inline in applySettings, plus steerSchema); ttlb v1→v2 (GameStore's board packer).

   SaveFile.read(textOrObject) turns any save file the game has ever written into ONE shape: the new
     `apex26-save` v1 envelope, and the five legacy formats (settings-v1, garage-v1, career-v1, career-backup-v1,
     recovery-v1) adapted into the same `sections`. PURE: no storage, no DOM; nothing calls it yet (SaveFile.apply,
     #7933 m3, will). The legacy readers are permanent (D-051 D1): every file Bryce has ever saved stays loadable.
   → { ok: false, reason }                         a FILE-level refusal (not JSON, unknown format, too big)
   → { ok: true, format, legacy, kind, exportedAt, build, device, sections, skipped }
     sections: { settings?: {v, mode, data, markers}, garage?: {v, data}, career?: {v, data, recovery?},
                 progress?: {v, data: {ttlb?, progress?}} }
     skipped:  [{ section, key, reason }]   a row or section the file carries but cannot be read (P4) */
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


  // ── THE LADDER ─────────────────────────────────────────────────────────
  // SETTINGS FILE legacy shapes (moved from applySettings). The file is `v:1` forever, so these rungs sniff
  // the shape; each one is idempotent and leaves a current file unchanged.
  function settingsGroups(settings) {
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
    if (isObj(groups.steering) && typeof SteerTuning !== "undefined" && SteerTuning.migrateValues) {
      groups.steering = SteerTuning.migrateValues(groups.steering.steerSchema, groups.steering);
    }
    return groups;
  }
  const clone = (d) => JSON.parse(JSON.stringify(d));
  const LADDER = Object.freeze({
    career: { v: () => SaveMigrate.CAREER_V, up: (d, v) => (isObj(d) ? SaveMigrate.migrateCareer(Object.assign(clone(d), { v })) : null) },
    settings: { v: () => 1, up: (d) => settingsGroups(d) },
    // v1 = the bare lap array (store.js reads both; its next write stores v2); a v2 board comes back as it was.
    ttlb: { v: () => 2, up: (d, v) => (v === 2 ? d : Array.isArray(d) ? GameStore.ttPackBoard(GameStore.ttParseBoard(d)) : null) },
  });
  function migrate(section, fromV, data) {
    const rung = has(LADDER, section) ? LADDER[section] : null;
    const v = SaveMigrate.careerVersion(fromV);
    if (!rung || v === null) return { invalid: true };
    const top = rung.v();
    if (v > top) return { newer: true };
    const out = rung.up(data, v);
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
    return v > careerV() ? "newer-version" : null;
  }
  // Copies the career bag's slot rows; a bad one goes to skipped and stays out of `data`.
  function careerRows(bag, skipped) {
    const data = {};
    for (const k of Object.keys(bag)) {
      if (CAREER_ROW_RE.test(k)) {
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
        data: settingsGroups(f.settings),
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
      return { kind: "backup", sections: { career: { v: careerV(), data } } };
    },
    // One live career with no slot of its own: the RECOVER SLOT door picks the target at apply.
    "apex26-recovery-v1"(f, skipped) {
      const issue = isObj(f.career) ? careerRowIssue(f.career) : "not-object";
      if (issue) {
        skipped.push({ section: "career", key: "career", reason: issue });
        return { kind: "recovery", sections: {} };
      }
      const recovery = { career: f.career };
      if (f.season !== undefined) recovery.season = f.season;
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
      const out = Object.assign({}, s, { data: name === "career" ? careerRows(s.data, skipped) : Object.assign({}, s.data) });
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

  function read(input) {
    let f = input;
    if (typeof input === "string") {
      if (byteSize(input) > MAX_BYTES) return { ok: false, reason: "too-large" };
      try { f = JSON.parse(input); } catch (_) { return { ok: false, reason: "bad-json" }; }
    }
    if (!isObj(f)) return { ok: false, reason: "not-object" };
    const skipped = [];
    let out;
    if (f.format === FORMAT) {
      const v = SaveMigrate.careerVersion(f.v);
      if (v === null) return { ok: false, reason: "invalid-version" };
      if (v > V) return { ok: false, reason: "newer-version" };
      out = envelope(f, skipped);
    } else if (typeof f.format === "string" && has(LEGACY, f.format)) {
      out = LEGACY[f.format](f, skipped);
    } else return { ok: false, reason: "wrong-format" };
    return { ok: true, format: f.format, legacy: f.format !== FORMAT, kind: out.kind,
      exportedAt: str(f.exportedAt), build: str(f.build), device: isObj(f.device) ? f.device : null,
      sections: out.sections, skipped };
  }

  return Object.freeze({ migrate, read, ttlbVersion, FORMAT, V, SECTIONS, LEGACY_FORMATS: Object.freeze(Object.keys(LEGACY)) });
})();
