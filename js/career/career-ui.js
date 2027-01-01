/* Apex 26 — the CAREER screen (#career), LAZY_CAREER_UI. THREE states in one sheet: CAREER MODES (both modes, their six save slots and their guides — the title button's one door)… */
const CareerScreen = (function () {
  "use strict";

const STARTER_TIER_MIN = 3;
const SAVES_DATA_FORMATS = Object.freeze(["apex26-save", "apex26-settings-v1", "apex26-garage-v1", "apex26-career-v1"]);   // LOAD FILE's, not RESTORE's
const teamById = (id) => Teams.byId(id);
// SAVE CAREER FILE's note: the slot count comes from Career (SLOTS per flavour × FLAVOURS), never a literal (#10294 C15).
const COUNT_WORDS = ["no", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve"];
function allSlotsNote(career) {
  const n = career.SLOTS * career.FLAVOURS.length;
  return "Includes all " + (COUNT_WORDS[n] || String(n)) + " Driver Career and My Team slots.";
}
// The full-slots announce counts one flavour's SLOTS through the same words (#11601 H2).
function slotsFullNote(career) {
  return "ALL " + (COUNT_WORDS[career.SLOTS] || String(career.SLOTS)).toUpperCase() + " SLOTS ARE IN USE — DELETE ONE TO START A NEW CAREER";
}

function create(G) {
  Log.info("ui", "CareerScreen.create");
  const { $, els } = G;

  let draft = null;
  // Where CAREER MODES was opened from. Esc/BACK must return to the title when
  // the title opened the picker (openSlots from title-flow), and only climb to
  // the CAREER hub when the hub's own CAREER MODES door opened it. Without this,
  // an active save made title → CAREER MODES → Esc land on CAREER 2026 / GO RACING.
  let slotsOrigin = "title";   // "title" | "hub"
  let draftFieldErr = null;    // { name?, code?, num? } inline errors for NEW CAREER
  let fundsOpen = false;      // the next hub build re-opens EXTRA FUNDS (its own buttons rebuilt it)
  let previewing = -1;        // the offer index the SIGN A CONTRACT compare preview shows, else -1
  let signBtn = null;         // that preview's SIGN CONTRACT, in the sheet foot only while it is open

  function head(text, id) {
    const n = el("h3", "sel-label", text);
    if (id) n.id = id;
    return n;
  }
  function slug(text) {
    return String(text).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
  }
  function mountContentsNav(bodyId, navId, label) {
    const body = $(bodyId);
    let nav = document.getElementById(navId);
    if (nav) return nav;
    nav = el("nav");
    nav.id = navId;
    nav.setAttribute("aria-label", label);
    body.parentNode.insertBefore(nav, body);
    return nav;
  }
  function fillContents(navId, root) {
    const nav = $(navId);
    if (!nav) return;
    nav.textContent = "";
    root.querySelectorAll(".sel-label[id]").forEach((h) => {
      const a = el("a", "", h.textContent);
      a.href = `#${h.id}`;
      // A guide heading is a fold's summary: the jump opens what it lands on.
      const fold = h.closest("details");
      if (fold) a.addEventListener("click", () => { fold.open = true; });
      nav.appendChild(a);
    });
  }

  const el = Dom.el;   // js/ui/dom.js — the one createElement helper

  function starterTeams() {
    return Teams.LIST.filter((t) => Teams.isReal(t) && t.tier >= STARTER_TIER_MIN);
  }

  function freshDraft() {
    const teams = starterTeams();
    return {
      flavour: "driver",
      teamId: teams.length ? teams[0].id : "haas",
      seat: 1,                 // the junior seat by default — you are the newcomer
      amb: 1,                  // WHAT THEY ASK — the middle rung, the team's own target
      name: "Your Name", code: "YOU", num: 99,
      hire: "NKM",
      calendar: "real2026",    // Career.start's calSet; "24" is the original list
    };
  }

  let picking = false;
  let pickerMode = "driver";
  let armedDelete = "";
  let armedImport = "";   // `${flavour}:${i}` or `${flavour}:${i}:other` for cross-mode confirm
  // #14170 f36: one RECOVER chip per mode reveals the per-slot RECOVER SLOT n buttons
  // (three full buttons per mode made the phone hub one ~2,550 px column).
  const recoverOpen = { driver: false, myteam: false };
  let pendingImport = null; // { envelope, focusFlavour, revisions }
  let backupPicker = null;
  let backupReadGeneration = 0; // only the latest picker/read in this screen visit may update its review

  function announce(msg) { if (G.announce) G.announce(msg); }
  const endOf = () => Career.state()?.ended || null;   // {reason, year} once the career is over (#10581)
  function saveRefused() {   // a decision Career put back (#5657)
    const st = Career.saveStatus ? Career.saveStatus() : {};
    if (st.ok !== false && st.durable !== false) return false;
    announce((st.reason === "conflict" ? "CAREER CHANGED IN ANOTHER TAB" : st.reason === "ended" ? "THIS CAREER IS OVER" : st.reason === "newer-version" ? "UPDATE REQUIRED" : "STORAGE FULL") + " — NOT SAVED");
    return true;
  }

  const gameStore = () => typeof GameStore !== "undefined" && GameStore.store;
  function writerMessage() {
    const s = gameStore();
    const status = s && s.careerWriteStatus ? s.careerWriteStatus() : { ok: true };
    if (status.ok) return "";
    // Home Screen app (#10317 M1): no other tab exists; the holder is the app's own closing copy.
    const app = !!(s.careerWriter && s.careerWriter.standalone);
    // #10468 M1: "switch away and back" only while a visible-return retry is left.
    const retry = app && s.careerWriter.retries > 0;
    return status.reason === "writer-busy" && app
      ? "Career saves are still held by the app's previous launch. " + (retry ? "Switch away from the app and back to try again, or close and reopen it." : "Close the app fully and reopen it to try again.") + " You can still read and export your saves here."
      : status.reason === "writer-busy"
      ? "Career is open in another tab. Close it, then reload this tab to play or change saves. You can still read and export your saves here."
      : status.reason === "writer-pending" ? "Checking career save access…"
      : "This browser cannot safely coordinate career saves. Career is read-only; use a current browser over HTTPS to play. You can still export your saves.";
  }
  function writerRefused() {
    const message = writerMessage();
    if (message) announce(message);
    return !!message;
  }
  // #10317 M2: the boot restore skips a slot written before it finishes, so a new
  // career or an import must not write one while the backup copy is still loading.
  function recoveryRefused() {
    const s = gameStore();
    if (!s || typeof s.recoveryStatus !== "function" || !s.recoveryStatus().pending) return false;
    announce("Restoring your career saves from this device's backup — try again in a moment.");
    return true;
  }
  // #10468 M2: a lock regained after a busy start (the app's visible-return retry)
  // rebuilds the screen so its controls come back, and again once the restore lands.
  let writerWatch = null, writerShown = false, restoreBuild = false;
  function watchWriter() {
    const s = gameStore();
    if (writerWatch || !s || typeof s.onCareerWriter !== "function") return;
    writerWatch = s.onCareerWriter(() => {
      if (!writerShown || $("career").hidden) return;   // left the screen: the next open rebuilds
      build();
      if (writerShown || !s.mirror || !s.mirror.ready) return;
      restoreBuild = true;
      s.mirror.ready.then(() => { if (restoreBuild && !$("career").hidden) build(); restoreBuild = false; },
        (e) => Log.warn("ui", "career restore after lock regain failed: " + ((e && e.message) || e)));
    });
  }
  function showWriterStatus() {
    const message = writerMessage();
    writerShown = !!message;
    if (!message) return;
    watchWriter();
    const notice = el("p", "cr-card cr-note", message);
    notice.id = "cr-writer-status"; notice.setAttribute("role", "status");
    $("cr-left").insertBefore(notice, $("cr-left").firstChild);
    for (const panel of [$("cr-left"), $("cr-right")]) {
      panel.querySelectorAll("button, input, select").forEach((n) => {
        // #11601 H1: the copy promises reading, so read doors (data-cr-read, not data-cr-act: css/career.css styles that) stay open.
        if (n.getAttribute("data-cr-act") !== "export" && !n.hasAttribute("data-cr-read")) n.disabled = true;
      });
    }
    $("cr-go").disabled = true;
    $("cr-garage").disabled = true;
  }

  function pickBackupFile(onJson) {
    let pickerGeneration = ++backupReadGeneration;
    if (pendingImport) {
      armedImport = ""; pendingImport = null;
      build();
    }
    if (!backupPicker) {
      backupPicker = document.createElement("input");
      backupPicker.type = "file";
      backupPicker.accept = "application/json,.json";
      backupPicker.hidden = true;
      document.body.appendChild(backupPicker);
    }
    backupPicker.onchange = () => {
      if (pickerGeneration !== backupReadGeneration) return;
      const generation = ++backupReadGeneration;
      pickerGeneration = generation;
      const f = backupPicker.files && backupPicker.files[0];
      if (!f) return;
      if (f.size > CareerBackup.MAX_BYTES) {
        onJson(null, "too-large");
        return;
      }
      const done = (text) => {
        if (generation !== backupReadGeneration) return;
        let obj = null;
        try { obj = JSON.parse(text); } catch (_) { obj = null; }
        onJson(obj, null, text, f.name);
      };
      const fail = () => { if (generation === backupReadGeneration) onJson(null, "read-failed"); };
      if (typeof f.text === "function") f.text().then(done, fail);
      else {
        const r = new FileReader();
        r.onload = () => done(String(r.result || ""));
        r.onerror = fail;
        r.readAsText(f);
      }
    };
    backupPicker.value = "";
    backupPicker.click();
  }

  function expectedRevisions() {
    const out = {};
    for (const row of Career.slots()) {
      out[`${row.flavour}:${row.i}`] = Career.slotRevision(row.flavour, row.i);
    }
    return out;
  }

  // The import awaits its "before-import" restore points; a second tap
  // while they are saving must not start a second import.
  let importing = false;
  async function runImport(pending, otherConfirmed) {
    if (importing || recoveryRefused()) return null;
    const generation = ++backupReadGeneration;
    const { envelope, focusFlavour, rawText, revisions } = pending;
    importing = true;
    let result;
    try { result = await CareerBackup.applyWithUndo(envelope, {
      focusFlavour,
      otherFlavourConfirmed: !!otherConfirmed,
      expectedRevisions: revisions,
      // A second confirmation restores only the mode still awaiting consent.
      flavours: [otherConfirmed ? (focusFlavour === "driver" ? "myteam" : "driver") : focusFlavour],
      includeProgressExtras: !otherConfirmed,
      rawText,
      recovery: !!pending.recovery,
      expectedSeasonRevision: pending.seasonRevision,
    }); } catch (error) {
      Log.warn("ui", "Career restore failed: " + error);
      result = { ok: false, reason: "restore unavailable — keep your backup" };
    } finally { importing = false; }
    if (generation !== backupReadGeneration) {
      G.refreshCareerButton();
      return result;
    }
    if (result.ok) {
      G.refreshCareerButton();
      pending.unconfirmed = pending.unconfirmed || result.durable === false || !!result.failed;
      const bad = (result.rejected || []).length;
      const nothing = bad && !(result.written || []).length && !(result.applied || []).length;
      const restored = (nothing ? "NOTHING RESTORED — " + bad + " SLOT" + (bad > 1 ? "S" : "") + " SKIPPED; YOUR SAVES ARE UNCHANGED" : (pending.unconfirmed
        ? "RESTORED FOR THIS SESSION — SAVE NOT CONFIRMED; KEEP YOUR BACKUP"
        : "CAREER RESTORED") + (bad ? ` — ${bad} SLOT${bad > 1 ? "S" : ""} SKIPPED` : "")) + (pending.newer ? ". UPDATE THE GAME TO LOAD WHAT A NEWER VERSION SAVED" : "");
      if (result.needsConfirm && !otherConfirmed) {
        pendingImport = pending;
        armedImport = `${focusFlavour}:other`;
        announce(restored + " — CONFIRM OTHER MODE?");
        build();
        return result;
      }
      armedImport = "";
      pendingImport = null;
      announce(restored);
      build();
      return result;
    }
    armedImport = "";
    pendingImport = null;
    const partial = (result.written && result.written.length) || (result.applied && result.applied.length);
    if (partial) G.refreshCareerButton();
    announce(partial ? "RESTORE INCOMPLETE — SOME DATA APPLIED; KEEP YOUR BACKUP"
      : result.reason === "conflict" ? "SAVE CONFLICT — IMPORT REFUSED"
      : result.reason === "undo-unavailable" ? "IMPORT REFUSED — COULD NOT KEEP A RESTORE POINT OF THE SAVE IT WOULD REPLACE; NOTHING CHANGED"
      : result.reason === "money-range" ? "IMPORT REFUSED — THE FILE'S CREDITS ARE OUTSIDE WHAT A CAREER CAN EARN; NOTHING CHANGED"
      : result.reason === "salary-range" ? "IMPORT REFUSED — A SALARY IN THE FILE IS OUTSIDE WHAT A CAREER CAN PAY; NOTHING CHANGED"
      : result.reason === "newer-version" ? "UPDATE REQUIRED — A NEWER VERSION OF THE GAME SAVED THE CAREER THIS WOULD REPLACE; NOTHING CHANGED"
      : ("IMPORT FAILED — " + String(result.reason || "error").toUpperCase()));
    build();
    return result;
  }

  function slotCard(s) {
    const live = s.used && s.live;
    const card = el("div", `cr-slot${s.used ? " used" : " empty"}${live ? " active" : ""}`);
    const open = el("button", "cr-slot-main");
    const modeName = s.flavour === "myteam" ? "My Team" : "Driver career";
    open.append(el("span", "cr-slot-n", `SLOT ${s.i + 1}${live ? " · PLAYING" : ""}`));
    if (s.used) {
      const who = s.flavour === "myteam" ? s.teamName : `${s.code} · ${s.teamName}`;
      open.append(
        el("span", "cr-slot-who", String(who).toUpperCase()),   // a team:null slot has no name
        el("span", "cr-slot-meta", s.ended
          ? (s.ended === "retired" ? "RETIRED" : "CAREER COMPLETE") + " · read-only"
          : `${s.year} · round ${Math.min(s.round + 1, s.rounds)} of ${s.rounds}`
          // UNLIMITED as the hub BALANCE meter says it; freeMoney is a store-wide flag (#11821 H2).
          // Optional call: the picker also builds under slot-only Career stubs (career-backup.test).
          + (Career.freeMoney?.() ? " · UNLIMITED" : ` · ${I18n.n(s.money)} cr`)),
        el("span", "cr-slot-meta",
          `${s.seasons}${s.seasons === 1 ? " season" : " seasons"}`
          + ` · ${s.wins}${s.wins === 1 ? " win" : " wins"}`
          + (s.titles ? ` · ${s.titles}${s.titles === 1 ? " title" : " titles"}` : "")));
    } else {
      open.append(el("span", "cr-slot-who", "EMPTY"),
        el("span", "cr-slot-meta", s.flavour === "myteam"
          ? "Start a team here" : "Start a career here"));
    }
    // The name LEADS with the card's visible text, then says which mode: a
    // speech-input user says what they see (WCAG 2.5.3; axe label-content-name-
    // mismatch flagged "Driver career slot 1, empty" on Lighthouse, UI hunt 3).
    const parts = [...open.children];
    // A word break ends each block span but the last: textContent (which axe
    // reads) ran "SLOT 1EMPTYStart…" together; a block's trailing space never renders.
    for (const c of parts.slice(0, -1)) c.textContent += " ";
    open.setAttribute("aria-label", `${parts.map((c) => c.textContent).join("")}, ${modeName}`);
    open.onclick = () => {
      if (writerRefused()) return;
      const selected = s.used ? Career.selectSlot(s.flavour, s.i) : { ok: true, career: null, reason: null };
      if (!selected.ok) {
        const message = selected.reason === "newer-version" ? "UPDATE REQUIRED"
          : selected.reason === "damaged" ? "DAMAGED SAVE"
          : selected.reason === "conflict" ? "CAREER CHANGED IN ANOTHER TAB — SLOT KEPT"
          : selected.reason === "QuotaExceededError" ? "STORAGE FULL — CURRENT CAREER SLOT KEPT"
          : "COULD NOT SAVE THE CURRENT CAREER — SLOT KEPT";
        announce(message);
        return;
      }
      if (G.soundOn) GameAudio.uiSelect();
      ++backupReadGeneration;
      armedDelete = "";
      armedImport = "";
      pendingImport = null;
      picking = false;
      if (selected.career) { G.openCareer(); return; }
      draft = freshDraft();
      draft.flavour = s.flavour;
      draft.slot = s.i;
      if (s.flavour === "myteam") draft.teamId = "custom";
      build();
    };
    card.appendChild(open);
    if (recoverOpen[s.flavour] || armedImport.startsWith(`${s.flavour}:${s.i}`)) appendImport(card, s.flavour, s.i);
    if (s.used) {
      const id = `${s.flavour}:${s.i}`;
      const revision = Career.slotRevision(s.flavour, s.i);
      const armed = armedDelete === id;
      const del = el("button", `cr-slot-del${armed ? " armed" : ""}`, armed ? "DELETE?" : "DELETE");
      const what = `the ${s.flavour === "myteam" ? "team" : "career"} in slot ${s.i + 1}`;
      // Armed, the NAME says so too: the visible DELETE? never reached a
      // screen reader, and the second press deleted a save with no warning.
      del.setAttribute("aria-label", armed ? `Confirm: delete ${what}. Press again to delete` : `Delete ${what}`);
      del.onclick = (ev) => {
        if (writerRefused()) return;
        ++backupReadGeneration;   // DELETE abandons any still-pending file review
        ev.stopPropagation();
        if (G.soundOn) GameAudio.uiTick();
        armedImport = "";
        pendingImport = null;
        if (!armed) { armedDelete = id; build(); return; }
        armedDelete = "";
        const result = Career.deleteSlot(s.flavour, s.i, revision, { requireDurable: true });
        if (!result.ok) {
          announce(result.reason === "conflict" ? "CAREER CHANGED IN ANOTHER TAB — NOT DELETED" : "SAVE NOT DELETED");
          build(); return;
        }
        Career.load();
        G.refreshCareerButton();
        build();
      };
      card.appendChild(del);
    }
    return card;
  }

  function exportAllButton() {
    const exp = el("button", "sel-chip", "EXPORT ALL CAREER SAVES");
    exp.type = "button";
    exp.setAttribute("data-cr-act", "export");
    exp.title = I18n.t("career.saves.exportAllHint", null, "Includes all Driver career and My Team slots.");
    exp.onclick = (ev) => {
      if (exp.disabled) return;
      ev.stopPropagation();
      if (G.soundOn) GameAudio.uiTick();
      armedDelete = "";
      exp.disabled = true;
      CareerBackup.exportAll().then((r) => {
        const left = r && r.skipped && r.skipped.length;
        const extras = r && r.dropped && r.dropped.length;
        announce(r && r.ok === false ? "EXPORT FAILED" : "CAREER BACKUP SAVED" + (left ? ` — ${left} DAMAGED SLOT${left > 1 ? "S" : ""} LEFT OUT` : "")
          + (extras ? ` — ${r.dropped.map((d) => String(d.key).toUpperCase()).join(", ")} LEFT OUT` : ""));
      }).catch((e) => announce(typeof NativeDownload !== "undefined" && NativeDownload.isCancelled(e) ? "EXPORT CANCELLED" : "EXPORT FAILED"))
        .finally(() => { exp.disabled = false; });
    };
    return exp;
  }

  const skipWhy = (reason) => (reason === "newer-version" ? "saved by a newer version of the game: update to load it" : String(reason));
  function appendImport(card, flavour, slot) {
    if (typeof CareerBackup === "undefined") return;
    const modeName = flavour === "myteam" ? "My Team" : "Driver career";
    const id = `${flavour}:${slot}`;
    const otherArmed = slot == null && armedImport === `${flavour}:other` && pendingImport
      && pendingImport.focusFlavour === flavour;
    const armed = armedImport === id || otherArmed;
    const label = slot == null ? "RESTORE " + modeName.toUpperCase() + " SAVES" : "RECOVER SLOT " + (slot + 1);
    const imp = el("button", armed ? "armed" : "", otherArmed ? "ALL MODES?" : armed ? "IMPORT?" : label);
    imp.type = "button";
    imp.setAttribute("data-cr-act", slot == null ? "import" : "recover");
    imp.title = slot == null ? I18n.t("career.saves.restoreHint", null, "Restore the saved slots for this mode from a career backup.")
      : I18n.t("career.saves.recoverHint", null, "Restore an apex26 recovery file into this slot.");
    imp.onclick = (ev) => {
      if (writerRefused()) return;
      ev.stopPropagation();
      if (G.soundOn) GameAudio.uiTick();
      armedDelete = "";
      if (otherArmed && pendingImport) {
        runImport(pendingImport, true);
        return;
      }
      if (armedImport === id && pendingImport && pendingImport.focusFlavour === flavour) {
        runImport(pendingImport, false);
        return;
      }
      pickBackupFile((obj, err, text, filename) => {
        if (err === "too-large") { announce("IMPORT FAILED — TOO LARGE"); return; }
        if (!obj) { announce("IMPORT FAILED — BAD FILE"); return; }
        // A SAVES & DATA file (career, settings, garage or the apex26-save envelope) goes to its ONE LOAD FILE (#7933 m4).
        // A recovery file: the legacy one, or the broken-storage export's apex26-save envelope (kind "recovery", #8404).
        const recovery = obj.format === "apex26-recovery-v1" || (obj.format === "apex26-save" && obj.kind === "recovery");
        if (!recovery && SAVES_DATA_FORMATS.includes(obj.format)) { announce("USE LOAD FILE IN SAVES & DATA FOR THIS FILE"); return; }
        if (recovery && slot == null) { recoverOpen[flavour] = true; build(); announce("CHOOSE RECOVER SLOT FOR A RECOVERY FILE"); return; }
        if (!recovery && slot != null) { announce("USE RESTORE " + modeName.toUpperCase() + " SAVES FOR A CAREER BACKUP"); return; }
        const stage = (v) => {
          if (!v.ok) { announce(v.reason === "newer-version" ? "UPDATE REQUIRED — A NEWER VERSION OF THE GAME MADE THIS FILE; NOTHING CHANGED" : "IMPORT FAILED — " + String(v.reason || "error").toUpperCase()); return; }
          const skippedRows = v.skipped || [];
          if (recovery && !v.envelope) {
            announce("NOTHING RESTORED — SLOT SKIPPED (" + skippedRows.map((r) => skipWhy(r.reason).toUpperCase()).join(", ") + "); YOUR SAVE IS UNCHANGED");
            return;
          }
          pendingImport = { envelope: v.envelope || obj, focusFlavour: flavour, rawText: text, filename, revisions: expectedRevisions(),
            recovery, skippedRows, newer: [...skippedRows, ...(v.rejected || [])].some((r) => r.reason === "newer-version"), seasonRevision: recovery && GameStore.store.keyRevision ? GameStore.store.keyRevision("season") : null };
          armedImport = id;
          if (slot != null) recoverOpen[flavour] = true;   // the staged slot's chip reads HIDE RECOVER, and CANCEL keeps its row
          build();
        };
        if (!recovery) { stage(CareerBackup.validate(obj, text)); return; }
        // RECOVER SLOT reads through SaveFile (#7933 m3, LAZY_SAVES_DATA): a bad career row is skipped and named,
        // the file's standalone season still restores. Without the bundle, the strict adapter answers.
        const target = { flavour, i: slot };
        const plan = () => (typeof SaveFile !== "undefined" ? SaveFile.recovery(text || obj, target, text) : CareerBackup.recoveryEnvelope(obj, target, text));
        if (typeof SaveFile === "undefined" && typeof SettingsExport !== "undefined" && SettingsExport.ready) SettingsExport.ready().then(() => stage(plan()), () => stage(plan()));
        else stage(plan());
      });
    };
    card.appendChild(imp);
    if (armed && pendingImport) {
      const target = otherArmed ? (flavour === "driver" ? "myteam" : "driver") : flavour;
      const mode = target === "myteam" ? "My Team" : "Driver career";
      const preview = CareerBackup.preview(pendingImport.envelope, {
        flavours: [target], includeProgressExtras: !otherArmed,
      });
      const summary = (c, incoming) => {
        if (!c) return "Empty";
        const team = teamById(c.team);
        const identity = c.team === "custom" && (c.myTeamIdentity || (incoming && pendingImport.envelope.myTeam));
        const teamName = identity && identity.customTeam && identity.customTeam.name;
        const round = Number.isInteger(c.season && c.season.round) ? Math.max(0, c.season.round) : 0;
        return `${c.year | 0 || 2026} · ${teamName || (team ? team.name : c.team || "Team unspecified")} · ${round} rounds completed`;
      };
      if (pendingImport.filename) card.appendChild(el("div", "cr-note", `File: ${pendingImport.filename}`));
      card.appendChild(el("div", "cr-note", `Review restore — press ${otherArmed ? "ALL MODES?" : "IMPORT?"} to apply`));
      for (const row of preview.slots || []) {
        card.appendChild(el("div", "cr-note", `${mode} · Destination slot ${row.i + 1}`));
        card.appendChild(el("div", "cr-note", "Current: " + summary(row.current)));
        card.appendChild(el("div", "cr-note", "Backup: " + summary(row.incoming, true)));
      }
      for (const text of preview.extras || []) card.appendChild(el("div", "cr-note", text));
      for (const r of pendingImport.skippedRows || []) card.appendChild(el("div", "cr-note", `Skipped: this file's career (${skipWhy(r.reason)}); your save there is unchanged`));
      for (const r of preview.rejected || []) card.appendChild(el("div", "cr-note", `Skipped: ${r.slot ? r.slot.replace(/^(\w+):(\d)$/, (_, f, n) => (f === "myteam" ? "My Team" : "Driver career") + " slot " + (+n + 1)) : "file row " + (r.row + 1)} (${skipWhy(r.reason)}); your save there is unchanged`));
      card.appendChild(el("div", "cr-note", "Empty backup slots leave existing saves unchanged."));
      if (pendingImport.recovery) {
        if (pendingImport.envelope.season) {
          const current = GameStore.store.get("season", null), incoming = pendingImport.envelope.season;
          card.appendChild(el("div", "cr-note", `Standalone season: current ${current ? current.round | 0 : 0} rounds completed; recovery ${incoming.round | 0} rounds completed. Newer local progress is kept.`));
        }
        card.appendChild(el("div", "cr-note", `Recovery file targets this ${mode} slot only. Keep the original file until saving is confirmed.`));
        const cancel = el("button", "", "CANCEL IMPORT");
        cancel.type = "button"; cancel.setAttribute("data-cr-act", "import-cancel");
        cancel.onclick = (ev) => { ev.stopPropagation(); armedImport = ""; pendingImport = null; build(); };
        card.appendChild(cancel);
      }
    }
    if (slot == null) card.appendChild(recoverChip(flavour));   // after the mode's RESTORE (#14170 f36)
  }

  function recoverChip(flavour) {
    const on = recoverOpen[flavour];
    const chip = el("button", "sel-chip", on ? "HIDE RECOVER" : "RECOVER A SLOT");
    chip.type = "button"; chip.id = "cr-recover-" + flavour;
    chip.setAttribute("data-cr-act", "recover-open");
    const mode = flavour === "myteam" ? "myTeam" : "career";
    chip.setAttribute("aria-label", on
      ? (mode === "myTeam" ? I18n.t("career.saves.hideRecoverMyTeam", null, "Hide recover — My Team") : I18n.t("career.saves.hideRecoverCareer", null, "Hide recover — Driver career"))
      : (mode === "myTeam" ? I18n.t("career.saves.recoverMyTeam", null, "Recover a slot — My Team") : I18n.t("career.saves.recoverCareer", null, "Recover a slot — Driver career")));
    chip.setAttribute("aria-expanded", on ? "true" : "false");
    chip.onclick = (ev) => {
      ev.stopPropagation();
      if (G.soundOn) GameAudio.uiTick();
      recoverOpen[flavour] = !on;
      build();
      $("cr-recover-" + flavour)?.focus?.({ preventScroll: true });   // the rebuilt chip keeps the keyboard
    };
    return chip;
  }

  function modeColumn(pane, flavour) {
    const my = flavour === "myteam";
    pane.appendChild(head(my ? "MY TEAM" : "DRIVER CAREER"));
    pane.appendChild(el("div", "cr-note", my
      ? `Own the ${CareerGuide.customTeamOrdinal()} team and drive one of its two cars. You hire your `
        + "team-mate, pay their wages, and build the car both of you race."
      : "Sign for a team that will have you, hit what they ask of you, and earn a "
        + "better seat. You are paid; the car is somebody else's."));
    for (const s of Career.slots(flavour)) pane.appendChild(slotCard(s));
    appendImport(pane, flavour, null);

    const guide = el("button", "cr-card cr-record"), copy = CareerGuide.CARD[my ? "myteam" : "driver"];
    guide.id = my ? "cr-guide-myteam" : "cr-guide-driver";
    guide.setAttribute("data-cr-read", "");
    guide.append(el("span", "cr-record-line", copy.line), el("span", "cr-record-cta", copy.cta));
    guide.onclick = () => { if (G.soundOn) GameAudio.uiSelect(); openGuide(flavour); };
    pane.appendChild(guide);
  }

  // RATING · LICENCE chip beside the CAREER MODES title (#13892; it left the title
  // screen). DriverLicence is LAZY_CAREER: paint once its bundle lands, and only
  // while the modes state (its #cr-mode-switch) is still up.
  function paintLicence() {
    const paint = () => { if ($("cr-mode-switch") && typeof DriverLicence !== "undefined") DriverLicence.paintChip(document, $("cr-titlebar")); };
    paint();
    try { LazyBundles.live().ensureCareerBody().then(paint); } catch (_) { /* no bundle yet */ }
  }

  function buildSlotPanes() {
    const left = $("cr-left"), right = $("cr-right");
    left.textContent = ""; right.textContent = "";
    document.getElementById("cr-backup-span")?.remove();   // never two: the block is rebuilt below
    $("cr-title").textContent = I18n.t("career.modes.title", null, "CAREER MODES");
    const used = Career.usedCount();
    $("cr-sub").textContent = used
      ? used + (used === 1 ? " career saved" : " careers saved")
      : "Two ways to play a championship";
    delete $("cr-sub").dataset.team;
    $("cr-meters").textContent = "";

    const nav = el("div", "chip-row");
    nav.id = "cr-mode-switch";
    nav.setAttribute("role", "group");
    nav.setAttribute("aria-label", I18n.t("career.modes.title", null, "CAREER MODES"));
    for (const [mode, label] of [["driver", "DRIVER CAREER"], ["myteam", "MY TEAM"]]) {
      const button = el("button", "sel-chip" + (mode === pickerMode ? " active" : ""), label);
      button.type = "button";
      button.dataset.mode = mode;
      Dom.paintPressed(button, mode === pickerMode);
      button.setAttribute("aria-controls", mode === "driver" ? "cr-left" : "cr-right");
      button.onclick = () => {
        if (mode !== pickerMode) {
          pickerMode = mode;
          build();
          $("cr-mode-switch").querySelector('[data-mode="' + mode + '"]').focus({ preventScroll: true });
        }
        if ($("cr-inner").dataset.shape === "tall") $("cr-body").scrollTop = 0;
        else $(mode === "driver" ? "cr-left" : "cr-right").scrollIntoView({ block: "start" });
      };
      nav.appendChild(button);
    }
    $("cr-header").appendChild(nav);
    paintLicence();
    $("cr-inner").dataset.pickerMode = pickerMode;
    // One block, so css/career.css #cr-backup-span (the ruled-off column) has its element (#11118).
    const backup = el("div");
    backup.id = "cr-backup-span";
    modeColumn(left, "driver");
    modeColumn(right, "myteam");

    if (used && typeof CareerBackup !== "undefined") {
      backup.appendChild(exportAllButton());
      backup.appendChild(el("div", "cr-note", allSlotsNote(Career)));
    }
    // CAREER FILE: inject from SettingsExport so shellNodes does not grow.
    // buildSlotPanes clears both panes every open, so a fresh row each time.
    if (typeof SettingsExport !== "undefined" && SettingsExport.careerRow) {
      const row = SettingsExport.careerRow();
      if (row) {
        backup.appendChild(head("BACKUP"));
        backup.appendChild(el("div", "cr-note",
          "Save or restore every career slot as one JSON file. Settings and "
          + "garage builds are not included — use SAVES & DATA and GARAGE › TEAM for those."));
        backup.appendChild(row);
      }
    }
    if (backup.children.length) (pickerMode === "myteam" ? right : left).appendChild(backup);

    $("cr-go").hidden = true;
    $("cr-go").disabled = false;
    $("cr-garage").hidden = true;
  }

  // The guide's COPY — both documents and the two cards — is career-guide.js (#9277 m1); this builds its folds.
  // Each section is a fold (design pass #3): its heading is the summary and the
  // folds share a name, so one reads at a time and the guide opens as a list of
  // its own contents — 5 screens at 844x390 where the open document was 19.
  function guideSection(title, paras) {
    const fold = el("details", "cr-card");
    fold.setAttribute("name", "cg-fold");
    const sum = el("summary", "sel-label", title);
    sum.id = "cg-" + slug(title);
    const card = el("div", "cr-card cg-card");
    for (const p of paras) {
      if (Array.isArray(p)) card.appendChild(row(p[0], p[1]));
      else card.appendChild(el("p", "cg-p", p));
    }
    fold.append(sum, card);
    return fold;
  }

  function buildGuide(flavour) {
    const body = $("cg-body");
    body.textContent = "";
    const my = flavour === "myteam";
    $("cg-title").textContent = my ? I18n.t("career.guide.myTeam", null, "HOW MY TEAM WORKS") : I18n.t("career.guide.career", null, "HOW CAREER WORKS");
    for (const s of CareerGuide.sections(flavour)) body.appendChild(guideSection(s.title, s.paras));
    if (body.firstElementChild) body.firstElementChild.open = true;
    fillContents("cg-contents", body);
    ScrollFade.refresh();
  }
  function openGuide(flavour) {
    const c = Career.data();
    buildGuide(flavour || (c ? c.flavour : "driver"));
    Screens.go("career-guide");
  }
  function closeGuide() {
    if (typeof location !== "undefined" && [...($("career-guide")?.querySelectorAll("#cg-contents a") || [])]
      .some(link => link.getAttribute("href") === location.hash)) {
      history.replaceState(history.state, "", location.pathname + location.search);
      if (typeof AriaState !== "undefined") AriaState.sync();
    }
    Screens.go("career-guide", true);
  }

  // The NEW CAREER panes and the promise picker the offers sheet shares live in career-setup-ui.js (#7879 m3).
  const ambitionPicker = (cur, onPick) => CareerSetupUI.ambitionPicker(G, cur, onPick);
  function buildSetupPanes() { keep(buildSetupPanesNow); }
  function buildSetupPanesNow() {
    const left = $("cr-left"), right = $("cr-right");
    left.textContent = ""; right.textContent = "";
    CareerSetupUI.build({
      G, left, right, head, draft, fieldErr: () => draftFieldErr, rebuild: buildSetupPanes,
      freshTeamId: () => freshDraft().teamId, starterTeams, teamById, openGuide,
    });
    const myTeam = draft.flavour === "myteam";
    $("cr-title").textContent = myTeam ? I18n.t("career.new.myTeam", null, "NEW MY TEAM") : I18n.t("career.new.career", null, "NEW CAREER");
    $("cr-sub").textContent = "";
    delete $("cr-sub").dataset.team;
    $("cr-meters").textContent = "";
    $("cr-go").textContent = myTeam ? I18n.t("career.start.myTeam", null, "START MY TEAM") : I18n.t("career.start.career", null, "START CAREER");
    $("cr-go").hidden = false;
    $("cr-go").disabled = false;
    $("cr-garage").hidden = true;
  }

  function meter(label, value, cls) {
    const m = el("div", `cr-meter${cls ? ` ${cls}` : ""}`);
    m.append(el("span", "cr-meter-lbl", label), el("span", "cr-meter-val", value));
    return m;
  }

  function buildHubPanes() {
    const c = Career.data();
    const st = Career.state();
    const left = $("cr-left"), right = $("cr-right");
    left.textContent = ""; right.textContent = "";

    const team = teamById(c.team);
    $("cr-title").textContent = I18n.t("career.hub.title", {year: endOf() ? endOf().year : c.year}, "CAREER {year}");
    $("cr-sub").textContent = `${c.flavour === "myteam" ? "TEAM PRINCIPAL" : c.driver.code}`
      + ` · ${team ? team.name.toUpperCase() : String(c.team == null ? "" : c.team).toUpperCase()}`;
    // The team colour is a stripe, not ink: brand red as text read as an alert (design pass 2b).
    $("cr-sub").toggleAttribute("data-team", !!team);
    if (team) $("cr-sub").style.setProperty("--cr-team", G.cssCol(team.color2 || team.color));

    if (Career.conflicted()) {
      const warn = el("div", "cr-card");
      warn.appendChild(el("div", "cr-obj-line", "SAVE CONFLICT"));
      warn.appendChild(el("p", "cr-note",
        "This save is protected. Compare and download its JSON before reloading or adopting a calendar."));
      left.appendChild(warn);
    }

    const meters = $("cr-meters");
    meters.textContent = "";
    if (endOf()) { buildEndedHub(left); return; }
    meters.append(
      meter("BALANCE", Career.freeMoney() ? "UNLIMITED" : `${I18n.n(st.money)} cr`),
      meter("REPUTATION", `${Math.round(st.rep)} / 100`),
      meter("ROUND", `${Math.min(st.round + 1, st.rounds)} / ${st.rounds}`));

    // NEXT RACE lives on the LEFT. The foot is under this column, so the
    // UPCOMING list has to stay on the right or GO RACING clips it — but the
    // one card you act on this visit belongs with the brief, not under the
    // championship table. Hire / offers / season-done have no next round.
    let planningObjective = null, planningFactory = null;
    const midSeason = !st.hire && !st.offers && !Career.seasonDone();
    if (midSeason) {
      left.appendChild(head("NEXT RACE"));
      const cal = Career.calendar ? Career.calendar() : Tracks.SEASON;
      const t = cal[c.season.round];
      const nr = typeof CareerExperience !== "undefined" ? CareerExperience.raceBrief(G, c, st, team)
        : el("div", "cr-card cr-nextrace");
      nr.id = "cr-nextrace";
      if (typeof CareerExperience === "undefined") nr.append(
        el("div", "cr-nr-round", `ROUND ${c.season.round + 1}`),
        el("div", "cr-nr-name", t ? t.name : "—"),
        el("div", "cr-nr-country", t && t.country ? t.country : ""));
      left.appendChild(nr);
    }

    if (!Career.seasonDone()) {
      const obj = Career.objective();
      left.appendChild(head("THIS ROUND"));
      const objCard = el("div", "cr-card cr-objective");
      objCard.id = "cr-objective-choices";
      objCard.tabIndex = -1;
      // CHANGE OBJECTIVE (experience.js raceBrief) focuses this card: give it a name (#14164).
      objCard.setAttribute("role", "group");
      objCard.setAttribute("aria-label", I18n.t("career.hub.objectiveGroup", null, "Round objective"));
      planningObjective = objCard;
      // THE BRIEF IS A CHOICE. Three, drawn from the seed, one of them the kind
      // a single dealt brief would be — so this is a decision (take the points brief in a
      // bad car, gamble the finish brief when it is quick) rather than an
      // instruction. Once quali or a sprint has run the pick is locked, because
      // some of these briefs measure things the weekend has already decided; the
      // card then shows the chosen line alone.
      const choices = Career.objectiveChoices(c.season.round);
      const picked = Career.objectivePick(c.season.round);
      if (Career.objectiveLocked() || choices.length < 2) {
        objCard.append(el("div", "cr-obj-line", Career.objectiveLabel(obj)));
      } else {
        for (let i = 0; i < choices.length; i++) {
          const b = el("button", `cr-obj-pick${i === picked ? " on" : ""}`,
            Career.objectiveLabel(choices[i]));
          b.type = "button";
          b.setAttribute("aria-pressed", i === picked ? "true" : "false");
          b.onclick = () => {
            if (!Career.chooseObjective(i)) { saveRefused(); return; }
            if (G.soundOn) GameAudio.uiTick();
            build();
          };
          objCard.appendChild(b);
        }
      }
      if (st.era) {
        objCard.append(row("Regulations", st.era.cats.length
          ? `${st.era.name} · ${st.era.left} ${st.era.left === 1 ? "season" : "seasons"} left`
          : `${st.era.name} · ${st.era.left} to the first rule change`));
      }
      if (c.deal) {
        // MY TEAM keeps a bare row: rollover() resolves the goal
        // only for a driver career, because an owner has nobody to promise to.
        const promised = c.flavour !== "myteam";
        // The LABEL comes from the goal's own kind — a contract can promise a
        // championship position, a constructors' finish or beating the other
        // side of the garage, and the hub must not assume the first.
        objCard.append(row("Season goal", Career.goalLabel(c.deal.goal)
          + (promised ? ` · ${Career.AMBITION[Career.ambitionOf(c.deal)].name}` : "")));
        if (promised) {
          const now = Career.goalNow(c.deal.goal);
          const on = Career.goalOnTrack(c.deal.goal);
          if (now) objCard.append(row("Where you stand",
            now + (on == null ? "" : on ? " — on target" : " — short of it")));
        }
      }
      objCard.append(row("If you hit it", `+${Career.OBJ_BONUS} cr · +${Career.OBJ_REP} REP`));
      left.appendChild(objCard);
    }

    const brief = winterBriefing(c);   // MY TEAM has no offers, so the hub needs this door (#14943)
    if (brief) {
      left.appendChild(head("WINTER"));
      const winterBtn = el("button", "cr-card cr-record");
      winterBtn.id = "cr-winter-sheet";
      winterBtn.type = "button";
      winterBtn.append(
        el("span", "cr-record-line", "REGULATION CHANGE · " + brief.era.name),
        el("span", "cr-record-cta", "OPEN BRIEFING"));
      winterBtn.onclick = () => { if (G.soundOn) GameAudio.uiSelect(); openOffers(); };
      left.appendChild(winterBtn);
    }

    if (st.sponsor) {
      const sp = st.sponsor;
      left.appendChild(head("SPONSOR"));
      const card = el("div", "cr-card");
      card.appendChild(el("div", "cr-obj-line", sp.label));
      card.appendChild(row("Progress", `${sp.done} / ${sp.need}${sp.met ? "  ·  MET" : ""}`));
      card.appendChild(row("Rounds left", sp.roundsLeft === 0 ? "this one" : String(sp.roundsLeft)));
      card.appendChild(row("Pays", `${I18n.n(sp.pay)} cr`));
      left.appendChild(card);
    }

    left.appendChild(head("CONTRACT"));
    if (c.deal) {
      const card = el("div", "cr-card");
      // An OWNER has no salary and no contract clock (rollover() never runs
      // MY TEAM's down): say how the team is paid instead of "Seasons left 1" forever.
      if (c.flavour === "myteam") card.append(
        row("Team", team ? team.name : c.deal.team),
        row("Paid by", "prize money (both cars) + sponsor"));
      else card.append(
        row("Team", team ? team.name : c.deal.team),
        row("Seasons left", String(c.deal.left)),
        row("Salary", `${I18n.n(c.deal.salary)} cr / round`),
        row("Points bonus", `${I18n.n(c.deal.bonusPt)} cr / point`));
      left.appendChild(card);
    }

    const paddock = Career.paddock ? Career.paddock() : null;
    if (paddock) {
      left.appendChild(head("PADDOCK"));
      const news = el("div", "cr-card");
      news.id = "cr-paddock";
      for (const r of paddock.rumours) news.appendChild(el("p", "cr-note", r.text));
      for (const m of paddock.moves) news.appendChild(row("Seat move",
        (m.name || m.code) + " · " + (m.fromName || m.from) + " → " + (m.toName || m.to)));
      if (paddock.era) news.appendChild(row("Regulations", paddock.era.cats.length
        ? paddock.era.name + " · " + paddock.era.left + (paddock.era.left === 1 ? " season left" : " seasons left")
        : paddock.era.name + " · " + paddock.era.left + " to the first rule change"));
      if (paddock.sponsor) news.appendChild(row("Sponsor window",
        paddock.sponsor.label + (paddock.sponsor.met ? " · MET" : " · MISSED")));
      if (paddock.talks) news.appendChild(row("Your call", paddock.talks.choice === "loyal"
        ? "Staying loyal this winter"
        : "Talks open with " + ((Teams.byId(paddock.talks.teamId) || {}).name || paddock.talks.teamId)));
      else if (paddock.canChoose) {
        const loyal = el("button", "cr-obj-pick", "STAY LOYAL");
        loyal.type = "button";
        loyal.onclick = () => {
          if (!Career.chooseTalks("loyal")) { saveRefused(); return; }
          if (G.soundOn) GameAudio.uiTick();
          build();
        };
        news.appendChild(loyal);
        for (const t of paddock.interested) {
          const b = el("button", "cr-obj-pick", "OPEN TALKS · " + String(t.teamName || t.teamId).toUpperCase());
          b.type = "button";
          b.onclick = () => {
            if (!Career.chooseTalks("open", t.teamId)) { saveRefused(); return; }
            if (G.soundOn) GameAudio.uiTick();
            build();
          };
          news.appendChild(b);
        }
      }
      left.appendChild(news);
    }

    left.appendChild(head("THE CAR"));
    const carCard = el("div", "cr-card");
    const fittedCost = Parts.getCost(c.fitted, team);
    carCard.append(
      row("Parts owned", ((n) => `${n.owned} of ${n.total}`)(Career.partsCount())),
      row("Fitted", `${I18n.n(fittedCost)} / ${I18n.n(Career.budget())} cr`),
      row("Development", devLabel(c.tdev[c.team] || 0)),
      // The facility is the one upgrade that never runs out, so it belongs with
      // the car rather than in the economy: it is what late money buys.
      row("Facility", `${st.facility} / ${Career.FACILITY_MAX}`
        + (st.facilityDiscount ? `  (−${Math.round(st.facilityDiscount * 100)}% research)` : "")),
      row("Retirements", `${st.dnfs} this season`));
    left.appendChild(carCard);

    // MY TEAM runs a wage bill on top of the car. Shown as its own card because it
    // is a different budget: salaries come off the BALANCE, never off the fitted
    // cap, so a fast team-mate costs you upgrades rather than legality.
    if (c.flavour === "myteam") {
      left.appendChild(head("THE TEAM"));
      const teamCard = el("div", "cr-card");
      teamCard.appendChild(row("Car 1", c.driver.name + " (you)"));
      if (!c.roster?.length) teamCard.appendChild(row("Car 2", "Empty"));
      for (const d of c.roster || []) {
        const pending = d.pending;
        if (pending && pending.kind === "left") {
          teamCard.appendChild(row("Car 2", "Empty"));
          continue;
        }
        const wage = pending && pending.kind === "renew" ? pending.ask : d.salary;
        teamCard.appendChild(row("Car 2", d.name));
        teamCard.appendChild(row("Salary", I18n.n(wage) + " cr / round"));
        teamCard.appendChild(row("Contract", d.left + (d.left === 1 ? " season" : " seasons")));
      }
      left.appendChild(teamCard);
    }

    left.appendChild(head("CAREER RECORD"));
    const rec = careerTotals();
    const recBtn = el("button", "cr-card cr-record");
    recBtn.id = "cr-history";
    recBtn.setAttribute("data-cr-read", "");
    recBtn.append(
      el("span", "cr-record-line",
        rec.seasons + (rec.seasons === 1 ? " season" : " seasons")
        + " · " + rec.wins + (rec.wins === 1 ? " win" : " wins")
        + " · " + rec.podiums + (rec.podiums === 1 ? " podium" : " podiums")
        + (rec.titles ? " · " + rec.titles + (rec.titles === 1 ? " title" : " titles") : "")),
      el("span", "cr-record-cta", "SEASON BY SEASON"));
    recBtn.onclick = () => { if (G.soundOn) GameAudio.uiSelect(); openHistory(); };
    left.appendChild(recBtn);

    const used = Career.usedCount();
    const slotBtn = el("button", "cr-card cr-record");
    slotBtn.id = "cr-slots";
    slotBtn.append(
      el("span", "cr-record-line",
        (c.flavour === "myteam" ? "MY TEAM" : "Driver career") + " · slot "
        + (Career.slot().i + 1) + " of " + Career.SLOTS
        + " · " + used + (used === 1 ? " career saved" : " careers saved")),
      el("span", "cr-record-cta", "CAREER MODES"));
    slotBtn.onclick = () => { if (G.soundOn) GameAudio.uiSelect(); openSlots("hub"); };
    left.appendChild(slotBtn);
    left.appendChild(retireButton());

    // A disabled door says WHY. A greyed upgrade card with no reason on it is
    // a dead end — the balance is a header away, and a title alone never
    // shows on touch — so the shortfall rides on the affordance line
    // (.cr-record-cta wraps; it carries no nowrap, so it cannot truncate).
    const shortBy = (cost) => (Career.freeMoney() ? 0 : Math.max(0, cost - st.money));
    const price = (cost) => (Career.freeMoney() ? "FREE" : I18n.n(cost) + " cr");
    const shortNote = (n) => (n > 0 ? "  ·  SHORT " + I18n.n(n) + " cr" : "");
    // Refused (save conflict, storage full): announce, reject, and repaint so SAVE CONFLICT shows (#5575, #14947).
    const refuseUpgrade = () => { saveRefused(); if (G.soundOn) GameAudio.uiReject(); build(); };
    if (st.facilityCost != null) {
      const fac = el("button", "cr-card cr-record");
      fac.id = "cr-facility";
      planningFactory = fac;
      const fShort = shortBy(st.facilityCost);
      fac.disabled = fShort > 0;
      if (fShort > 0) fac.title = I18n.t("career.creditsShort", { n: I18n.n(fShort) }, "Needs {n} cr more than you have");
      fac.append(
        el("span", "cr-record-line", "Upgrade the factory · " + price(st.facilityCost)),
        el("span", "cr-record-cta", "COST " + price(st.facilityCost) + "  ·  LEVEL " + st.facility + " → " + (st.facility + 1)
          + "  ·  −" + Math.round((st.facilityDiscount + Career.FACILITY_DISCOUNT) * 100) + "% RESEARCH" + shortNote(fShort)));
      fac.onclick = () => {
        if (!Career.upgradeFacility()) { refuseUpgrade(); return; }
        if (G.soundOn) GameAudio.uiSelect();
        build();
      };
      left.appendChild(fac);
    }

    if (st.budgetCost != null) {
      const cap = el("button", "cr-card cr-record");
      cap.id = "cr-budget";
      const bShort = shortBy(st.budgetCost);
      cap.disabled = bShort > 0;
      if (bShort > 0) cap.title = I18n.t("career.creditsShort", { n: I18n.n(bShort) }, "Needs {n} cr more than you have");
      cap.append(
        el("span", "cr-record-line", "Raise the fitted cap · " + price(st.budgetCost)),
        el("span", "cr-record-cta", "COST " + price(st.budgetCost) + "  ·  LEVEL " + st.budgetLvl + " → " + (st.budgetLvl + 1)
          + "  ·  CAP " + I18n.n(st.budget) + " → " + I18n.n(st.budgetNext) + " cr" + shortNote(bShort)));
      cap.onclick = () => {
        if (!Career.upgradeBudget()) { refuseUpgrade(); return; }
        if (G.soundOn) GameAudio.uiSelect();
        build();
      };
      left.appendChild(cap);
    }

    // EXTRA FUNDS is a practice cheat, not a season decision — native
    // <details> keeps #cr-grant / #cr-freemoney in the tree (career.spec
    // clicks them) without another always-open card on the left. The
    // summary reuses .sel-label so it reads as the same heading it replaced.
    const funds = el("details", "cr-card");
    funds.id = "cr-funds";
    // +CR / UNLIMITED rebuild the pane; the fold they sit in must come back open (#5065).
    funds.open = fundsOpen; fundsOpen = false;
    funds.appendChild(el("summary", "sel-label", "EXTRA FUNDS"));
    const unlimited = Career.freeMoney();
    funds.appendChild(el("div", "cg-p",
      "Off by default. Money stops being the constraint; the cap on what you may "
      + "fit at once does not move, so the car is still a choice."));
    const cheatRow = el("div", "cr-cheats");
    const grantBtn = el("button", "sel-chip", "+" + I18n.n(Career.GRANT) + " CR");
    grantBtn.id = "cr-grant";
    grantBtn.onclick = () => {
      if (Career.grant(Career.GRANT) == null) { saveRefused(); return; }
      if (G.soundOn) GameAudio.uiSelect();
      fundsOpen = true; build();
    };
    const freeBtn = el("button", "sel-chip" + (unlimited ? " active" : ""),
      unlimited ? "UNLIMITED · ON" : "UNLIMITED · OFF");
    freeBtn.id = "cr-freemoney";
    freeBtn.setAttribute("aria-pressed", unlimited ? "true" : "false");
    freeBtn.onclick = () => {
      Career.freeMoney(!Career.freeMoney());
      if (G.soundOn) GameAudio.uiTick();
      fundsOpen = true; build();
    };
    cheatRow.append(grantBtn, freeBtn);
    funds.appendChild(cheatRow);
    left.appendChild(funds);

    const guideBtn = el("button", "cr-card cr-record");
    guideBtn.id = "cr-guide";
    guideBtn.setAttribute("data-cr-read", "");
    // One copy for every door into the guide: the modes-screen card, this button and setup (#12467 D1).
    const guideCopy = CareerGuide.CARD[c.flavour === "myteam" ? "myteam" : "driver"];
    guideBtn.append(el("span", "cr-record-line", guideCopy.line), el("span", "cr-record-cta", guideCopy.cta));
    guideBtn.onclick = () => { if (G.soundOn) GameAudio.uiSelect(); openGuide(c.flavour); };
    left.appendChild(guideBtn);

    if (st.hire) {
      const h = st.hire;
      const custom = teamById("custom");
      // Asked with the team's tier, as the race and NEW CAREER ask (career-setup-ui.js).
      // `dev`: the sitting driver's winters, which a new signing starts without (Career.hireDriver).
      const ratingLine = (code, dev) => {
        const r = DriverRatings.get(code, custom ? custom.tier : 2, dev);
        return el("span", "cr-seat-who", I18n.t("career.hire.rating", {pace: r.pace, craft: r.craft}, "PACE {pace} · CRAFT {craft}"));
      };
      const hireHeading = head(!h.name ? "YOUR SECOND SEAT IS EMPTY" : h.kind === "left" ? "YOUR DRIVER HAS GONE" : "YOUR DRIVER IS OUT OF CONTRACT");
      hireHeading.id = "cr-hire-heading";
      hireHeading.tabIndex = -1;
      right.appendChild(hireHeading);
      right.appendChild(el("div", "cr-note", !h.name ? "Nobody is signed for car 2. The market is below."
        : h.kind === "left"
        ? h.name + " had a season good enough that somebody else came for them. "
          + "The seat is empty — the market is below."
        : h.name + " will re-sign for " + I18n.n(h.ask) + " cr a round"
          + (h.ask > h.salary ? ", up from " + I18n.n(h.salary)
            : h.ask < h.salary ? ", down from " + I18n.n(h.salary) : "")
          + ". Take it, or let them go and sign somebody else."));

      if (h.kind === "renew") {
        const keep = el("button", "cr-card cr-record");
        keep.id = "cr-rehire";
        keep.append(
          el("span", "cr-record-line", "Keep " + h.name + " · " + I18n.n(h.ask) + " cr / round"),
          ratingLine(h.code, Career.devFor?.(c.team, 1)),
          el("span", "cr-record-cta", "RE-SIGN"));
        if (typeof CareerPlanningUI !== "undefined") CareerPlanningUI.cashNote(keep, 0, h.ask);
        keep.onclick = () => {
          if (!Career.renewHire(1)) { saveRefused(); return; }
          if (G.soundOn) GameAudio.uiSelect();
          build();
        };
        right.appendChild(keep);
      }

      right.appendChild(head(h.kind === "left" ? "THE MARKET" : "OR SIGN SOMEBODY ELSE"));
      const seats = el("div", "cr-seats");
      for (const a2 of Career.freeAgents()) {
        if (a2.code === h.code) continue;   // renew through the offer; a poached driver has left
        const b2 = el("button", "cr-seat");
        b2.append(el("span", "cr-seat-role", a2.name),
          ratingLine(a2.code),
          el("span", "cr-seat-who", I18n.n(a2.ask) + " cr / round"));
        if (typeof CareerPlanningUI !== "undefined") CareerPlanningUI.cashNote(b2, 0, a2.ask);
        b2.onclick = () => {
          if (!Career.hireDriver(a2.code, 1)) { saveRefused(); return; }
          if (G.soundOn) GameAudio.uiSelect();
          build();
        };
        seats.appendChild(b2);
      }
      right.appendChild(seats);
    } else if (st.offers) {
      right.appendChild(head("A SEAT TO SIGN"));
      right.appendChild(el("div", "cr-note", "The " + c.year + " season cannot start until you " +
        "have somewhere to drive it. " + st.offers + (st.offers === 1 ? " offer is" : " offers are") +
        " on the table."));
    } else if (Career.seasonDone()) {
      right.appendChild(head("SEASON COMPLETE"));
      right.appendChild(el("div", "cr-note", "All " + st.rounds + " rounds are done. " +
        "Close out the year to see where you finished."));
    } else {
      const upcoming = [];
      const cal = Career.calendar ? Career.calendar() : Tracks.SEASON;
      for (let i = c.season.round + 1; i < Math.min(c.season.round + 5, cal.length); i++)
        upcoming.push({ n: i + 1, t: cal[i] });
      if (upcoming.length) {
        right.appendChild(head("UPCOMING"));
        for (const u of upcoming) {
          const r = el("div", "season-upcoming-row");
          r.append(el("span", "sur-rnd", "R" + u.n), el("span", "sur-name", u.t.name),
            el("span", "sur-country", u.t.country || ""));
          right.appendChild(r);
        }
      }
    }

    // Championship snapshot — only once there is something to show.
    // Points, then countback (SeasonCal.rank) — the same order the standings
    // sheet and Career.driverStandings() show; a points-only sort broke ties by
    // insertion order and could name a different leader here.
    // The top five, plus the player's own row at its real rank when they sit
    // lower: a P8 driver must still find themselves on the card (#11821 H1).
    const isYouId = (driverId) => driverId.split(":")[0] === c.team && (driverId.split(":")[1] | 0) === c.seat;
    const ranked = Object.entries(c.season.pts).sort((a, b) => SeasonCal.rank(c.season, a[0], b[0]))
      .map((e, i) => [e[0], e[1], i + 1]);
    const entries = ranked.slice(0, 5);
    const mine = ranked.find((e) => isYouId(e[0]));
    if (mine && mine[2] > 5) entries.push(mine);
    if (entries.length) {
      right.appendChild(head("CHAMPIONSHIP"));
      entries.forEach(([driverId, pts, pos]) => {
        const teamId = driverId.split(":")[0];
        const dTeam = teamById(teamId);
        const isYou = isYouId(driverId);
        const r = el("div", "res-row" + (isYou ? " you" : ""));
        const sw = el("span", "res-swatch");
        sw.style.background = G.cssCol(dTeam ? dTeam.color : [0.5, 0.5, 0.5]);
        r.append(el("span", "res-pos", String(pos)), sw,
          el("span", "res-name", c.season.driverCodes[driverId] || driverId),
          el("span", "res-pts", pts + " pts"));
        right.appendChild(r);
      });
    }

    // Market ladder sits with the championship, not under the car — it is
    // "who talks to you this winter", not a left-column economy card.
    if (c.flavour !== "myteam") {
      right.appendChild(head("WHO WOULD SIGN YOU"));
      const mv = Math.round(Career.marketValue(Career.driverStandings()));
      const ladder = el("div", "cr-card");
      ladder.id = "cr-ladder";
      ladder.appendChild(row("Your market value", mv + " / 100"));
      // One row per tier, best first, so the climb reads top-down.
      const TIERS = [[0, "Front runners"], [1, "Title contenders"],
                     [2, "Upper midfield"], [3, "Midfield"], [4, "The back"]];
      for (const [tier, label] of TIERS) {
        const bar = Career.offerBar(tier);
        const openSeat = mv >= bar;
        const r = el("div", "cr-ladder" + (openSeat ? " open" : ""));
        const names = Teams.LIST.filter((t) => Teams.isReal(t) && t.tier === tier)
          .map((t) => t.short || t.name).join(" · ");
        r.append(
          el("span", "cr-ladder-k", label),
          el("span", "cr-ladder-teams", names),
          el("span", "cr-ladder-v", openSeat ? "OPEN" : "needs " + bar));
        ladder.appendChild(r);
      }
      right.appendChild(ladder);
    }

    $("cr-go").textContent = st.hire ? I18n.t("career.go.reviewDrivers", null, "REVIEW DRIVERS")
      : st.offers ? I18n.t("career.go.reviewOffers", null, "REVIEW CONTRACT OFFERS")
      : Career.seasonDone() ? I18n.t("career.go.reviewSeason", null, "REVIEW SEASON") : I18n.t("career.go.race", null, "GO RACING");
    $("cr-go").hidden = false;
    if (typeof CareerPlanningUI !== "undefined") CareerPlanningUI.append({ left, objective: planningObjective, factory: planningFactory, rebuild: build, onReload: () => G.openCareer(), el, row, saveRefused });
    $("cr-go").disabled = Career.conflicted();
    $("cr-garage").hidden = false;
    if (typeof CareerExperience !== "undefined") CareerExperience.mount(G, c, st, team);
  }

  // THE END OF A CAREER (#10581): 5 seasons, or RETIRE. Two taps, like DELETE:
  // the first arms, the second seals the slot read-only.
  let armedRetire = false;
  function retireButton() {
    const b = el("button", "cr-card cr-record" + (armedRetire ? " armed" : ""));
    b.id = "cr-retire";
    const left = Career.state().seasonsLeft;
    b.append(
      el("span", "cr-record-line", left > 1 ? `${left} seasons left before the career ends`
        : "This is the final season of the career"),
      el("span", "cr-record-cta", armedRetire ? (Dom.isDesktop() ? "RETIRE? PRESS AGAIN — THE SLOT BECOMES READ-ONLY" : "RETIRE? TAP AGAIN — THE SLOT BECOMES READ-ONLY") : "RETIRE"));
    b.onclick = () => {
      if (writerRefused()) return;
      if (!armedRetire) { armedRetire = true; if (G.soundOn) GameAudio.uiTick(); build(); $("cr-retire")?.focus(); return; }
      armedRetire = false;
      if (!Career.retire()) { saveRefused(); build(); return; }
      if (G.soundOn) GameAudio.uiSelect();
      build();
      openHistory();
    };
    return b;
  }
  function buildEndedHub(left) {
    armedRetire = false;
    const end = endOf();
    const card = el("div", "cr-card");
    card.id = "cr-ended";
    card.append(el("div", "cr-obj-line", end.reason === "retired"
        ? `RETIRED IN ${end.year}` : `CAREER COMPLETE · ${Career.CAREER_SEASONS} SEASONS`),
      el("p", "cr-note", "This career is over and its slot is read-only. Read the summary, "
        + "or start a new career from CAREER MODES."));
    left.appendChild(card);
    const modes = el("button", "cr-card cr-record");
    modes.id = "cr-slots";
    modes.append(el("span", "cr-record-cta", "CAREER MODES"));
    modes.onclick = () => { if (G.soundOn) GameAudio.uiSelect(); openSlots("hub"); };
    left.appendChild(modes);
    $("cr-go").textContent = I18n.t("career.go.summary", null, "CAREER SUMMARY");
    $("cr-go").hidden = false;
    $("cr-go").disabled = false;
    $("cr-garage").hidden = true;
  }

  function showOfferPreview(index) {
    const preview = Career.offerPreview(index); if (!preview) return;
    const body = $("co-body"); body.textContent = "";
    body.appendChild(head(preview.moving ? "COMPARE YOUR MOVE" : "COMPARE YOUR RENEWAL"));
    const card = el("div", "cr-card");
    card.append(row("Team", preview.teamName), row("Teammate", preview.teammate ? preview.teammate.name + " · " + preview.teammate.code : "No second seat"),
      row("Term", preview.deal.years + " seasons"), row("Salary / point bonus", I18n.n(preview.deal.salary) + " / " + I18n.n(preview.deal.bonusPt) + " cr"),
      row("Goal", Career.goalLabel(preview.deal.goal)), row("Fitted budget cap", I18n.n(preview.currentCap) + " → " + I18n.n(preview.cap) + " cr"),
      row("Retained credits / facility", I18n.n(preview.retained.money) + " cr / level " + preview.retained.facility));
    card.appendChild(el("p", "cg-p", "Your personal driver development is retained. " + (preview.moving ? "The destination works build replaces your researched and fitted parts." : "Your researched and fitted parts are retained.")));
    // An option id is only unique inside its category ("sport" is brakes AND suspension, #8399): scope the lookup.
    const catOf = (catId) => Parts.CATALOG.find((c) => c.id === catId);
    const label = (catId, id) => { const cat = catOf(catId); const opt = cat && cat.options.find((o) => o.id === id); return opt ? Parts.optLabel(cat.id, opt) : id; };
    // lostResearch holds ownership keys (Parts.ownId: own || id), unique across the catalog.
    const ownLabel = (key) => { for (const cat of Parts.CATALOG) { const opt = cat.options.find((o) => (o.own || o.id) === key); if (opt) return Parts.optLabel(cat.id, opt); } return key; };
    for (const [cat, id] of Object.entries(preview.resolvedFitted)) {
      const c = catOf(cat);
      card.appendChild(row(c ? Parts.catLabel(c) : cat, label(cat, preview.currentFitted[cat]) + " → " + label(cat, id)));
      if (preview.fitted[cat] !== id) card.appendChild(el("p", "cg-p", "Works research retained: " + label(cat, preview.fitted[cat]) + "; current regulations substitute " + label(cat, id) + " on the car."));
    }
    if (preview.lostResearch.length) card.appendChild(el("p", "cg-p", "Research relinquished: " + preview.lostResearch.map(ownLabel).join(", ")));
    // The foot never scrolls: SIGN stands there beside BACK, in view as the preview opens (#15766).
    const sign = el("button", "bigbtn", "SIGN CONTRACT"); sign.type = "button";
    const status = el("p", "cg-p"); status.setAttribute("role", "status");
    sign.onclick = () => { if (Career.acceptOffer(index, preview)) { closeOffers(); G.openCareer(); return; }
      if (saveRefused()) { status.textContent = I18n.t("career.offer.notSaved", null, "Not saved — the contract is unsigned. Try again."); body.scrollTop = 0; return; }
      status.textContent = I18n.t("career.offer.changed", null, "The offer changed. Go back and compare it again."); sign.disabled = true; body.scrollTop = 0; };
    body.append(status, card);   // above the parts list, so a refusal is read without scrolling
    dropSign(); signBtn = sign; $("co-back").parentNode.appendChild(sign);
    previewing = index; $("co-back").textContent = I18n.t("career.back", null, "BACK");
    body.scrollTop = 0; $("co-back").focus({ preventScroll: true });
  }
  function dropSign() { signBtn?.remove(); signBtn = null; }
  // The preview is a step INSIDE the sheet: BACK and Escape (data-esc-close
  // clicks #co-back) return to the list with focus on the offer just compared;
  // only the list's DECIDE LATER closes the sheet (#5073).
  function backToOffers() {
    const i = previewing;
    buildOffers();
    const rows = $("co-body").querySelectorAll(".co-offer");
    const t = rows[i] || rows[0] || $("co-back");
    if (t) t.focus({ preventScroll: true });
  }

  // Before winter there is no archive entry for this year. Read the finished
  // standings directly and keep offers, promises and winter effects out of review.
  function reviewSeason(c) {
    const body = $("co-body"), year = c.year;
    body.textContent = "";
    previewing = -1; dropSign();
    $("co-title").textContent = I18n.t("career.season.review", { year }, "{year} SEASON REVIEW");
    $("co-back").textContent = I18n.t("career.back", null, "BACK");
    const driver = Career.driverStandings().find(r => r.id === GameStore.seasonDriverId(c.team, c.seat));
    const team = Career.teamStandings().find(r => r.id === c.team);
    const finish = r => r ? "P" + r.pos + " · " + r.pts + " pts" : "—";
    const card = el("div", "cr-card");
    card.append(row("You finished", finish(driver)), row("Constructors", finish(team)),
      row("Wins / podiums", c.results.filter(r => r.p === 1).length + " / " + c.results.filter(r => r.p > 0 && r.p <= 3).length));
    const final = Career.seasonsLeft() <= 1;
    const begin = el("button", "sel-edit", final
      ? I18n.t("career.season.finishCareer", null, "FINISH CAREER")
      : I18n.t("career.season.beginNext", null, "BEGIN NEXT SEASON"));
    begin.type = "button";
    const status = el("p", "cg-p");
    status.setAttribute("role", "status");
    begin.onclick = () => {
      if ($("career-offers").hidden || Career.data() !== c || c.year !== year || c.offers?.length ||
          Career.hirePending() || !Career.seasonDone() || writerRefused()) {
        status.textContent = I18n.t("career.season.unavailable", null,
          "Season unavailable. Go back and check your save.");
        return;
      }
      if (!Career.rollover()) {
        saveRefused();
        status.textContent = I18n.t("career.season.notAdvanced", null,
          "Season not advanced. Go back and check your save.");
        return;
      }
      // NEXT left the circuit at the finale. Only a committed winter can move it.
      closeOffers();
      G.trackIdx = Career.trackIndex();
      build();
      if (endOf()) openHistory(); else openOffers();
    };
    body.append(card, el("p", "cr-note", final
      ? I18n.t("career.season.archiveFinal", null, "Archive this final season and make the career read-only.")
      : I18n.t("career.season.archiveNext", { year: year + 1 }, "Archive this season and start {year}.")), begin, status);
    Screens.go("career-offers");
    $("co-back").focus({ preventScroll: true });
  }

  function buildOffers() {
    const c = Career.data();
    const body = $("co-body");
    body.textContent = "";
    previewing = -1; dropSign();
    const hasOffers = !!c.offers?.length;
    $("co-back").textContent = hasOffers ? I18n.t("career.offers.later", null, "DECIDE LATER") : I18n.t("career.review.done", null, "DONE");
    const past = c.history[c.history.length - 1];
    $("co-title").textContent = past ? I18n.t("career.season.review", {year: past.year}, "{year} SEASON REVIEW") : I18n.t("career.go.reviewSeason", null, "REVIEW SEASON");

    if (past) {
      // The team's earlier place, only for its two just-finished seasons in a row.
      const prev = c.history[c.history.length - 2];
      const comparable = hasOffers && prev && c.team && prev.team === c.team && past.team === c.team &&
        past.year === c.year - 1 && prev.year === past.year - 1 &&
        [prev.cPos, past.cPos].every((p) => Number.isInteger(p) && p > 0);
      body.appendChild(el("p", "cr-note", "Drivers P" + past.pos + " · Constructors P" + past.cPos +
        (comparable ? " (P" + prev.cPos + " in " + prev.year + ")" : "")));
    }

    if (hasOffers) {
      body.appendChild(head("CHOOSE YOUR " + c.year + " CONTRACT"));
      body.appendChild(el("div", "cr-note",
        "Pick a seat for " + c.year + ". Moving team means starting the car over from " +
        "that team's works build — you do not take your parts with you."));
    }

    (c.offers || []).forEach((o, i) => {
      const t = teamById(o.teamId);
      const staying = o.teamId === c.team;
      const b = el("button", "co-offer" + (staying ? " staying" : ""));
      const sw = el("span", "co-offer-sw");
      sw.style.background = G.cssCol(t ? t.color : [0.5, 0.5, 0.5]);
      sw.style.borderColor = G.cssCol(t ? (t.color2 || t.color) : [0.5, 0.5, 0.5]);
      b.append(sw,
        el("span", "co-offer-team", t ? t.name : o.teamId),
        el("span", "co-offer-tag", staying ? "REVIEW RENEWAL" : "REVIEW MOVE"),
        el("span", "co-offer-terms",
          o.years + (o.years === 1 ? " season" : " seasons") + " · " +
          I18n.n(o.salary) + " cr / round"),
        el("span", "co-offer-terms", Career.goalLabel(o.goal)));
      b.onclick = () => {
        if (G.soundOn) GameAudio.uiSelect();
        showOfferPreview(i);
      };
      body.appendChild(b);
    });

    const st = Career.state(), stEra = st && st.era;
    const era = stEra;   // the state copy: non-null only once Regulations has loaded
    const brief = era && Regulations.briefing({ career: c, era,
      seasonsElapsed: Career.seasonsElapsed(), teams: Teams.LIST.filter((t) => Teams.isReal(t) || t.id === c.team) });
    if (brief) {   // #13578: the winter that enters a restricted era, until round 1 is raced
      body.appendChild(head("REGULATION CHANGE · " + brief.era.name));
      const rg = el("div", "cr-card");
      rg.appendChild(el("div", "cg-p", brief.era.blurb + (brief.prev ? " Replaces " + brief.prev.name + "." : "")));
      for (const b of brief.banned) rg.appendChild(row("Banned · " + b.label, b.options.map((o) => o.label).join(", ")));
      rg.appendChild(row("Your parts shelved", brief.shelved.length ? brief.shelved.map((p) => p.label + (p.fitted ? " (fitted)" : "")).join(", ") : "None"));
      if (brief.shelved.length) rg.appendChild(el("div", "cg-p", "Shelved, not lost: they come back when the era lapses."));
      const pct = (n) => (n > 0 ? "+" : "") + n.toFixed(1) + "%";
      for (const t of brief.teams) rg.appendChild(row(t.name + (t.player ? " · YOU" : ""), "Est. pace " + pct(t.pct) + " · parts order " + t.rankBefore + " → " + t.rankAfter));
      rg.appendChild(el("div", "cg-p", "Estimates compare each team's parts under last era's rules and this era's; development and drivers are not included."));
      const tt = Regulations.testTrack(c, Career.calendar());
      if (tt) preseasonCard(rg, c, era, tt);
      body.appendChild(rg);
    }
    if (stEra && stEra.cats.length) {
      body.appendChild(head("REGULATIONS"));
      const rg = el("div", "cr-card");
      rg.appendChild(row(stEra.name, `${stEra.left} ${stEra.left === 1 ? "season" : "seasons"} left`));
      rg.appendChild(el("div", "cg-p", stEra.blurb
        + " Your researched parts are not gone — they are not legal this era, and"
        + " they come back when it lapses."));
      body.appendChild(rg);
    }

    if (c.flavour !== "myteam") {   // an owner is not promising anyone a result for a seat
      body.appendChild(head("YOUR PROMISE"));
      body.appendChild(el("div", "cr-note",
        "The target applies to whichever seat you take, and the offers above move "
        + "with it. It is priced in reputation, not money — keep it and the better "
        + "seats open sooner, miss it and they close."));
      body.appendChild(ambitionPicker(Career.ambition(), (i) => {
        Career.setAmbition(i);   // re-stamps every offer's target, then we redraw
        saveRefused();           // a refused write put the old rung back; say so
        buildOffers();
      }));
    }

    if (past) {
      body.appendChild(head("THE YEAR"));
      const card = el("div", "cr-card");
      card.append(
        row("World champion", past.champion || "—"),
        row("You finished", "P" + past.pos + " · " + past.pts + " pts"),
        row("Constructors", "P" + past.cPos + " · " + past.cPts + " pts"),
        row("Wins / podiums", past.wins + " / " + past.podiums));
      const pastTeam = teamById(past.team);
      // ShareCardChips rides LAZY_RESULTS_SHEET: if it is not in yet, load it and add the chip once it lands.
      const yearChip = () => ShareCardChips.append(card, "co-year-card", () => ShareCardData.fromCareerYear(past,
        { teamName: pastTeam && pastTeam.name, teamColor: pastTeam && G.cssCol(pastTeam.color) }), "career-" + past.year);
      if (typeof ShareCardChips !== "undefined") yearChip();
      else if (typeof GameResults !== "undefined" && GameResults.ensureLoaded) {
        GameResults.ensureLoaded().then(() => { if (typeof ShareCardChips !== "undefined" && card.isConnected) yearChip(); });
      }
      body.appendChild(card);
    }

    if (c.winterReport) {
      const report = c.winterReport; body.appendChild(head("WINTER DEVELOPMENT · " + report.year));
      const card = el("div", "cr-card");
      const signed = (n) => (n > 0 ? "+" : "") + n;
      for (const driver of report.drivers || []) {
        card.appendChild(row(driver.code + (driver.player ? " · YOU" : ""), Object.entries(driver.axes || {}).map(([key, a]) => key + " " + a.before + " → " + a.after + " (" + signed(a.delta) + ")").join(" · ")));
      }
      if (report.team) card.appendChild(row("Your team development", report.team.before + " → " + report.team.after));
      for (const team of report.teams || []) card.appendChild(row(team.name, "Development " + team.before + " → " + team.after + " (" + signed(team.delta) + ") · development order " + team.rankBefore + " → " + team.rankAfter));
      card.appendChild(el("p", "cg-p", "Development order combines the base team tier and applied team development; fitted car builds and regulations are separate."));
      if (report.carBuildsChanged) card.appendChild(el("p", "cg-p", "AI fitted car builds also changed this winter, separately from these rating deltas."));
      card.appendChild(el("p", "cg-p", report.explanation || "Actual applied development changes from the completed winter."));
      if (report.eraChanged) card.appendChild(el("p", "cg-p", "Regulations changed separately this winter; the development figures above exclude car legality changes."));
      body.appendChild(card);
    }

    if (c.goalResult) {
      body.appendChild(head("YOUR CONTRACT"));
      const g = el("div", "cr-card");
      // Named off goalResult.ambition, not off the live picker: by the time this
      // sheet is read the player may already be choosing next year's promise.
      g.appendChild(row("You promised",
        Career.AMBITION[Career.ambitionOf({ ambition: c.goalResult.ambition })].name
        + " · " + (c.goalResult.label
          || Career.goalLabel({ type: c.goalResult.type, value: c.goalResult.value }))));
      // A team goal is judged on the team's place (career.js GOAL_KINDS.teamPos), so that is the place shown.
      // Retiring after a finished year archives it but keeps the older goalResult: then `past` is not the goal's year.
      if (c.goalResult.type !== "teamPos") g.appendChild(row("You finished", "P" + c.goalResult.pos));
      else if (past && past.cPos && past.year < c.year) g.appendChild(row(I18n.t("career.contract.teamFinished", null, "Team finished"), "P" + past.cPos));
      g.appendChild(el("div", "cg-p", c.goalResult.met
        ? "Target met. Your reputation is up, and the paddock noticed."
        : "Target missed. Your reputation is down, and the seats that will talk "
          + "to you this winter sit further down the grid."));
      body.appendChild(g);
    }

    const moves = c.moves || [];
    if (moves.length) {
      body.appendChild(head("THE DRIVER MARKET"));
      const mv = el("div", "cr-card");
      for (const m of moves)
        mv.appendChild(row(m.name, m.fromName + " → " + m.toName));
      mv.appendChild(el("div", "cg-p", moves.length === 1
        ? "One seat changed hands over the winter."
        : moves.length + " seats changed hands over the winter."));
      body.appendChild(mv);
    }

    ScrollFade.refresh();
  }

  function winterBriefing(c) {
    const st = Career.state(), era = st && st.era;
    if (!era) return null;
    return Regulations.briefing({ career: c, era,
      seasonsElapsed: Career.seasonsElapsed(),
      teams: Teams.LIST.filter((t) => Teams.isReal(t) || t.id === c.team) });
  }

  function openOffers() { Log.info("ui", "CareerUI.openOffers"); buildOffers(); Screens.go("career-offers"); }
  // PRE-SEASON TEST (#13578): an unscored time trial at one circuit with the
  // new-era build (SetupTrialSession), compared with last year's best there.
  const VERDICT = { faster: "faster", slower: "slower", level: "level with last year" };
  function preseasonCard(rg, c, era, tt) {
    rg.appendChild(row("Pre-season test · " + tt.name, tt.last ? "Last year's best " + Dom.fmtLap(tt.last) : "No lap here last year"));
    const done = c.preseason && c.preseason.year === (c.year | 0) && c.preseason.track === tt.id ? c.preseason : null;
    if (done) rg.appendChild(row("Test lap", done.now == null ? "No timed lap"
      : Dom.fmtLap(done.now) + (done.delta == null ? "" : " · " + (done.delta > 0 ? "+" : "") + done.delta.toFixed(3) + "s, " + VERDICT[done.verdict])));
    const trial = G.setupTrialSession, go = el("button", "sel-edit", done ? "RUN THE TEST AGAIN" : "RUN PRE-SEASON TEST");
    const status = el("p", "cg-p"); go.type = "button"; status.setAttribute("role", "status");
    const trackIdx = Tracks.LIST.findIndex((t) => t.id === tt.id);
    go.disabled = !trial || trackIdx < 0;
    go.onclick = async () => {
      const mine = ++preseasonRun;
      selectTrack(trackIdx);
      const res = await trial.restart({ mode: "launch", teamId: c.team, tune: SetupTune.get(c.team), isCurrent: () => mine === preseasonRun,
        parts: Regulations.preseasonParts(c.fitted, era.id),
        onEnd: (lap) => { if (Career.data() === c) { Regulations.notePreseason(c, tt.id, lap); Career.save(); } } });
      if (res.ok) { closeOffers(); return; }
      selectTrack(Career.trackIndex());   // a refused test leaves the round's circuit selected
      status.textContent = res.reason || "The test could not start.";
    };
    rg.append(go, status);
  }
  let preseasonRun = 0;
  const selectTrack = (i) => { G.trackIdx = i; };   // the test's one G write: its circuit, then the round's back
  function closeOffers() { Log.info("ui", "CareerUI.closeOffers"); dropSign(); Screens.go("career-offers", true); }

  // Sums over the cumulative c.tally, NOT the history archive: the archive keeps
  // only the last HISTORY_MAX seasons, so a total read off it stopped climbing
  // at "11 seasons · 10 titles". Best finish and the teams list still come from
  // the archive, which is all that is kept of them.
  function careerTotals() {
    const c = Career.data();
    const hist = (c && c.history) || [];
    const live = (c && c.results) || [];
    const me = c ? GameStore.seasonDriverId(c.team, c.seat) : "";
    // migrateCareer / start() always give a loaded career its tally.
    const tally = (c && c.tally) || { seasons: 0, wins: 0, podiums: 0, titles: 0, cTitles: 0, pts: 0 };
    const end = endOf();
    const tallyStarts = Number.isFinite(tally.starts) && tally.starts >= 0 ? tally.starts : null;
    // Closed seasons before tally.starts existed: only an estimate from today's calendar (#12869 R9).
    const closedStarts = tallyStarts ?? tally.seasons * Career.roundsTotal();
    const startsEstimated = tallyStarts == null && tally.seasons > 0;
    const t = {
      // The year in progress counts: you are living a season, not waiting for one.
      // A finished career has none, unless it retired with races run (#10581).
      seasons: tally.seasons + (end && !live.length ? 0 : 1),
      starts: closedStarts + live.length,
      startsEstimated,
      wins: tally.wins + live.filter((r) => r.p === 1).length,
      podiums: tally.podiums + live.filter((r) => r.p > 0 && r.p <= 3).length,
      // Retired after the finale: that year is in the tally (#14939).
      points: tally.pts + (end && !live.length ? 0 : (c && c.season.pts[me]) || 0),
      titles: tally.titles, cTitles: tally.cTitles,
      best: 0, bestYear: 0,
      teams: [],
    };
    for (const h of hist) {
      if (h.pos && (!t.best || h.pos < t.best)) { t.best = h.pos; t.bestYear = h.year; }
      if (t.teams.indexOf(h.team) < 0) t.teams.push(h.team);
    }
    if (c && t.teams.indexOf(c.team) < 0) t.teams.push(c.team);
    return t;
  }

  function teamName(id) {
    const t = teamById(id);
    return t ? t.name : String(id).toUpperCase();
  }

  function buildHistory() {
    const c = Career.data();
    const body = $("ch-body");
    body.textContent = "";
    if (!c) return;
    const t = careerTotals();
    const end = endOf();

    // THE CAREER SUMMARY (#10581): the same record, headed by how it ended.
    if (end) {
      body.appendChild(head("CAREER SUMMARY", "ch-summary"));
      const sum = el("div", "cr-card");
      sum.id = "ch-ended";
      sum.append(el("div", "cr-obj-line", end.reason === "retired" ? `RETIRED IN ${end.year}`
          : `CAREER COMPLETE · ${Career.CAREER_SEASONS} SEASONS · ${end.year}`),
        el("p", "cr-note", (t.titles ? `${t.titles}× world champion. ` : "")
          + `${t.wins} ${t.wins === 1 ? "win" : "wins"} and ${t.podiums} ${t.podiums === 1 ? "podium" : "podiums"}`
          + ` from ${t.startsEstimated ? "about " : ""}${t.starts} ${t.starts === 1 ? "start" : "starts"}`
          + (t.startsEstimated ? " (estimate)" : "") + ". This slot is now read-only."));
      body.appendChild(sum);
    }
    body.appendChild(head("CAREER TOTALS", "ch-totals"));
    const card = el("div", "cr-card");
    card.append(
      row("Seasons", end ? String(t.seasons) : t.seasons + " · " + c.year + " in progress"),
      row("Race starts", (t.startsEstimated ? "about " : "") + t.starts),
      row("Wins", String(t.wins)),
      row("Podiums", String(t.podiums)),
      row("Points", t.points + " pts"),
      row("Championships", t.titles + " drivers' · " + t.cTitles + " constructors'"),
      row("Best championship", t.best ? "P" + t.best + " in " + t.bestYear : "no season finished yet"),
      row("Teams driven for", t.teams.map(teamName).join(", ")));
    const cleanRows = c.results || [];
    const clean = { total: cleanRows.length,
      clean: cleanRows.filter((r) => r && r.clean === true).length };
    if (clean.total > 0) {
      const label = clean.clean === clean.total
        ? `${clean.clean} clean ${clean.clean === 1 ? "race" : "races"} this season`
        : `${clean.clean} of ${clean.total} clean races this season`;
      card.append(row("Clean racing", label));
    }
    body.appendChild(card);

    body.appendChild(head("SEASON BY SEASON", "ch-seasons"));
    if (!c.history.length) {
      body.appendChild(el("div", "cr-note",
        c.year + " is your first season and it is still running — there is nothing "
        + "archived yet. Finish the calendar and close the year out, and it lands here."));
    } else {
      if (c.history.length >= Career.HISTORY_MAX)
        body.appendChild(el("div", "cr-note",
          "This is localStorage, so the archive keeps the last " + Career.HISTORY_MAX +
          " seasons — anything older has rolled off."));
      // Newest first: the year you just closed out is the one you came to read.
      for (const h of c.history.slice().reverse()) {
        const team = teamById(h.team);
        const r = el("div", "res-row" + (h.pos >= 1 && h.pos <= 3 ? " p" + h.pos : ""));
        const sw = el("span", "res-swatch");
        sw.style.background = G.cssCol(team ? team.color : [0.5, 0.5, 0.5]);
        r.append(el("span", "res-pos", "P" + h.pos), sw,
          el("span", "res-name", h.year + " · " + teamName(h.team)),
          el("span", "res-pts", h.pts + " pts"));
        body.appendChild(r);
      }
    }
    fillContents("ch-contents", body);
    ScrollFade.refresh();
  }

  function openHistory() { buildHistory(); Screens.go("career-history"); }
  function closeHistory() { Screens.go("career-history", true); }

  function row(k, v) {
    const r = el("div", "cr-row");
    r.append(el("span", "cr-row-k", k), el("span", "cr-row-v", v));
    return r;
  }
  function devLabel(d) {
    if (!d) return "on the baseline";
    return (d > 0 ? "+" : "") + d + " (" + (d > 0 ? "gaining" : "slipping") + ")";
  }

  // Every tile, budget step, re-sign and DELETE? arm rebuilds #cr-left/#cr-right
  // and destroys the focused button; with no focus() anywhere in this file a
  // keyboard or pad player was left on <body>. keepFocus (js/ui/modal.js) puts
  // it back on the same slot.
  const keep = (fn) => (window.TopModal && TopModal.keepFocus ? TopModal.keepFocus($("career"), fn) : fn());
  function build() {
    if (typeof CareerExperience !== "undefined") CareerExperience.clear(G);
    keep(() => {
      $("cr-mode-switch")?.remove();
      $("cr-licence")?.remove();
      delete $("cr-inner").dataset.pickerMode;
      if (picking) { draft = null; buildSlotPanes(); }
      else if (draft) buildSetupPanesNow();   // already inside keep(): no nested keepFocus (#10294 C16)
      else if (Career.active()) buildHubPanes();
      else buildSlotPanes();
      $("cr-garage").disabled = false;
      showWriterStatus();
    });
    // The foot button must say where it GOES: from the hub's CAREER MODES door
    // it returns to the HUB; from the title it is MAIN MENU. Labelling MAIN MENU
    // then opening CAREER 2026 was the lying label Esc also followed (data-esc-close).
    // The NEW CAREER wizard steps back to its slot list, so it says BACK too.
    const back = $("cr-back");
    const stepsBack = (picking && slotsOrigin === "hub" && Career.active()) || (!picking && !!draft);
    if (back) back.textContent = stepsBack ? I18n.t("career.back", null, "BACK") : I18n.t("career.mainMenu", null, "MAIN MENU");
    ScrollFade.refresh();
  }

  function openHub() {
    Log.info("ui", "CareerUI.openHub");
    ++backupReadGeneration;
    picking = false;
    slotsOrigin = "hub";
    armedDelete = ""; armedRetire = false;
    armedImport = ""; pendingImport = null;
    draftFieldErr = null;
    build();
    Screens.go("career");
  }
  // origin: "title" (default — title-flow openCareerSlots) or "hub" (hub CAREER MODES).
  function openSlots(origin) {
    Log.info("ui", "CareerUI.openSlots");
    ++backupReadGeneration;
    picking = true;
    slotsOrigin = origin === "hub" ? "hub" : "title";
    pickerMode = Career.slot().flavour;
    armedDelete = "";
    armedImport = ""; pendingImport = null;
    draftFieldErr = null;
    build();
    Screens.go("career");
  }
  // Clear the draft and any pending confirmation on exit.
  function close() {
    Log.info("ui", "CareerUI.close");
    ++backupReadGeneration;
    Screens.go("career", true);
    draft = null; armedDelete = "";
    armedImport = ""; pendingImport = null;
    draftFieldErr = null;
    slotsOrigin = "title";
    writerShown = restoreBuild = false;
  }

  $("cr-back").onclick = () => {
    // Hub-opened picker only: climb back to the hub through openCareer(). If the
    // live career was just DELETED, Career.load() re-homed to another save, and
    // G.season / trackIdx / teamIdx still pointed at the deleted one — the
    // next GO RACING raced it and settled against the wrong round.
    // Title-opened picker (and Esc with SLOT1 EXPORT focused — same #cr-back
    // door via data-esc-close) always leaves to the title, never CAREER 2026.
    if (picking && slotsOrigin === "hub" && Career.active()) {
      picking = false; armedDelete = ""; armedImport = ""; pendingImport = null;
      G.openCareer(); return;
    }
    // NEW CAREER wizard: BACK (and Esc, the same door) steps back one screen to
    // the slot list it was opened from.
    if (draft) {
      draft = null; draftFieldErr = null; picking = true;
      build(); return;
    }
    // (build() retitles this button per state — see buildSlotPanes/buildHubPanes.)
    close();
    Screens.go("overlay");
    GameModes.enter(G, "race");
    // ...and the third: a career weekend's qualifying classification must not
    // follow the player into the standalone SEASON the title screen offers next.
    G.qualiClear();
    // Same two statements as game.js's own return-to-menu: resume() repairs a
    // career alias and sanitises the round, and the repair is persisted. Reading
    // the raw key handed the menu an unsanitised save.
    G.season = SeasonCal.load();
    G.refreshCareerButton();
    { const mb = $("mb-standings"); if (mb) mb.hidden = !(SeasonCal.hasProgress(G.season) && G.season && G.season.round < SeasonCal.rounds(G.season)); }
    if (G.soundOn) GameAudio.uiSelect();
  };
  $("cr-garage").onclick = () => { if (writerRefused()) return; close(); G.openGarage("career"); };
  $("cr-go").onclick = () => {
    // Read-only, so before the writer check (#11027).
    if (!draft && !picking && Career.active() && endOf()) { if (G.soundOn) GameAudio.uiSelect(); openHistory(); return; }
    if (!draft && !picking && Career.active()) {
      const c = Career.data();
      if (c.offers?.length) { if (G.soundOn) GameAudio.uiSelect(); openOffers(); return; }
      // An empty seat can turn up at the finale too (#15173); sign first, as the button says.
      if (Career.seasonDone() && !Career.hirePending()) { if (G.soundOn) GameAudio.uiSelect(); reviewSeason(c); return; }
    }
    if (writerRefused()) return;
    if (picking) return;
    if (!draft && Career.hirePending()) { $("cr-hire-heading")?.focus(); return; }
    if (G.soundOn) GameAudio.uiSelect();
    if (draft) {
      const errs = CareerSetupUI.draftErrors(draft);
      if (Object.keys(errs).length) {
        draftFieldErr = errs;
        buildSetupPanes();
        const invalid = /** @type {HTMLInputElement|null} */ ($("cr-right").querySelector("input[aria-invalid='true']"));
        if (invalid && typeof invalid.focus === "function") {
          invalid.focus({ preventScroll: true });
          const group = invalid.parentElement && invalid.parentElement.parentElement;
          if (group && typeof group.scrollIntoView === "function") group.scrollIntoView({ block: "center", inline: "nearest", behavior: "instant" });
        }
        return;
      }
      draftFieldErr = null;
      if (recoveryRefused()) return;
      if (draft.slot != null && Career.slots(draft.flavour).some(s => s.i === draft.slot && s.used)) {
        openSlots(slotsOrigin);
        announce("THAT SLOT IS NOW IN USE — CHOOSE AN EMPTY SLOT");
        return;
      }
      if (!Career.start({ ...draft, newSlotOnly: true })) {
        const full = draft.slot == null && Career.firstFree(draft.flavour) < 0;
        if (!full && saveRefused()) return;
        openSlots(slotsOrigin);
        if (full) announce(slotsFullNote(Career));
        return;
      }
      draft = null;
      G.openCareer();
      return;
    }
    if (!Career.active()) return;
    G.openRaceSettings("career");
  };
  $("co-back").onclick = () => {
    if (previewing >= 0) { if (G.soundOn) GameAudio.uiSelect(); backToOffers(); return; }
    closeOffers();
    build();
    if (G.soundOn) GameAudio.uiSelect();
  };
  $("ch-back").onclick = () => {
    closeHistory();
    if (G.soundOn) GameAudio.uiSelect();
  };
  $("cg-back").onclick = () => {
    closeGuide();
    if (G.soundOn) GameAudio.uiSelect();
  };

  mountContentsNav("cg-body", "cg-contents", "Career guide sections");
  mountContentsNav("ch-body", "ch-contents", "Career history sections");

  return { build, openHub, openSlots, close, openOffers, closeOffers,
           openHistory, closeHistory, openGuide, closeGuide };
}

// STARTER_TIER_MIN stays module-local (starterTeams filter only).
return { create, allSlotsNote, slotsFullNote };
})();
Object.freeze(CareerScreen);
