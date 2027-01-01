/* Apex 26 — SaveFileUI: the SAVES & DATA buttons over SaveFile. ONE LOAD FILE for any save file the game has written (#6602 P5, phase 7; #7933 m4).
   Tap, choose, review what each section holds (and what will be skipped, with why), untick a section to keep it,
   then APPLY FILE. SaveFile.apply writes each ticked section through its own writer; career slots get restore
   points first. A recovery or old team-identity backup is sent to its CAREER MODES door instead.
   Lives beside the SAVES & DATA body (LAZY_SAVES_DATA): button(ui, cancel) takes the body's live helpers
   (pick, flash, receipt, review state …) so the arm / review / reload rules stay the body's one copy.
   It also owns careerReady (moved from the body) and SAVE FILE, the apex26-save writer's button (#7933 m5).
   Needs SaveFile and Log at call time. */
const SaveFileUI = (function () {
"use strict";

const LABEL = "CHOOSE BACKUP FILE";

// Busy, not native disabled: that blurs the pressed button (#14762, #14823). Handlers check isBusy() or their own guard.
const setBusy = (b, on) => { if (on) b.setAttribute("aria-disabled", "true"); else b.removeAttribute("aria-disabled"); };
const isBusy = (b) => b.getAttribute("aria-disabled") === "true";

// Said after a skip count when a newer build saved one of the skipped rows (#16298).
const updateHint = (rows) => ((rows || []).some((r) => r.reason === "newer-version") ? "; UPDATE THE GAME TO LOAD IT" : "");

// CareerBackup is lazy (LAZY_CAREER_UI, #4748): the CAREER FILE buttons and LOAD FILE's career section await
// it so poisonedCareerMoney never runs without its gate.
function careerReady() {
  if (typeof CareerBackup !== "undefined") return Promise.resolve(true);
  return typeof CareerUI !== "undefined" && CareerUI.ensureBackup ? CareerUI.ensureBackup() : Promise.resolve(false);
}

// The last line before an APPLY button. The pane's help says it too, but focus on the review scrolls that away (#16041).
function reloadWarning() {
  const p = document.createElement("p");
  p.setAttribute("data-help", "keep");
  p.textContent = "Restoring reloads the game and ends any race in progress.";
  return p;
}

// All format-specific and universal loaders share one apply gate and picker.
function restoreRunner(reloading, invalidatePick) {
  let applying = false;
  function run(button, apply, done) {
    if (applying || reloading()) return;
    applying = true;
    invalidatePick();
    setBusy(button, true);
    const finish = (result) => {
      applying = false;
      setBusy(button, false);
      done(result);
    };
    const fail = (error) => {
      Log.warn("ui", "file load threw", error && error.message);
      finish({ ok: false, reason: "Restore could not finish" });
    };
    let result;
    try { result = apply(); } catch (e) { fail(e); return; }
    if (result && typeof result.then === "function") result.then(finish, fail);
    else finish(result);
  }
  return { run, get applying() { return applying; } };
}

/** The LOAD FILE button and its preview box, wired to the SAVES & DATA body's helpers `ui`. */
function button(ui, cancel) {
  const skipWhy = (reason) => (reason === "newer-version" ? "saved by a newer version of the game: update to load it" : reason);
  const label = LABEL, b = document.createElement("button"), box = document.createElement("div");
  b.id = "pm-file-load"; b.type = "button"; b.textContent = label;
  b.title = "Read any Apex 26 save file: settings, garage, career or a full backup. Review it before applying.";
  box.id = "pm-file-preview"; box.setAttribute("data-help", "keep"); box.hidden = true;
  const { flash, receipt } = ui;
  const done = (r) => {
    const labels = { settings: "Settings", preferences: "Settings", leaderboards: "Time trials",
      progress: "Progress", garage: "Garage", career: "Career" };
    const reasons = { "newer-version": "A newer version of the game saved the career there. Update the game first; that career is unchanged.",
      conflict: "The destination changed. Review the backup again.",
      "undo-unavailable": "A restore point could not be saved for the previous career." };
    const outcome = (name, result) => {
      const prefix = labels[name] || name;
      if (!result?.ok && result?.reason) return prefix + (result.slot ? " (" + result.slot + ")" : "")
        + " refused. " + (reasons[result.reason] || result.reason + ".");
      const counts = ["applied", "skipped", "rejected", "failed"].filter(key => result?.[key])
        .map(key => result[key] + " " + (key === "failed" ? "could not be saved" : key));
      return counts.length ? prefix + " (" + counts.join(", ") + ")." : "";
    };
    const parts = Object.entries(r?.sections || {}).flatMap(([name, result]) =>
      result?.sections ? Object.entries(result.sections).map(([key, value]) => outcome(key, value)) : [outcome(name, result)]);
    const details = (r?.rows || []).map(row => (row.status === "failed" ? "Could not save " : "Skipped ") + (row.key || labels[row.section] || row.section || "file") + " (" + skipWhy(row.reason) + ").");
    const summary = parts.concat(details, r?.sections?.settings?.reason).filter(Boolean).join(" ");
    const settings = r?.sections?.settings?.sections;
    const reloadNeeded = !!(settings?.preferences?.applied || settings?.progress?.applied ||
      r?.sections?.garage?.applied || r?.sections?.career?.applied);
    const partial = reloadNeeded && !!r?.failed;
    ui.reloadOffer(partial);
    receipt("Restore result: " + (summary || r?.reason || "No changes.") +
      (partial ? " Reload to use saved changes." : ""), !!r?.applied);
    if (!r?.ok || r.failed) { flash(b, label, "SEE RESTORE RESULT", 3200); return; }
    if (!r.applied) { flash(b, label, "NO CHANGES", 2200); return; }
    if (!reloadNeeded) { flash(b, label, `${r.applied} APPLIED`, 3200); return; }
    b.textContent = "RELOADING SAVED CHANGES…";
    ui.reloading = true; setBusy(b, true);
    setTimeout(() => { try { location.reload(); } catch (_) { /* file:// */ } }, 600);
  };
  const review = (rd, pv, filename) => {
    box.textContent = "";
    const title = document.createElement("p");
    title.textContent = filename ? "Selected backup: " + filename : "Selected backup";
    box.append(title);
    const effects = { settings: "Updates preferences", progress: "Combines progress and best laps; may replace season setup",
      garage: "Replaces the included garage builds", career: "May replace the included career slots" };
    const ticks = pv.sections.map((sec) => {
      const row = document.createElement("label"), tick = document.createElement("input");
      tick.type = "checkbox"; tick.checked = true; tick.name = sec.name; tick.id = "pm-file-" + sec.name;
      row.append(tick, " " + sec.label + ": " + effects[sec.name] + " (" + sec.text + ")");
      box.append(row);
      return tick;
    });
    for (const x of pv.skipped) {
      const p = document.createElement("p");
      p.textContent = "Skipped: " + (x.key || x.section || "file") + " (" + skipWhy(x.reason) + "); your save there is unchanged";
      box.append(p);
    }
    box.append(reloadWarning());
    box.hidden = false;
    // Destinations are frozen at review: a slot changed after this is a conflict, not an overwrite.
    const revisions = rd.sections.career ? ui.careerRevisions() : undefined;
    receipt("Review this file: " + pv.sections.map((x) => x.label + " — " + x.text).join("; ") + ".");
    b.textContent = "APPLY FILE"; cancel.hidden = false;
    ui.review = { button: b, label, cancel, box, apply: () => {
      const only = ticks.filter((t) => t.checked).map((t) => t.name);
      if (!only.length) { receipt("Select at least one section to restore."); ticks[0]?.focus(); return; }
      ui.clearReview();
      const run = () => SaveFile.apply(rd, { G: ui.G, only, revisions });
      ui.runRestore(b, () => only.includes("career") ? careerReady().then(run) : run(), done);
    } };
    ticks[0]?.focus();
  };
  b.onclick = () => {
    if (ui.reloading || ui.applying) return;
    const open = ui.review;
    if (open && open.button === b) { open.apply(); return; }
    ui.clearReview(); ui.disarm(); ui.unflash(b);
    ui.pick((obj, why, filename) => {
      if (!obj) { flash(b, label, why === "big" ? "FILE TOO LARGE" : "NOT A JSON FILE", 2200); return; }
      const rd = SaveFile.read(obj);
      if (!rd.ok) { flash(b, label, rd.reason === "newer-version" ? "UPDATE THE GAME FIRST" : String(rd.reason).replace(/-/g, " ").toUpperCase(), 2600); return; }
      const pv = SaveFile.preview(rd);
      if (pv.door) { flash(b, label, pv.door === "recovery" ? "USE RECOVER SLOT IN CAREER MODES" : "USE RESTORE SAVES IN CAREER MODES", 3200); return; }
      if (!pv.sections.length) { flash(b, label, "NOTHING TO LOAD" + (pv.skipped.length ? ` — ${pv.skipped.length} SKIPPED${updateHint(pv.skipped)}` : ""), 2600); return; }
      review(rd, pv, filename);
    }, SaveFile.MAX_BYTES);
    ui.tick();
  };
  return [box, b];
}

// ONE SAVE FILE (#6602 P6, phase 8; #7933 m5): the apex26-save v1 envelope, a checkbox per section (all ticked).
// SaveFile.write builds it from the collectors' own files; an unticked section is never collected. The body's
// download() writes it (NativeDownload on the phone, an anchor elsewhere).
const SAVE_LABEL = "DOWNLOAD BACKUP";
const SAVE_SECTIONS = Object.freeze([["settings", "Settings"], ["progress", "Progress and time-trial boards"],
  ["garage", "Garage"], ["career", "Career saves"]]);
function saveButton(ui) {
  const label = SAVE_LABEL, b = document.createElement("button"), box = document.createElement("div");
  b.id = "pm-file-save"; b.type = "button"; b.textContent = label;
  b.title = "One file with every part you tick: settings, progress, garage and career saves.";
  box.id = "pm-file-save-parts";
  box.setAttribute("role", "group"); box.setAttribute("aria-labelledby", "pm-settings-file");
  const legend = document.createElement("p");
  legend.id = "pm-settings-file"; legend.textContent = "Include in backup";
  box.append(legend);
  const ticks = SAVE_SECTIONS.map(([name, text]) => {
    const row = document.createElement("label"), tick = document.createElement("input");
    tick.type = "checkbox"; tick.checked = true; tick.name = name; tick.id = "pm-file-save-" + name;
    row.append(tick, " " + text);
    box.append(row);
    return tick;
  });
  const { flash } = ui;
  b.onclick = async () => {
    if (isBusy(b) || ui.applying || ui.reloading) return;
    ui.disarm(); ui.unflash(b);
    const only = ticks.filter((t) => t.checked).map((t) => t.name);
    if (!only.length) { flash(b, label, "NOTHING SELECTED", 2200); return; }
    // #8218: no career section until the mirror snapshot is known, as SAVE CAREER FILE (never a partial backup).
    const st = only.includes("career") ? ui.careerMirror() : null;
    if (st && !(st.known && !st.pending)) { flash(b, label, st.pending ? "CAREER BACKUP PREPARING — TRY AGAIN" : "CAREER NOT READY — UNTICK IT", 3200); return; }
    setBusy(b, true);
    b.textContent = `${label} — SAVING…`;
    try {
      ui.tick();
      const has = (n) => only.includes(n);
      const files = {};
      if (has("settings") || has("progress")) files.settings = ui.collect("all", ui.G);
      if (has("garage")) files.garage = await ui.garageExport();
      if (has("career")) files.career = await careerReady().then(ui.collectCareer);
      const w = SaveFile.write(files, { only });
      if (!w.ok) { flash(b, label, w.reason === "too-large" ? "TOO LARGE TO RESTORE" : "NOTHING TO SAVE", 3200); return; }
      await ui.download(w.file, `apex26-save-${ui.stamp()}.json`);
      const n = Object.keys(w.file.sections).length;
      flash(b, label, `SAVED (${n} PART${n === 1 ? "" : "S"}${w.skipped.length ? `, ${w.skipped.length} SKIPPED` : ""})`, w.skipped.length ? 3200 : undefined);
      Log.info("ui", "file saved", { id: b.id, n });
    } catch (e) {
      flash(b, label, ui.saveFail(e));
      Log.warn("ui", "file save failed", e && e.message);
    } finally {
      setBusy(b, false);
    }
  };
  return [box, b];
}

return Object.freeze({ button, saveButton, careerReady, restoreRunner, reloadWarning, setBusy, isBusy, updateHint, LABEL, SAVE_LABEL });
})();
