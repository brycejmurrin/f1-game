/* Apex 26 — SaveFileUI: the SAVES & DATA buttons over SaveFile. ONE LOAD FILE for any save file the game has written (#6602 P5, phase 7; #7933 m4).
   Tap, choose, review what each section holds (and what will be skipped, with why), untick a section to keep it,
   then APPLY FILE. SaveFile.apply writes each ticked section through its own writer; career slots get restore
   points first. A recovery or old team-identity backup is sent to its CAREER MODES door instead.
   Lives beside the SAVES & DATA body (LAZY_SAVES_DATA): button(ui, cancel) takes the body's live helpers
   (pick, flash, receipt, review state …) so the arm / review / reload rules stay the body's one copy.
   It also owns careerReady (moved from the body). Needs SaveFile and Log at call time. */
const SaveFileUI = (function () {
"use strict";

const LABEL = "LOAD FILE";

// CareerBackup is lazy (LAZY_CAREER_UI, #4748): the CAREER FILE buttons and LOAD FILE's career section await
// it so futureCareerSlot / poisonedCareerMoney never run without their gate.
function careerReady() {
  if (typeof CareerBackup !== "undefined") return Promise.resolve(true);
  return typeof CareerUI !== "undefined" && CareerUI.ensureBackup ? CareerUI.ensureBackup() : Promise.resolve(false);
}

/** The LOAD FILE button and its preview box, wired to the SAVES & DATA body's helpers `ui`. */
function button(ui, cancel) {
  const label = LABEL, b = document.createElement("button"), box = document.createElement("div");
  b.id = "pm-file-load"; b.type = "button"; b.textContent = label;
  b.title = "Read any Apex 26 save file: settings, garage, career or a full backup. Review it before applying.";
  box.id = "pm-file-preview"; box.className = "adv-help"; box.hidden = true;
  const { flash, receipt } = ui;
  const done = (r) => {
    if (!r || !r.ok) { flash(b, label, String((r && r.reason) || "REFUSED").toUpperCase(), 2600); return; }
    const parts = Object.entries(r.sections).map(([name, x]) => name + " (" + (x.applied || 0) + " applied" + (x.skipped ? ", " + x.skipped + " skipped" : "") + ")");
    const why = r.rows.length ? " Skipped: " + r.rows.map((x) => (x.key || x.section) + " (" + x.reason + ")").join(", ") + "." : "";
    receipt("Restore result: " + (parts.join(". ") || "No changes") + "." + why, r.applied > 0 && !r.failed);
    if (r.failed) { flash(b, label, `STORAGE FULL — ${r.failed} NOT SAVED`, 3200); return; }
    if (!r.applied) { flash(b, label, `NO CHANGES${r.skipped ? ` — ${r.skipped} SKIPPED` : ""}`, 2200); return; }
    b.textContent = `${label} — ${r.applied} APPLIED${r.skipped ? `, ${r.skipped} SKIPPED` : ""}, RELOADING…`;
    ui.reloading = true; b.disabled = true;
    setTimeout(() => { try { location.reload(); } catch (_) { /* file:// */ } }, 600);
  };
  const threw = (e) => { Log.warn("ui", "file load threw", e && e.message); return null; };
  const review = (rd, pv) => {
    box.textContent = "";
    const ticks = pv.sections.map((sec) => {
      const row = document.createElement("label"), tick = document.createElement("input");
      tick.type = "checkbox"; tick.checked = true; tick.name = sec.name; tick.id = "pm-file-" + sec.name;
      row.append(tick, " " + sec.label + ": " + sec.text);
      box.append(row);
      return tick;
    });
    for (const x of pv.skipped) {
      const p = document.createElement("p");
      p.textContent = "Skipped: " + (x.key || x.section || "file") + " (" + x.reason + "); your save there is unchanged";
      box.append(p);
    }
    box.hidden = false;
    // Destinations are frozen at review: a slot changed after this is a conflict, not an overwrite.
    const revisions = rd.sections.career ? ui.careerRevisions() : undefined;
    receipt("Review this file: " + pv.sections.map((x) => x.label + " — " + x.text).join("; ") + ".");
    b.textContent = "APPLY FILE"; cancel.hidden = false;
    ui.review = { button: b, label, cancel, box, apply: () => {
      const only = ticks.filter((t) => t.checked).map((t) => t.name);
      if (!only.length) { flash(b, label, "NOTHING SELECTED", 2200); return; }
      const run = () => SaveFile.apply(rd, { G: ui.G, only, revisions });
      let r;
      try { r = only.includes("career") ? careerReady().then(run) : run(); } catch (e) { r = threw(e); }
      if (r && typeof r.then === "function") r.then(done, (e) => done(threw(e)));
      else done(r);
    } };
    b.focus();
  };
  b.onclick = () => {
    if (ui.reloading) return;
    const open = ui.review;
    if (open && open.button === b) { ui.clearReview(); open.apply(); return; }
    ui.clearReview(); ui.disarm(); ui.unflash(b);
    ui.pick((obj, why) => {
      if (!obj) { flash(b, label, why === "big" ? "FILE TOO LARGE" : "NOT A JSON FILE", 2200); return; }
      const rd = SaveFile.read(obj);
      if (!rd.ok) { flash(b, label, String(rd.reason).replace(/-/g, " ").toUpperCase(), 2600); return; }
      const pv = SaveFile.preview(rd);
      if (pv.door) { flash(b, label, pv.door === "recovery" ? "USE RECOVER SLOT IN CAREER MODES" : "USE RESTORE SAVES IN CAREER MODES", 3200); return; }
      if (!pv.sections.length) { flash(b, label, "NOTHING TO LOAD" + (pv.skipped.length ? ` — ${pv.skipped.length} SKIPPED` : ""), 2600); return; }
      review(rd, pv);
    }, SaveFile.MAX_BYTES);
    ui.tick();
  };
  return [b, box];
}

return Object.freeze({ button, careerReady, LABEL });
})();
