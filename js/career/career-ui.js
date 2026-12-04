/* Apex 26 — the CAREER screen (#career), LAZY_CAREER_UI. THREE states in one sheet: CAREER MODES (both modes, their six save slots and their guides — the title button's one door)… */
const CareerScreen = (function () {
  "use strict";

const STARTER_TIER_MIN = 3;
const SAVES_DATA_FORMATS = Object.freeze(["apex26-save", "apex26-settings-v1", "apex26-garage-v1", "apex26-career-v1"]);   // LOAD FILE's, not RESTORE's
const teamById = (id) => Teams.byId(id);

function create(G) {
  Log.info("ui", "CareerScreen.create");
  const { $, els } = G;

  let draft = null;
  let /** @type {ReturnType<typeof Career.slot> | null} */ draftFrom = null;   // the live slot before an EMPTY slot was opened; restored if the draft is abandoned
  // Where CAREER MODES was opened from. Esc/BACK must return to the title when
  // the title opened the picker (openSlots from title-flow), and only climb to
  // the CAREER hub when the hub's own CAREER MODES door opened it. Without this,
  // an active save made title → CAREER MODES → Esc land on CAREER 2026 / GO RACING.
  let slotsOrigin = "title";   // "title" | "hub"
  let draftFieldErr = null;    // { name?, code?, num? } inline errors for NEW CAREER
  let fundsOpen = false;      // the next hub build re-opens EXTRA FUNDS (its own buttons rebuilt it)
  let previewing = -1;        // the offer index the SIGN A CONTRACT compare preview shows, else -1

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
  let pendingImport = null; // { envelope, focusFlavour, revisions }
  let backupPicker = null;
  let backupReadGeneration = 0; // only the latest picker/read in this screen visit may update its review

  function announce(msg) { if (G.announce) G.announce(msg); }
  function saveRefused() {   // a decision Career put back (#5657)
    const st = Career.saveStatus ? Career.saveStatus() : {};
    if (st.ok !== false && st.durable !== false) return false;
    announce((st.reason === "conflict" ? "CAREER CHANGED IN ANOTHER TAB" : "STORAGE FULL") + " — NOT SAVED");
    return true;
  }

  function writerMessage() {
    const s = typeof GameStore !== "undefined" && GameStore.store;
    const status = s && s.careerWriteStatus ? s.careerWriteStatus() : { ok: true };
    if (status.ok) return "";
    return status.reason === "writer-busy"
      ? "Career is open in another tab. Close it, then reload this tab to play or change saves. You can still read and export your saves here."
      : status.reason === "writer-pending" ? "Checking career save access…"
      : "This browser cannot safely coordinate career saves. Career is read-only; use a current browser over HTTPS to play. You can still export your saves.";
  }
  function writerRefused() {
    const message = writerMessage();
    if (message) announce(message);
    return !!message;
  }
  function showWriterStatus() {
    const message = writerMessage();
    if (!message) return;
    const notice = el("p", "cr-card cr-note", message);
    notice.id = "cr-writer-status"; notice.setAttribute("role", "status");
    $("cr-left").insertBefore(notice, $("cr-left").firstChild);
    for (const panel of [$("cr-left"), $("cr-right")]) {
      panel.querySelectorAll("button, input, select").forEach((n) => {
        if (n.getAttribute("data-cr-act") !== "export") n.disabled = true;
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
    if (importing) return null;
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
      const restored = nothing ? "NOTHING RESTORED — " + bad + " SLOT" + (bad > 1 ? "S" : "") + " SKIPPED; YOUR SAVES ARE UNCHANGED" : (pending.unconfirmed
        ? "RESTORED FOR THIS SESSION — SAVE NOT CONFIRMED; KEEP YOUR BACKUP"
        : "CAREER RESTORED") + (bad ? ` — ${bad} SLOT${bad > 1 ? "S" : ""} SKIPPED` : "");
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
        el("span", "cr-slot-meta",
          `${s.year} · round ${Math.min(s.round + 1, s.rounds)} of ${s.rounds}`
          + ` · ${I18n.n(s.money)} cr`),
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
      const previous = Career.slot();
      const selected = Career.selectSlot(s.flavour, s.i);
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
      draftFrom = previous;
      draft = freshDraft();
      draft.flavour = s.flavour;
      draft.slot = s.i;
      if (s.flavour === "myteam") draft.teamId = "custom";
      build();
    };
    card.appendChild(open);
    appendImport(card, s.flavour, s.i);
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
    exp.title = "Includes all Driver career and My Team slots.";
    exp.onclick = (ev) => {
      if (exp.disabled) return;
      ev.stopPropagation();
      if (G.soundOn) GameAudio.uiTick();
      armedDelete = "";
      exp.disabled = true;
      CareerBackup.exportAll().then((r) => {
        const left = r && r.skipped && r.skipped.length;
        announce(r && r.ok === false ? "EXPORT FAILED" : "CAREER BACKUP SAVED" + (left ? ` — ${left} DAMAGED SLOT${left > 1 ? "S" : ""} LEFT OUT` : ""));
      }).catch((e) => announce(typeof NativeDownload !== "undefined" && NativeDownload.isCancelled(e) ? "EXPORT CANCELLED" : "EXPORT FAILED"))
        .finally(() => { exp.disabled = false; });
    };
    return exp;
  }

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
    imp.title = slot == null ? "Restore the saved slots for this mode from a career backup."
      : "Restore an apex26 recovery file into this slot.";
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
        if (recovery && slot == null) { announce("CHOOSE RECOVER SLOT FOR A RECOVERY FILE"); return; }
        if (!recovery && slot != null) { announce("USE RESTORE " + modeName.toUpperCase() + " SAVES FOR A CAREER BACKUP"); return; }
        const stage = (v) => {
          if (!v.ok) { announce("IMPORT FAILED — " + String(v.reason || "error").toUpperCase()); return; }
          const skippedRows = v.skipped || [];
          if (recovery && !v.envelope) {
            announce("NOTHING RESTORED — SLOT SKIPPED (" + skippedRows.map((r) => String(r.reason).toUpperCase()).join(", ") + "); YOUR SAVE IS UNCHANGED");
            return;
          }
          pendingImport = { envelope: v.envelope || obj, focusFlavour: flavour, rawText: text, filename, revisions: expectedRevisions(),
            recovery, skippedRows, seasonRevision: recovery && GameStore.store.keyRevision ? GameStore.store.keyRevision("season") : null };
          armedImport = id;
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
      for (const r of pendingImport.skippedRows || []) card.appendChild(el("div", "cr-note", `Skipped: this file's career (${r.reason}); your save there is unchanged`));
      for (const r of preview.rejected || []) card.appendChild(el("div", "cr-note", `Skipped: ${r.slot ? r.slot.replace(/^(\w+):(\d)$/, (_, f, n) => (f === "myteam" ? "My Team" : "Driver career") + " slot " + (+n + 1)) : "file row " + (r.row + 1)} (${r.reason}); your save there is unchanged`));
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
  }

  function modeColumn(pane, flavour) {
    const my = flavour === "myteam";
    pane.appendChild(head(my ? "MY TEAM" : "DRIVER CAREER"));
    pane.appendChild(el("div", "cr-note", my
      ? "Own the twelfth team and drive one of its two cars. You hire your "
        + "team-mate, pay their wages, and build the car both of you race."
      : "Sign for a team that will have you, hit what they ask of you, and earn a "
        + "better seat. You are paid; the car is somebody else's."));
    for (const s of Career.slots(flavour)) pane.appendChild(slotCard(s));
    appendImport(pane, flavour, null);

    const guide = el("button", "cr-card cr-record");
    guide.id = my ? "cr-guide-myteam" : "cr-guide-driver";
    guide.append(
      el("span", "cr-record-line", my
        ? "Money, the hire, the car you build"
        : "Contracts, money, upgrades and the climb"),
      el("span", "cr-record-cta", my ? "HOW MY TEAM WORKS" : "HOW CAREER WORKS"));
    guide.onclick = () => { if (G.soundOn) GameAudio.uiSelect(); openGuide(flavour); };
    pane.appendChild(guide);
  }

  function buildSlotPanes() {
    const left = $("cr-left"), right = $("cr-right");
    left.textContent = ""; right.textContent = "";
    $("cr-title").textContent = I18n.t("career.modes.title", null, "CAREER MODES");
    const used = Career.slots().filter((x) => x.used).length;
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
      button.setAttribute("aria-pressed", String(mode === pickerMode));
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
    $("cr-inner").dataset.pickerMode = pickerMode;
    const backup = pickerMode === "myteam" ? right : left;
    modeColumn(left, "driver");
    modeColumn(right, "myteam");

    if (used && typeof CareerBackup !== "undefined") {
      backup.appendChild(exportAllButton());
      backup.appendChild(el("div", "cr-note", "Includes all six Driver Career and My Team slots."));
    }
    // CAREER FILE: inject from SettingsExport so shellNodes does not grow.
    // buildSlotPanes clears both panes every open, so a fresh row each time.
    if (typeof SettingsExport !== "undefined" && SettingsExport.careerRow) {
      const row = SettingsExport.careerRow();
      if (row) {
        backup.appendChild(head("BACKUP"));
        backup.appendChild(el("div", "cr-note",
          "Save or restore every career slot as one JSON file. Settings and "
          + "garage builds are not included — use SETTINGS › BACKUP & RESTORE and GARAGE › TEAM for those."));
        backup.appendChild(row);
      }
    }

    $("cr-go").hidden = true;
    $("cr-go").disabled = false;
    $("cr-garage").hidden = true;
  }

  // TWO documents, not one with caveats. A driver career and MY TEAM share a
  // core but are different games — you are paid or you pay, you are hired or you
  // hire — and a guide that hedged between them would describe neither.
  //
  // Every figure below is READ FROM THE RULES (Career.PRIZE, RESEARCH_MULT,
  // BUDGET_MULT, OBJ_BONUS, Career.SLOTS, the free-agent asks), never typed out.
  // A guide that quotes the economy is a guide that goes stale the first time
  // the economy is tuned, and a wrong number here is worse than no number.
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

  const cr = (n) => `${I18n.n(n)} cr`;

  function sharedSections(my) {
    const out = [];
    out.push(guideSection("QUALIFYING", [
      "Every championship round qualifies before it races, and the sheet IS the "
      + "grid — there is no fixed starting slot to climb from.",
      "DRIVE MY LAP gives you one out-lap and one flying lap, alone on track, "
      + "with nothing to overtake and nothing to avoid. SIMULATE takes the time "
      + "the model gives you and goes straight to the grid.",
      "The rest of the field is not driven, it is modelled — the same grip, "
      + "acceleration and braking your own car obeys, over the same corners. So a "
      + "lap you drive and a lap they are given are on one scale, and a good lap "
      + "genuinely gains you places.",
      "A driver who is not consistent is not slower on average — they are less "
      + "likely to put the whole lap together on the one run that counts.",
    ]));
    out.push(guideSection("THE GRID YOU RACE", [
      "The twenty-one other drivers are not interchangeable. Each has five "
      + `ratings — ${DriverRatings.AXES.join(", ")} — and they decide who is `
      + "quick, who defends well, who keeps it clean, and who is repeatable.",
      "CONSISTENCY is a spread, not a speed. A rookie is not slower than a "
      + "veteran of the same pace, just harder to predict.",
      "The CAR still matters more than the driver, as it does in the sport. But "
      + "the gap between the best and worst driver is real enough that a good one "
      + "in a midfield car can beat a poor one in a better car.",
      "Ratings drift over a career. Young drivers improve, veterans slip, and a "
      + "season that beat what the car deserved counts for more than a title in "
      + "the best car on the grid.",
    ]));
    out.push(guideSection("POINTS AND THE SEASON", [
      ["Rounds in a season", String(Career.roundsTotal ? Career.roundsTotal() : Tracks.SEASON.length)],
      [`Points, P1 down to P${Teams.POINTS.length}`, Teams.POINTS.join(" · ")],
      "Two championships run at once: the DRIVERS', which is you, and the "
      + "CONSTRUCTORS', which is both of your team's cars added together.",
      "When the calendar runs out the year is closed off, the grid develops over "
      + "the winter, and the next season opens. Everything you own and everything "
      + "you have earned carries over — that is the long arc.",
    ]));
    out.push(guideSection("RELIABILITY", [
      "A race setting, and it ships OFF. Turn it on and cars stop — "
      + (Reliability.REASONS.filter((r, i, a2) => a2.indexOf(r) === i)
          .map((r) => (/^[aeiou]/i.test(r) ? "an " : "a ") + r).join(", ")) + ".",
      ["Risk per race, best car to worst",
        `${Math.round(Reliability.TIER_RISK[0] * 100)}% – `
        + `${Math.round(Reliability.TIER_RISK[Reliability.TIER_RISK.length - 1] * 100)}%`],
      ["LOW", "half those odds"],
      "Two things buy the risk down: developing the team, and what you have spent "
      + "on the ENGINE and GEARBOX. So money buys finishes as well as lap time.",
      "A retirement short of 90% of the winner's laps is not classified and scores "
      + "nothing; a late one is classified on laps completed and paid its place. Either "
      + "way it fails a CLEAN RACE brief — a car in the barriers on lap "
      + "two has not completed anything.",
      "Whether a car stops is decided at the green light, not while you drive, so "
      + "it is never a reaction to how your race is going.",
    ]));
    out.push(guideSection("RACE SETTINGS", [
      "Reachable on the way to every weekend. Race length, weather, time of day, "
      + `AI difficulty (${Object.keys(PhysicsConsts.DIFF).join(" / ")}) and `
      + "reliability.",
      "They change the weekend, never the economy: prize money is paid on where "
      + "you finished, whatever length or weather you chose to finish in.",
    ]));
    return out;
  }

  function driverGuide() {
    const out = [];
    out.push(guideSection("THE IDEA", [
      "You are a driver, not a team. You sign for whoever will have you — which "
      + "at the start is the back half of the grid — and the whole mode is the "
      + "climb out of it.",
      "Every round pays, and every round is scored against what your CAR should "
      + "have managed. Beating a bad one counts for more than cruising in a good "
      + "one.",
    ]));
    out.push(guideSection("A WEEKEND", [
      "The calendar decides where you race, so there is no track to pick — press "
      + "GO RACING and the weekend starts.",
      "QUALIFYING comes first. Drive the flying lap yourself, or take the "
      + "simulated time and go straight to the grid. Either way the sheet IS the "
      + "grid: no more starting twelfth every time.",
      "Then the race. Afterwards the results screen shows exactly what the round "
      + "paid — every figure, and the balance it leaves you on.",
    ]));
    out.push(guideSection("MONEY", [
      "Credits are the same units the garage prices parts in, so a result "
      + "converts straight into most of a new front wing.",
      ["Win a race", cr(Career.PRIZE[0])],
      ["Podium", `${cr(Career.PRIZE[2])} – ${cr(Career.PRIZE[1])}`],
      ["Last place", cr(Career.prizeFor(22))],
      ["Meet the round's brief", `+${cr(Career.OBJ_BONUS)}`],
      ["Salary, per round", "your contract"],
      "Finishing last still pays. A career that can go bankrupt in one bad "
      + "weekend stops being worth playing.",
      "A worse car pays you MORE to sign it. That is the mechanism that stops a "
      + "first season being unwinnable: the seat you can actually get is also the "
      + "one that funds your first upgrades.",
    ]));
    out.push(guideSection("UPGRADING THE CAR", [
      "The garage is the R&D tree. Every part you do not own yet shows a RESEARCH "
      + "price; buy it once and it is yours for good, free to fit and unfit from "
      + "then on.",
      ["Research costs", `${Career.RESEARCH_MULT}x the part's price`],
      ["You may FIT", "your team's own works car, at level 0"],
      ["Cap upgrades", "three, from the hub"],
      "Two limits, on purpose. Your BALANCE is what you can spend; the FITTED CAP "
      + "is what you may run at once. You will own more than you can fit, so "
      + "every weekend is a choice about which car to bring. RAISE THE CAP three "
      + "times to widen that choice — it is the only way a fully researched "
      + "garage turns into lap time.",
    ]));
    out.push(guideSection("THE FACTORY", [
      "The one upgrade that never runs out. Each level permanently cuts what "
      + "every future part costs to research, so money still buys progress long "
      + "after you own the parts you actually wanted.",
      ["Levels", String(Career.FACILITY_MAX)],
      ["At the top", `−${Math.round(Career.FACILITY_DISCOUNT_MAX * 100)}% on all research`],
    ]));
    out.push(guideSection("YOUR SEAT AND YOUR TEAM-MATE", [
      "You replace one of your team's two real drivers. The other one stays, and "
      + "they are the benchmark the whole mode measures you against — most race "
      + "briefs are about beating them, and a contract is easier to earn from the "
      + "seat that is beating the one next to it.",
      "The LEAD seat and the SECOND seat are the same car. What differs is who "
      + "you are being compared with.",
      "You can change teams at the end of a season, never during one. A contract "
      + "is a contract.",
    ]));
    out.push(guideSection("THE BRIEF", [
      "One objective a round — finish above a position, beat your team-mate, "
      + "out-qualify them, score points, or keep it clean. It pays, and it moves "
      + "your reputation either way.",
      "The brief is fixed for the round. It cannot be rerolled by leaving and "
      + "coming back.",
    ]));
    out.push(guideSection("REPUTATION AND CONTRACTS", [
      "Reputation is what the paddock thinks. It rises when you beat what the car "
      + "should have done and when you hit your briefs, and it falls when you do "
      + "not.",
      "WHO WOULD SIGN YOU on the hub is the ladder: every tier of team, and what "
      + "each of them wants to see before they will talk to you. Clear a bar and "
      + "that tier makes an offer at the end of the year.",
      "MOVING re-seeds your garage from the new team's car: you do not take your "
      + "parts with you. RENEWING keeps everything you built. Loyalty is not "
      + "punished.",
    ]));
    out.push(guideSection("YOUR PROMISE", [
      "When you sign, you say where you will finish. The middle option is the "
      + "finish the team expects from that car; you can promise less and be "
      + "judged gently, or promise more and be judged hard.",
      "It pays in reputation, not money — which is the currency that decides "
      + "which seats open next winter. Miss an ambitious promise and you fall "
      + "further down the ladder than you would have from a modest one.",
      "The promise is fixed for the life of the contract. Changing the picker "
      + "sets what your NEXT deal is signed at.",
    ].concat(Career.AMBITION.map((a) => [
      a.name,
      (a.delta === 0 ? "the expected finish"
        : a.delta < 0 ? `${-a.delta} better` : `${a.delta} softer`)
      + ` · \u00b1${a.rep} REP · −${a.mv} value if missed`,
    ]))));
    out.push(guideSection("THE WINTER", [
      "Drivers develop. Young ones get quicker, veterans slip, and a season that "
      + "beat the car counts for more than a title in the best one.",
      "Teams move too — the order you learned last year will not be this year's. "
      + "A team that gets ahead does not stay ahead for free.",
      "A seat or two changes hands, and the end-of-season sheet tells you which. "
      + "Enough that the grid feels alive; few enough that it is still the grid "
      + "you know.",
    ]));
    return out.concat(sharedSections(false));
  }

  function myTeamGuide() {
    const asks = Career.freeAgents().map((a) => a.ask);
    const lo = Math.min(...asks), hi = Math.max(...asks);
    const pays = Career.SPONSOR_KINDS.map((k) => k.pay);
    const out = [];
    out.push(guideSection("THE IDEA", [
      "You own the twelfth team, and you drive one of its two cars. The other "
      + "seat is a driver you hire and pay.",
      "So there are two championships in play at once: yours, and the "
      + "constructors' — which your team-mate scores in as well as you.",
    ]));
    out.push(guideSection("A WEEKEND", [
      "The same as any other: qualifying, then the race. Your team-mate qualifies "
      + "and races alongside you, and their result is yours too.",
      "Afterwards the results screen breaks down exactly what the round paid — "
      + "prize money for both cars, your sponsor, and the wages going out.",
    ]));
    out.push(guideSection("MONEY", [
      "You start with more than a driver does, and it has to go further: the car "
      + "is yours to build and the wage bill is yours to pay.",
      ["Starting balance", cr(Career.START_MONEY.myteam)],
      ["Win a race", cr(Career.PRIZE[0])],
      ["Meet the round's brief", "+" + cr(Career.OBJ_BONUS)],
      ["Your driver's wage, per round", cr(lo) + " – " + cr(hi)],
      "Prize money counts every finish, not just yours — two cars in the points "
      + "is two payments.",
    ]));
    out.push(guideSection("SPONSORS", [
      "A driver is paid a salary. An owner is paid by sponsors, and that is the "
      + "income the two modes do not share.",
      "A sponsor is a brief over SEVERAL rounds rather than one — score this many "
      + "points across five weekends, get both cars home in the points, keep the "
      + "season clean. The round brief asks how a weekend went; a sponsor asks "
      + "how the season is going, which is what a team principal is judged on.",
      ["Each deal pays", cr(Math.min(...pays)) + " – " + cr(Math.max(...pays))],
      "One lucky weekend cannot pay a sponsor and one bad one does not sink it. "
      + "The hub shows the deal you are on and how far through it you are.",
    ]));
    out.push(guideSection("THE DRIVER YOU HIRE", [
      "This is the choice the mode is built on. A quick driver scores "
      + "constructors' points you keep and pushes you every weekend; a cheap one "
      + "leaves you the money to build a better car.",
      ["Cheapest on the market", cr(lo) + " a round"],
      ["Dearest", cr(hi) + " a round"],
      "The wage comes off your BALANCE, never off the cap on what you may fit. "
      + "So hiring well costs you upgrades — not legality.",
    ]));
    out.push(guideSection("THEIR CONTRACT RUNS OUT", [
      "At the end of a season your driver's deal expires and they tell you what "
      + "they want for the next one. A season that beat the car costs you more; a "
      + "season that did not costs you less.",
      "Take it, or let them go and sign somebody else from the market — the seat "
      + "is yours either way.",
      "And occasionally you lose them. A driver who was genuinely quicker than "
      + "your car deserved gets looked at by the rest of the grid, and sometimes "
      + "simply goes. That only ever happens to a driver who OUTPERFORMED.",
      "The season cannot start with an empty car, so this is settled before you "
      + "go racing.",
    ]));
    out.push(guideSection("BUILDING THE CAR", [
      "You start with a startup team's car, not a works one: slower than the "
      + "grid, and entirely yours to fix.",
      ["Research costs", Career.RESEARCH_MULT + "x the part's price"],
      ["Your fitted cap", "your team's own works car, at level 0"],
      ["Cap upgrades", "three, from the hub"],
      "Buy a part once and it is yours for good. You will own more than you can "
      + "fit at one time, which is the point: the car you bring to a circuit is a "
      + "decision, not an inventory. RAISE THE CAP three times to widen it.",
      "Both cars run your build.",
    ]));
    out.push(guideSection("THE FACTORY", [
      "The one upgrade that never runs out. Each level permanently cuts what "
      + "every future part costs to research, so a well-run team keeps converting "
      + "money into progress long after the obvious parts are bought.",
      ["Levels", String(Career.FACILITY_MAX)],
      ["At the top", `−${Math.round(Career.FACILITY_DISCOUNT_MAX * 100)}% on all research`],
    ]));
    out.push(guideSection("DEVELOPING THE TEAM", [
      "The team itself has a level, separate from the car you bolt together. It "
      + "moves with results across a whole season, not with one weekend.",
      "A team that finishes above what its car should manage climbs; one that "
      + "finishes below slides back. Half of whatever you have gained evaporates "
      + "every winter, so nothing you build stays built for free.",
      "Team development is also what buys down your retirement risk once "
      + "RELIABILITY is on — a better-run team stops breaking.",
      "THE CAR card on the hub shows where you stand.",
    ]));
    out.push(guideSection("NOBODY CAN SIGN YOU", [
      "You own the constructor, so no team offers you a seat and no contract runs "
      + "out from under you. The only way out is to start a different career.",
      "What does change is the team itself: develop it and it climbs, neglect it "
      + "and it slides back toward where it started.",
    ]));
    return out.concat(sharedSections(true));
  }

  function buildGuide(flavour) {
    const body = $("cg-body");
    body.textContent = "";
    const my = flavour === "myteam";
    $("cg-title").textContent = my ? I18n.t("career.guide.myTeam", null, "HOW MY TEAM WORKS") : I18n.t("career.guide.career", null, "HOW CAREER WORKS");
    for (const part of (my ? myTeamGuide() : driverGuide())) body.appendChild(part);
    // The two shared rules, said once at the foot of both.
    body.appendChild(guideSection("GOOD TO KNOW", [
      ["Save slots", Career.SLOTS + " for this mode, " + (Career.SLOTS * Career.FLAVOURS.length) + " in all"],
      ["Progress saves", "after every round"],
      "The two modes keep SEPARATE slots, so a driver career and a team can run "
      + "side by side and neither costs the other room.",
      "SAVE CAREER FILE on the CAREER MODES screen backs up all six slots and "
      + "which one is live. Settings and garage builds stay in their own files.",
      "RELIABILITY is a race setting, and it ships off. Turn it on and cars retire "
      + "— an engine, a gearbox, an accident. Developing the team and spending on "
      + "the engine and gearbox both buy the risk down, so money buys finishes as "
      + "well as lap time.",
      "EXTRA FUNDS on the hub is a deliberate cheat, off unless you turn it on. It "
      + "stops money being the constraint — but it does NOT raise the cap on what "
      + "you may fit, so the car is still a choice.",
      "Your career car and your free-play car are separate builds. Nothing you do "
      + "here changes a Grand Prix or a Time Trial, and nothing there changes this.",
    ]));
    if (body.firstElementChild) body.firstElementChild.open = true;
    fillContents("cg-contents", body);
    ScrollFade.refresh();
  }
  function openGuide(flavour) {
    const c = Career.data();
    buildGuide(flavour || (c ? c.flavour : "driver"));
    $("career-guide").hidden = false;
  }
  function closeGuide() { $("career-guide").hidden = true; }

  // ONE PICKER, TWO SCREENS — the new-career form and the offers sheet — because
  // it is the same decision in both: what you promise the team you are about to
  // sign for. Built from cr-seats/cr-seat, the control the seat picker and the
  // hire market already use, so it costs no CSS class and no shell node. That is
  // not thrift for its own sake: tree ratchets cssClasses (566) and shellNodes
  // (1695) both sit EXACTLY on their ceiling, so a new class or a new static
  // node fails the gate outright.
  function ambitionPicker(cur, onPick) {
    const wrap = el("div", "cr-seats");
    Career.AMBITION.forEach((a, i) => {
      const b = el("button", `cr-seat${i === cur ? " active" : ""}`);
      b.setAttribute("aria-pressed", i === cur ? "true" : "false");
      // Relative, never an absolute P-number: expectedFinish() reads the career's
      // reputation, and on the setup form the career being configured does not
      // exist yet. The offers sheet, where one certainly does, prints the real
      // target on the button beside it.
      b.append(el("span", "cr-seat-role", a.name),
        el("span", "cr-seat-who",
          (a.delta === 0 ? "the finish they expect"
            : a.delta < 0 ? `${-a.delta} places better than expected`
            : `${a.delta} places softer`) + ` · \u00b1${a.rep} REP`));
      b.onclick = () => { onPick(i); if (G.soundOn) GameAudio.uiTick(); };
      wrap.appendChild(b);
    });
    return wrap;
  }

  function buildSetupPanes() { keep(buildSetupPanesNow); }
  function buildSetupPanesNow() {
    const left = $("cr-left"), right = $("cr-right");
    left.textContent = ""; right.textContent = "";

    left.appendChild(head("CAREER TYPE"));
    const flavours = el("div", "cr-flavours");
    for (const [id, label, blurb] of [
      ["driver", "DRIVER", "Sign for a team, hit your targets, earn a better seat."],
      ["myteam", "MY TEAM", "Own the twelfth team. Run the money, run the drivers."],
    ]) {
      const b = el("button", `cr-flavour${draft.flavour === id ? " active" : ""}`);
      b.setAttribute("aria-pressed", draft.flavour === id ? "true" : "false");
      b.append(el("span", "cr-flavour-name", label), el("span", "cr-flavour-blurb", blurb));
      b.onclick = () => {
        draft.flavour = id;
        if (id === "myteam") draft.teamId = "custom";
        else if (draft.teamId === "custom") draft.teamId = freshDraft().teamId;
        // The slot belongs to the MODE's set, so changing mode here has to move
        // the target with it — slot 3 of the driver set is not slot 3 of MY TEAM.
        // When the set is FULL (-1) do NOT touch the slot pointer: useSlot(id, 0)
        // here loaded slot 0's EXISTING save, so Career.active() went true and
        // START CAREER silently continued someone's old career instead of the
        // one being configured. Career.start() then REFUSES a full set it was
        // given no slot for, and cr-go opens the picker — it does not pick.
        const free = Career.firstFree(id);
        if (free >= 0) { draft.slot = free; Career.useSlot(id, free); }
        else delete draft.slot;
        buildSetupPanes();
        if (G.soundOn) GameAudio.uiTick();
      };
      flavours.appendChild(b);
    }
    left.appendChild(flavours);

    if (draft.flavour === "driver") {
      left.appendChild(head("WHO WILL HAVE YOU"));
      left.appendChild(el("div", "cr-note",
        "Nobody at the front signs a rookie. Beat the car you are given and the offers improve."));
      const grid = el("div", "cr-teamgrid");
      for (const t of starterTeams()) {
        const b = el("button", `cr-teamtile${draft.teamId === t.id ? " active" : ""}`);
        b.setAttribute("aria-pressed", draft.teamId === t.id ? "true" : "false");
        const sw = el("span", "cr-teamtile-sw");
        sw.style.background = G.cssCol(t.color);
        sw.style.borderColor = G.cssCol(t.color2);
        // Salary is a function of tier, so the four tier-3 teams all offer the
        // same number and a salary-only line reads as a bug. The car rating is
        // what actually separates them, and it is the thing you are choosing.
        const car = Math.round((t.stats.speed + t.stats.accel + t.stats.cornering + t.stats.braking) / 4);
        b.append(sw, el("span", "cr-teamtile-name", t.name),
          el("span", "cr-teamtile-meta",
            `${t.engine} · CAR ${car} · ${Career.salaryFor(t, 30)} cr / round`));
        b.onclick = () => { draft.teamId = t.id; buildSetupPanes(); if (G.soundOn) GameAudio.uiTick(); };
        grid.appendChild(b);
      }
      left.appendChild(grid);
    }

    if (draft.flavour === "myteam") {
      left.appendChild(head("YOUR SECOND DRIVER"));
      left.appendChild(el("div", "cr-note",
        "You own the team and drive one of its two cars. The other seat is a hire, "
        + "and you pay their salary every round out of the same balance that "
        + "develops the car — a quick team-mate costs you upgrades."));
      const list = el("div", "cr-teamgrid");
      for (const a of Career.freeAgents()) {
        const b = el("button", `cr-teamtile${draft.hire === a.code ? " active" : ""}`);
        b.setAttribute("aria-pressed", draft.hire === a.code ? "true" : "false");
        const sw = el("span", "cr-teamtile-sw");
        // Their pace, asked the way the race asks (driverSkill passes the TEAM's
        // tier, a custom team's is 2; DriverRatings.HIRES makes the answer the
        // same whatever tier), so the number on the tile is the number you get.
        const custom = teamById("custom");
        const r = DriverRatings.get(a.code, custom ? custom.tier : 2);
        sw.style.background = G.cssCol([0.2 + r.pace / 200, 0.5, 0.9 - r.pace / 300]);
        b.append(sw, el("span", "cr-teamtile-name", a.name),
          el("span", "cr-teamtile-meta",
            `PACE ${r.pace} · CRAFT ${r.craft} · ${a.ask} cr / round`));
        b.onclick = () => { draft.hire = a.code; buildSetupPanes(); if (G.soundOn) GameAudio.uiTick(); };
        list.appendChild(b);
      }
      left.appendChild(list);
    }

    right.appendChild(head(draft.flavour === "myteam" ? "TEAM PRINCIPAL" : "YOUR DRIVER"));
    const form = el("div", "cr-form");
    const err = draftFieldErr || {};
    const addField = (label, value, maxlen, onInput, type, errKey) => {
      const wrap = el("label", "cr-field");
      wrap.appendChild(el("span", "cr-field-lbl", label));
      const input = document.createElement("input");
      input.type = type || "text";
      input.value = value;
      if (maxlen) input.maxLength = maxlen;
      input.className = "cr-input";
      const msg = errKey && err[errKey];
      if (msg) input.setAttribute("aria-invalid", "true");
      input.oninput = () => {
        onInput(input.value);
        if (errKey && draftFieldErr) delete draftFieldErr[errKey];
      };
      wrap.appendChild(input);
      if (msg) {
        const note = el("div", "cr-note", msg), group = el("div");
        note.id = `cr-error-${errKey}`;
        input.setAttribute("aria-describedby", note.id);
        note.setAttribute("role", "alert");
        group.append(wrap, note); // Keep the description outside the input's label.
        form.appendChild(group);
      } else form.appendChild(wrap);
      return input;
    };
    addField("NAME", draft.name, 22, (v) => { draft.name = v; }, "text", "name");
    addField("CODE", draft.code, 3, (v) => { draft.code = v.toUpperCase(); }, "text", "code");
    const numIn = addField("NUMBER", draft.num == null || Number.isNaN(draft.num) ? "" : String(draft.num), 2, (v) => {
      const t = String(v).trim();
      if (!t) { draft.num = null; return; }
      // Read the whole numeric value: parseInt turned 1e2 and 1.5 into 1,
      // bypassing draftErrors' integer/range gate. Integral 1e1 means 10.
      const n = Number(t);
      draft.num = Number.isFinite(n) ? n : null;
    }, "number", "num");
    numIn.min = "1"; numIn.max = "99";
    right.appendChild(form);

    if (draft.flavour === "driver") {
      const team = teamById(draft.teamId);
      if (team) {
        right.appendChild(head("THE SEAT"));
        const seats = el("div", "cr-seats");
        team.drivers.forEach((d, i) => {
          const b = el("button", `cr-seat${draft.seat === i ? " active" : ""}`);
          b.setAttribute("aria-pressed", draft.seat === i ? "true" : "false");
          b.append(el("span", "cr-seat-role", i === 0 ? "LEAD SEAT" : "SECOND SEAT"),
            el("span", "cr-seat-who", `replaces ${d.name}`));
          b.onclick = () => { draft.seat = i; buildSetupPanes(); if (G.soundOn) GameAudio.uiTick(); };
          seats.appendChild(b);
        });
        right.appendChild(seats);
        const mate = team.drivers[draft.seat === 0 ? 1 : 0];
        if (mate) right.appendChild(el("div", "cr-note",
          `Your team-mate will be ${mate.name}. Most of your race objectives are measured against them.`));

        right.appendChild(head("YOUR PROMISE"));
        right.appendChild(el("div", "cr-note",
          "Tell them where you will finish this season. A bolder promise pays more "
          + "reputation when you keep it and costs more when you miss — and reputation "
          + "is what decides which seats will talk to you next winter."));
        right.appendChild(ambitionPicker(draft.amb, (i) => { draft.amb = i; buildSetupPanes(); }));
      }
    }

    // THE CALENDAR every season of this save races (Career.start stamps it as
    // calSet): the real 2026 season by default, the original 24-round list on request.
    right.appendChild(head("CALENDAR"));
    const cals = el("div", "cr-seats");
    const realN = typeof SeasonCal !== "undefined" && SeasonCal.presetIds ? SeasonCal.presetIds("real2026").length : 0;
    for (const [id, label, who] of [
      ["real2026", "2026 REAL", `${realN} rounds, as the 2026 season ran`],
      ["24", "24-ROUND", `${Tracks.SEASON.length} rounds, the original Apex 26 calendar`],
    ]) {
      if (id === "real2026" && (!realN || realN !== SeasonCal.REAL_2026.length)) continue;   // whole, or not offered
      const on = (draft.calendar === "24" ? "24" : "real2026") === id;
      const b = el("button", `cr-seat${on ? " active" : ""}`);
      b.type = "button";
      b.setAttribute("aria-pressed", on ? "true" : "false");
      b.append(el("span", "cr-seat-role", label), el("span", "cr-seat-who", who));
      b.onclick = () => { draft.calendar = id; buildSetupPanes(); if (G.soundOn) GameAudio.uiTick(); };
      cals.appendChild(b);
    }
    right.appendChild(cals);

    right.appendChild(head("BEFORE YOU START"));
    const learn = el("button", "cr-card cr-record");
    learn.id = "cr-learn";
    learn.append(
      el("span", "cr-record-line", draft.flavour === "myteam"
        ? "What owning a team involves"
        : "What a driver career involves"),
      el("span", "cr-record-cta", draft.flavour === "myteam" ? "HOW MY TEAM WORKS" : "HOW CAREER WORKS"));
    learn.onclick = () => { if (G.soundOn) GameAudio.uiSelect(); openGuide(draft.flavour); };
    right.appendChild(learn);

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
    $("cr-title").textContent = `CAREER ${c.year}`;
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
        row("Salary", `${c.deal.salary} cr / round`),
        row("Points bonus", `${c.deal.bonusPt} cr / point`));
      left.appendChild(card);
    }

    left.appendChild(head("THE CAR"));
    const carCard = el("div", "cr-card");
    const fittedCost = Parts.getCost(c.fitted, team);
    carCard.append(
      row("Parts owned", `${c.owned.length} of ${totalOptions()}`),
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
    if (c.flavour === "myteam" && c.roster && c.roster.length) {
      left.appendChild(head("THE TEAM"));
      const teamCard = el("div", "cr-card");
      teamCard.appendChild(row("Car 1", c.driver.name + " (you)"));
      for (const d of c.roster) {
        teamCard.appendChild(row("Car 2", d.name));
        teamCard.appendChild(row("Salary", d.salary + " cr / round"));
        teamCard.appendChild(row("Contract", d.left + (d.left === 1 ? " season" : " seasons")));
      }
      left.appendChild(teamCard);
    }

    left.appendChild(head("CAREER RECORD"));
    const rec = careerTotals();
    const recBtn = el("button", "cr-card cr-record");
    recBtn.id = "cr-history";
    recBtn.append(
      el("span", "cr-record-line",
        rec.seasons + (rec.seasons === 1 ? " season" : " seasons")
        + " · " + rec.wins + (rec.wins === 1 ? " win" : " wins")
        + " · " + rec.podiums + (rec.podiums === 1 ? " podium" : " podiums")
        + (rec.titles ? " · " + rec.titles + (rec.titles === 1 ? " title" : " titles") : "")),
      el("span", "cr-record-cta", "SEASON BY SEASON"));
    recBtn.onclick = () => { if (G.soundOn) GameAudio.uiSelect(); openHistory(); };
    left.appendChild(recBtn);

    const used = Career.slots().filter((s) => s.used).length;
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

    // A disabled door says WHY. A greyed upgrade card with no reason on it is
    // a dead end — the balance is a header away, and a title alone never
    // shows on touch — so the shortfall rides on the affordance line
    // (.cr-record-cta wraps; it carries no nowrap, so it cannot truncate).
    const shortBy = (cost) => (Career.freeMoney() ? 0 : Math.max(0, cost - st.money));
    const shortNote = (n) => (n > 0 ? "  ·  SHORT " + I18n.n(n) + " cr" : "");
    if (st.facilityCost != null) {
      const fac = el("button", "cr-card cr-record");
      fac.id = "cr-facility";
      planningFactory = fac;
      const fShort = shortBy(st.facilityCost);
      fac.disabled = fShort > 0;
      if (fShort > 0) fac.title = "Needs " + I18n.n(fShort) + " cr more than you have";
      fac.append(
        el("span", "cr-record-line", "Upgrade the factory · " + I18n.n(st.facilityCost) + " cr"),
        el("span", "cr-record-cta", "COST " + I18n.n(st.facilityCost) + " cr  ·  LEVEL " + st.facility + " → " + (st.facility + 1)
          + "  ·  −" + Math.round((st.facilityDiscount + 0.05) * 100) + "% RESEARCH" + shortNote(fShort)));
      fac.onclick = () => {
        if (!Career.upgradeFacility()) { saveRefused(); return; }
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
      if (bShort > 0) cap.title = "Needs " + I18n.n(bShort) + " cr more than you have";
      cap.append(
        el("span", "cr-record-line", "Raise the fitted cap · " + I18n.n(st.budgetCost) + " cr"),
        el("span", "cr-record-cta", "COST " + I18n.n(st.budgetCost) + " cr  ·  LEVEL " + st.budgetLvl + " → " + (st.budgetLvl + 1)
          + "  ·  CAP " + I18n.n(st.budget) + " cr" + shortNote(bShort)));
      cap.onclick = () => {
        // Refused (save conflict, storage full): repaint from the save, which shows why (#5575).
        if (!Career.upgradeBudget()) { saveRefused(); if (G.soundOn) GameAudio.uiReject(); build(); return; }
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
    guideBtn.append(
      el("span", "cr-record-line", c.flavour === "myteam"
        ? "Running a team: money, the hire, the car"
        : "Contracts, money, upgrades and the climb"),
      el("span", "cr-record-cta", c.flavour === "myteam" ? "HOW MY TEAM WORKS" : "HOW CAREER WORKS"));
    guideBtn.onclick = () => { if (G.soundOn) GameAudio.uiSelect(); openGuide(c.flavour); };
    left.appendChild(guideBtn);

    if (st.hire) {
      const h = st.hire;
      const hireHeading = head(h.kind === "left" ? "YOUR DRIVER HAS GONE" : "YOUR DRIVER IS OUT OF CONTRACT");
      hireHeading.id = "cr-hire-heading";
      hireHeading.tabIndex = -1;
      right.appendChild(hireHeading);
      right.appendChild(el("div", "cr-note", h.kind === "left"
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
    const entries = Object.entries(c.season.pts).sort((a, b) =>
      (typeof SeasonCal !== "undefined" && SeasonCal.rank) ? SeasonCal.rank(c.season, a[0], b[0]) : b[1] - a[1]).slice(0, 5);
    if (entries.length) {
      right.appendChild(head("CHAMPIONSHIP"));
      entries.forEach(([driverId, pts], i) => {
        const teamId = driverId.split(":")[0];
        const dTeam = teamById(teamId);
        const isYou = teamId === c.team && (driverId.split(":")[1] | 0) === c.seat;
        const r = el("div", "res-row" + (isYou ? " you" : ""));
        const sw = el("span", "res-swatch");
        sw.style.background = G.cssCol(dTeam ? dTeam.color : [0.5, 0.5, 0.5]);
        r.append(el("span", "res-pos", String(i + 1)), sw,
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
    if (typeof CareerPlanningUI !== "undefined") CareerPlanningUI.append({ left, objective: planningObjective, factory: planningFactory, rebuild: build, el, row });
    $("cr-go").disabled = Career.conflicted();
    $("cr-garage").hidden = false;
    if (typeof CareerExperience !== "undefined") CareerExperience.mount(G, c, st, team);
  }

  function showOfferPreview(index) {
    const preview = Career.offerPreview(index); if (!preview) return;
    const body = $("co-body"); body.textContent = "";
    body.appendChild(head(preview.moving ? "COMPARE YOUR MOVE" : "COMPARE YOUR RENEWAL"));
    const card = el("div", "cr-card");
    card.append(row("Team", preview.teamName), row("Teammate", preview.teammate ? preview.teammate.name + " · " + preview.teammate.code : "No second seat"),
      row("Term", preview.deal.years + " seasons"), row("Salary / point bonus", preview.deal.salary + " / " + preview.deal.bonusPt + " cr"),
      row("Goal", Career.goalLabel(preview.deal.goal)), row("Fitted budget cap", preview.currentCap + " → " + preview.cap + " cr"),
      row("Retained credits / facility", preview.retained.money + " cr / level " + preview.retained.facility));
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
    const sign = el("button", "sel-edit", "SIGN CONTRACT"); sign.type = "button";
    const cancel = el("button", "sel-edit", "CANCEL"); cancel.type = "button";
    const status = el("p", "cg-p"); status.setAttribute("role", "status");
    sign.onclick = () => { if (Career.acceptOffer(index, preview)) { closeOffers(); G.openCareer(); return; }
      if (saveRefused()) { status.textContent = I18n.t("career.offer.notSaved", null, "Not saved — the contract is unsigned. Try again."); return; }
      status.textContent = I18n.t("career.offer.changed", null, "The offer changed. Cancel and compare it again."); sign.disabled = true; };
    cancel.onclick = () => backToOffers();
    body.append(card, sign, cancel, status);
    previewing = index; $("co-back").textContent = I18n.t("career.back", null, "BACK");
    body.scrollTop = 0; cancel.focus({ preventScroll: true });
  }
  // The preview is a step INSIDE the sheet: CANCEL, BACK and Escape (data-esc-close
  // clicks #co-back) return to the list with focus on the offer just compared;
  // only the list's DECIDE LATER closes the sheet (#5073).
  function backToOffers() {
    const i = previewing;
    buildOffers();
    const rows = $("co-body").querySelectorAll(".co-offer");
    const t = rows[i] || rows[0] || $("co-back");
    if (t) t.focus({ preventScroll: true });
  }

  function buildOffers() {
    const c = Career.data();
    const body = $("co-body");
    body.textContent = "";
    previewing = -1;
    const hasOffers = !!c.offers?.length;
    $("co-back").textContent = hasOffers ? I18n.t("career.offers.later", null, "DECIDE LATER") : I18n.t("career.review.done", null, "DONE");
    const past = c.history[c.history.length - 1];
    $("co-title").textContent = past ? I18n.t("career.season.review", {year: past.year}, "{year} SEASON REVIEW") : I18n.t("career.go.reviewSeason", null, "REVIEW SEASON");

    if (past) body.appendChild(el("p", "cr-note", "Drivers P" + past.pos + " · Constructors P" + past.cPos));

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
          o.salary + " cr / round"),
        el("span", "co-offer-terms", Career.goalLabel(o.goal)));
      b.onclick = () => {
        if (G.soundOn) GameAudio.uiSelect();
        showOfferPreview(i);
      };
      body.appendChild(b);
    });

    const stEra = Career.state() && Career.state().era;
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
      g.appendChild(row("You finished", "P" + c.goalResult.pos));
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

  function openOffers() { Log.info("ui", "CareerUI.openOffers"); buildOffers(); $("career-offers").hidden = false; }
  function closeOffers() { Log.info("ui", "CareerUI.closeOffers"); $("career-offers").hidden = true; }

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
    const t = {
      // The year in progress counts: you are living a season, not waiting for one.
      seasons: tally.seasons + 1,
      starts: (tally.starts ?? tally.seasons * Career.roundsTotal()) + live.length,
      wins: tally.wins + live.filter((r) => r.p === 1).length,
      podiums: tally.podiums + live.filter((r) => r.p <= 3).length,
      points: tally.pts + ((c && c.season.pts[me]) || 0),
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

    body.appendChild(head("CAREER TOTALS", "ch-totals"));
    const card = el("div", "cr-card");
    card.append(
      row("Seasons", t.seasons + " · " + c.year + " in progress"),
      row("Race starts", String(t.starts)),
      row("Wins", String(t.wins)),
      row("Podiums", String(t.podiums)),
      row("Points", t.points + " pts"),
      row("Championships", t.titles + " drivers' · " + t.cTitles + " constructors'"),
      row("Best championship", t.best ? "P" + t.best + " in " + t.bestYear : "no season finished yet"),
      row("Teams driven for", t.teams.map(teamName).join(", ")));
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

  function openHistory() { buildHistory(); $("career-history").hidden = false; }
  function closeHistory() { $("career-history").hidden = true; }

  function row(k, v) {
    const r = el("div", "cr-row");
    r.append(el("span", "cr-row-k", k), el("span", "cr-row-v", v));
    return r;
  }
  function totalOptions() {
    return Parts.CATALOG.reduce((n, cat) => n + cat.options.length, 0);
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
      delete $("cr-inner").dataset.pickerMode;
      if (picking) { draft = null; buildSlotPanes(); }
      else if (Career.active()) { draft = null; buildHubPanes(); }
      else if (draft) buildSetupPanes();
      else buildSlotPanes();
      $("cr-garage").disabled = false;
      showWriterStatus();
    });
    // The foot button must say where it GOES: from the hub's CAREER MODES door
    // it returns to the HUB; from the title it is MAIN MENU. Labelling MAIN MENU
    // then opening CAREER 2026 was the lying label Esc also followed (data-esc-close).
    // The NEW CAREER wizard steps back to its slot list, so it says BACK too.
    const back = $("cr-back");
    const stepsBack = (picking && slotsOrigin === "hub" && Career.active()) || (!picking && !!draft && !Career.active());
    if (back) back.textContent = stepsBack ? I18n.t("career.back", null, "BACK") : I18n.t("career.mainMenu", null, "MAIN MENU");
    ScrollFade.refresh();
  }

  function openHub() {
    Log.info("ui", "CareerUI.openHub");
    ++backupReadGeneration;
    picking = false;
    slotsOrigin = "hub";
    armedDelete = "";
    armedImport = ""; pendingImport = null;
    draftFieldErr = null;
    build();
    $("career").hidden = false;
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
    $("career").hidden = false;
  }
  // close() is the one exit every path shares, so it is where the screen's
  // TRANSIENT state dies: the NEW CAREER draft, the slot it was borrowed from,
  // and an armed DELETE?. Not only draftFrom: a draft abandoned at the MAIN
  // MENU button would come back as NEW CAREER on the next openHub() with no
  // career live, and an armed DELETE? would come back armed, one tap from
  // deleting a save with no warning (the hazard #ss-apply's disarm comment
  // in season-ui.js describes).
  function close() {
    Log.info("ui", "CareerUI.close");
    ++backupReadGeneration;
    $("career").hidden = true;
    // A draft abandoned on any route out (a refused START sent it to the picker,
    // whose BACK lands here with draft already cleared) gives the borrowed EMPTY
    // slot back: left live, the title showed no career and a reload re-homed it.
    if (draftFrom && !Career.active()) Career.useSlot(draftFrom.flavour, draftFrom.i);
    draft = null; draftFrom = null; armedDelete = "";
    armedImport = ""; pendingImport = null;
    draftFieldErr = null;
    slotsOrigin = "title";
  }

  // NEW CAREER field gate — empty name, non-3-letter code, number outside 1–99
  // must not write a save. Career.start() would otherwise fill defaults.
  function draftErrors(d) {
    const out = {};
    if (!d || !String(d.name || "").trim()) out.name = "Enter a name";
    const code = String(d && d.code || "").trim().toUpperCase();
    if (!/^[A-Z]{3}$/.test(code)) out.code = "Code must be 3 letters";
    // Ratings are keyed by code: a grid or hire code would race on that driver's ratings.
    else if (typeof DriverRatings !== "undefined" && (Object.hasOwn(DriverRatings.BASE, code) || Object.hasOwn(DriverRatings.HIRES, code))) out.code = "Code already on the grid";
    const n = d && d.num;
    if (!Number.isInteger(n) || n < 1 || n > 99) out.num = "Number must be 1–99";
    return out;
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
    // the slot list it was opened from, restoring the borrowed live slot.
    if (draft && !Career.active()) {
      if (draftFrom) { Career.useSlot(draftFrom.flavour, draftFrom.i); draftFrom = null; }
      draft = null; draftFieldErr = null; picking = true;
      build(); return;
    }
    // (build() retitles this button per state — see buildSlotPanes/buildHubPanes.)
    close();
    els.overlay.hidden = false;
    G.flow = "gp"; G.session = "race";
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
    if (writerRefused()) return;
    if (Career.hirePending()) { $("cr-hire-heading")?.focus(); return; }
    if (G.soundOn) GameAudio.uiSelect();
    // The picker comes first: a career is normally LOADED while it is open (you
    // are choosing another one), so the "no career yet" branch below would never
    // be reached and NEW CAREER would silently go racing instead.
    if (!Career.active()) {
      if (!draft) return;   // #cr-go is hidden on the slot picker (no draft yet); a click by id there threw on draft.flavour (F3)
      const errs = draftErrors(draft);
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
      // start() REFUSES (null) on a full set with no slot named: the picker makes the
      // replacement the player's call; draftFrom stays so BACK works.
      if (!Career.start(draft)) {   // draft.slot, when the picker set one
        const full = draft.slot == null && Career.firstFree(draft.flavour) < 0;
        if (!full && saveRefused()) return;
        openSlots(slotsOrigin);
        if (full) announce("ALL THREE SLOTS ARE IN USE — DELETE ONE TO START A NEW CAREER");
        return;
      }
      draftFrom = null;             // committed: the new slot IS the live one now
      G.openCareer();          // re-enters the hub with the save in place
      return;
    }
    const c = Career.data();
    if (c.offers && c.offers.length) { openOffers(); return; }
    // AND RE-POINT THE CIRCUIT. rollover() resets season.round to 0 but nothing
    // here refreshes G.trackIdx, and the only two career writers of it are
    // openCareer() and the results screen's NEXT — neither of which runs on this
    // path. NEXT left trackIdx clamped to the LAST circuit while round was 24,
    // so round 1 of the new season loaded the previous season's finale while the
    // hub header read "ROUND 1 · <opener>". Points still bank as round 0, so the
    // standings were right and only the track was wrong, and round 2 onward
    // self-corrected — which is why it never looked like a bug worth chasing.
    // It bites every MY TEAM season (makeOffers returns [] for myteam) and any
    // driver season entered on a multi-year deal; a driver who must accept an
    // offer is rescued by acceptOffer's openCareer().
    if (Career.seasonDone()) { if (!Career.rollover()) { saveRefused(); build(); return; } G.trackIdx = Career.trackIndex(); build(); openOffers(); return; }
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
return { create };
})();
Object.freeze(CareerScreen);
