/* Apex 26 — LayoutPresets: one tap, the whole UI's layout, LIVE (gap G9 of
   the 2026-10-30 UI layout program).

   SETTINGS › APPEARANCE › LAYOUT PRESET is one SettingRow (‹ VALUE ›) this file
   builds at runtime above the Appearance Studio. A preset is DATA — rows of
   [screen, knob, value] over knobs that already exist — applied through each
   owner's own public setters, so nothing reloads and every fold stays the one
   home of its knob:
     - ScreenLooks.set / reset   (js/ui/screen-looks.js: pause, datahub, select,
       race, career, garage, designer, popups)
     - PauseOpts.setLayout / setSide / setDim   (screen "pauseOpts")
     - TitleLayout is NOT managed: no preset, SHIPPED included, moves or resets a
       custom main-menu layout (#5060); TITLE LAYOUT › RESET is its one reset
   Every preset starts from SHIPPED (every managed knob at its default), so a
   preset is the same picture whatever was set before. CONFIRM QUIT is a safety
   behaviour, not a look, and is never touched; text size and UI SCALE are
   readability prefs (AppearanceStudio's PRESET_PRESERVE) and are left alone.

   Values come from the 844x390 touch look-diff (artifacts/look-diff/report.md,
   2026-10-30): only values that report measured VISIBLE; nothing it marked
   DEAD or SUBTLE.

   STATE: apex26.layoutPreset holds the last preset applied (null = none). The
   row reads it ONLY while the live knobs still equal that preset — compare on
   read — so the first knob moved anywhere shows CUSTOM, with no hook in the
   owners. Untouched installs read SHIPPED. GameStore.store.subscribe repaints.

   UNDO: before every apply the managed state is snapshotted; the note names
   the previous state and UNDO restores it exactly (a CUSTOM one included).
   SHIPPED is also the first option, one ‹ away from THUMB.

   LAZY_UI_PRESETS: js/ui/settings-tabs.js loads this file when APPEARANCE is
   first entered. Everything it reads (GameStore, SettingRow, ScreenLooks,
   PauseOpts, TitleLayout) is FULL, but each is still typeof-guarded: an
   unknown screen / knob / value is skipped with a Log.warn, never thrown. */
const LayoutPresets = (function () {
  "use strict";

  const KEY = "layoutPreset";   // apex26.layoutPreset — json: "shipped" | "thumb" | "compact" | "big" | unset
  const ROW = "pm-layoutpreset";
  const PAUSE_KNOBS = Object.freeze({
    layout: Object.freeze({ set: "setLayout", read: "layoutMode", list: "LAYOUTS", def: "grid", key: "pauseLayout" }),
    side: Object.freeze({ set: "setSide", read: "sideMode", list: "SIDES", def: "centre", key: "pauseSide" }),
    dim: Object.freeze({ set: "setDim", read: "dimMode", list: "DIMS", def: "full", key: "pauseDim" }),
  });
  // Arranged screens (ScreenPlacement) are part of every preset's picture: each preset starts shipped (#14142 H9).
  const PLACE_KEY = "screenPlacement";
  const placed = () => { const v = store() ? store().get(PLACE_KEY, null) : null; return !!(v && v.screens && Object.keys(v.screens).length); };
  // v1 is this build's schema; a blob from a newer build is kept, never cleared by a preset (#15166).
  const placementNewer = () => { const raw = store() ? store().get(PLACE_KEY, null) : null; return !!(raw && typeof raw === "object" && Number(raw.v) > 1); };
  const row = (screen, knob, value) => Object.freeze([screen, knob, value]);
  const PRESETS = Object.freeze([
    Object.freeze({ id: "shipped", name: "SHIPPED", note: "Every screen looks and sits as it ships. Your main-menu layout stays yours.", set: Object.freeze([]) }),
    Object.freeze({ id: "thumb", name: "THUMB", note: "Two-thumb phone grip: the pause menu is a strip on the right edge, pop-ups and the circuit strip sit low, buttons are taller.",
      set: Object.freeze([
        row("pauseOpts", "layout", "sidebar"), row("pauseOpts", "side", "right"),
        row("popups", "vpos", "bottom"), row("popups", "btn", 150),
        row("select", "strip", "bottom"), row("select", "btn", 150),
        row("race", "btn", 150), row("garage", "btn", 150),
        row("career", "density", "roomy"),
      ]) }),
    Object.freeze({ id: "compact", name: "COMPACT", note: "Denser screens: smaller buttons and tiles, more rows on screen.",
      set: Object.freeze([
        row("pauseOpts", "layout", "compact"), row("pause", "gap", 0),
        row("select", "rows", "2"), row("select", "tile", 70), row("select", "btn", 80),
        row("race", "density", "tight"), row("race", "btn", 80),
        row("popups", "btn", 80), row("garage", "btn", 80),
        row("designer", "profile", "short"),
      ]) }),
    Object.freeze({ id: "big", name: "BIG", note: "Larger buttons and tiles, roomier sheets. TEXT SIZE and UI SIZE stay yours.",
      set: Object.freeze([
        row("pauseOpts", "layout", "list"), row("pause", "btn", 150),
        row("select", "btn", 150), row("select", "tile", 160),
        row("race", "btn", 150),
        row("popups", "btn", 150), row("popups", "density", "roomy"),
        row("garage", "btn", 150), row("garage", "pw", 150),
        row("career", "density", "roomy"),
      ]) }),
  ]);
  const BY_ID = {};
  for (const p of PRESETS) BY_ID[p.id] = p;
  const nameOf = (id) => (id === "custom" ? "CUSTOM" : BY_ID[id] ? BY_ID[id].name : String(id).toUpperCase());

  // Script-scope `const` globals are not window properties: typeof each by name.
  const PRESENT = {
    GameStore: () => typeof GameStore !== "undefined" && !!GameStore,
    SettingRow: () => typeof SettingRow !== "undefined" && !!SettingRow,
    ScreenLooks: () => typeof ScreenLooks !== "undefined" && !!ScreenLooks,
    PauseOpts: () => typeof PauseOpts !== "undefined" && !!PauseOpts,
    TitleLayout: () => typeof TitleLayout !== "undefined" && !!TitleLayout,
    Log: () => typeof Log !== "undefined" && !!Log,
  };
  const has = (name) => PRESENT[name]();
  const store = () => (has("GameStore") && GameStore.store) || null;
  const doc = typeof document !== "undefined" ? document : null;
  const byId = (id) => (doc ? doc.getElementById(id) : null);
  const warn = (msg) => { if (has("Log")) Log.warn("ui", "LayoutPresets: " + msg); };
  const screens = () => (has("ScreenLooks") && ScreenLooks.SCREENS) || [];
  const lookOf = (id) => { for (const s of screens()) if (s.id === id) return s; return null; };
  const knobIn = (s, k) => { for (const n of s.knobs) if (n.k === k) return n; return null; };

  /** Is [screen, knob, value] a knob that exists, at a legal value? Returns the
   *  value to write, or undefined (with a Log.warn) to skip the row. */
  function legal(screen, k, v) {
    if (screen === "pauseOpts") {
      const pk = Object.hasOwn(PAUSE_KNOBS, k) ? PAUSE_KNOBS[k] : null;
      if (!pk || !has("PauseOpts")) { warn("unknown knob pauseOpts." + k + " skipped"); return undefined; }
      if (!(PauseOpts[pk.list] || []).some(([id]) => id === v)) { warn("pauseOpts." + k + " has no value " + v + " — skipped"); return undefined; }
      return v;
    }
    const s = lookOf(screen), n = s && knobIn(s, k);
    if (!n) { warn("unknown knob " + screen + "." + k + " skipped"); return undefined; }
    if (n.kind === "cycle" && !n.values.some(([id]) => id === v)) { warn(screen + "." + k + " has no value " + v + " — skipped"); return undefined; }
    if (n.kind === "range" && !(typeof v === "number" && v >= n.min && v <= n.max)) { warn(screen + "." + k + " " + v + " is out of range — skipped"); return undefined; }
    return v;
  }

  /** The full managed picture a preset means: "screen.knob" -> value. */
  function expected(id) {
    const p = BY_ID[id];
    if (!p) return null;
    const out = {};
    for (const s of screens()) for (const n of s.knobs) out[s.id + "." + n.k] = ScreenLooks.shipDef(s.id, n.k);   // a phone ships its own values (#5358)
    if (has("PauseOpts")) for (const k in PAUSE_KNOBS) out["pauseOpts." + k] = PAUSE_KNOBS[k].def;
    for (const [screen, k, v] of p.set) {
      const ok = legal(screen, k, v);
      if (ok !== undefined) out[screen + "." + k] = ok;
    }
    return out;
  }
  function actual() {
    const out = {};
    for (const s of screens()) {
      const l = ScreenLooks.read(s.id);
      for (const n of s.knobs) out[s.id + "." + n.k] = l[n.k];
    }
    if (has("PauseOpts")) for (const k in PAUSE_KNOBS) out["pauseOpts." + k] = PauseOpts[PAUSE_KNOBS[k].read]();
    return out;
  }
  /** Do the live knobs equal preset `id`'s picture? */
  function matches(id) {
    const want = expected(id);
    if (!want) return false;
    if (placed()) return false;
    const got = actual();
    for (const k in want) if (got[k] !== want[k]) return false;
    return true;
  }
  /** What the row shows: the recorded preset while it still holds, SHIPPED for
   *  an untouched UI, otherwise CUSTOM. */
  function current() {
    const st = store();
    const rec = st ? st.get(KEY, null) : null;
    if (rec && BY_ID[rec] && matches(rec)) return rec;
    return matches("shipped") ? "shipped" : "custom";
  }

  // ── writing, through the owners' setters only ────────────────────────────
  function setKnob(screen, k, v) {
    if (screen === "pauseOpts") {
      const pk = PAUSE_KNOBS[k];
      if (PauseOpts[pk.read]() !== v) PauseOpts[pk.set](v);   // setters peek the card: only on a change
      return;
    }
    if (ScreenLooks.read(screen)[k] !== v) ScreenLooks.set(screen, k, v);
  }
  function resetAll() {
    for (const s of screens()) if (!ScreenLooks.isShipped(s.id)) ScreenLooks.reset(s.id);
    if (has("PauseOpts")) for (const k in PAUSE_KNOBS) setKnob("pauseOpts", k, PAUSE_KNOBS[k].def);
    if (placed() && !placementNewer()) store().set(PLACE_KEY, undefined);   // removed, as ScreenPlacement clears it
  }
  /** The managed state, in owner terms, for UNDO. */
  function snapshot() {
    const st = store();
    const snap = { label: current(), preset: st ? st.get(KEY, null) : null, looks: {}, pause: {}, title: null, place: st ? st.get(PLACE_KEY, null) : null };
    for (const s of screens()) snap.looks[s.id] = ScreenLooks.read(s.id);
    if (has("PauseOpts")) for (const k in PAUSE_KNOBS) snap.pause[k] = PauseOpts[PAUSE_KNOBS[k].read]();
    if (has("TitleLayout")) snap.title = TitleLayout.all();
    return snap;
  }
  function restore(snap) {
    resetAll();
    for (const id in snap.looks) {
      const s = lookOf(id);
      if (!s) continue;
      for (const n of s.knobs) setKnob(id, n.k, snap.looks[id][n.k]);   // setKnob writes only a difference
    }
    for (const k in snap.pause) if (Object.hasOwn(PAUSE_KNOBS, k)) setKnob("pauseOpts", k, snap.pause[k]);
    if (snap.place) store().set(PLACE_KEY, snap.place);
  }

  // Compare both the cached owners and uncached bytes. A storage event may
  // still be queued when the player taps UNDO in this tab.
  function checkpoint() {
    const st = store();
    if (!st.keyRevision || !st.raw || !st.getStored || !st.sessionKeys) return null;
    const session = new Set(st.sessionKeys());
    const keys = [KEY, PLACE_KEY, ...screens().map(s => s.key), ...Object.values(PAUSE_KNOBS).map(p => p.key)];
    return keys.map(key => {
      const raw = st.raw(key, { storedOnly: true });
      const cached = JSON.stringify(st.getStored(key)) ?? null;
      return { key, rev: st.keyRevision(key), raw, cached, pending: session.has(key) };
    });
  }
  let undoSnap = null, busy = false, receipt = "";
  function record(before, snap, restoring = false) {
    const after = checkpoint();
    receipt = "";
    if (!after) return true;
    const changed = after.filter((entry, i) => entry.rev !== before[i].rev);
    const missing = changed.filter(entry => entry.pending || entry.raw !== entry.cached);
    if (restoring && missing.length) snap.retry = missing.map(entry => entry.key);
    if (snap) snap.guard = after;
    if (!missing.length) {
      receipt = after.some(entry => entry.pending || entry.raw !== entry.cached)
        ? "Some layout settings could not be verified." : "Saved for this browser.";
      return true;
    }
    receipt = changed.some(entry => !missing.includes(entry)) ? "Partially saved." : "Session only.";
    return false;
  }
  /** Apply preset `id` live. Returns { applied, skipped } or null (unknown id
   *  or a missing owner — logged, never thrown). */
  function apply(id) {
    const p = BY_ID[id];
    if (!p) { warn("unknown preset " + id); return null; }
    if (!has("ScreenLooks") || !has("GameStore")) { warn("ScreenLooks / GameStore missing — nothing applied"); return null; }
    const before = snapshot(), start = checkpoint();
    let applied = 0, skipped = 0;
    busy = true;
    try {
      resetAll();
      for (const [screen, k, v] of p.set) {
        const ok = legal(screen, k, v);
        if (ok === undefined) { skipped++; continue; }
        try { setKnob(screen, k, ok); applied++; }
        catch (e) { skipped++; warn(screen + "." + k + " failed: " + (e && e.message)); }
      }
      store().set(KEY, id);
    } finally { busy = false; }
    if (before.label !== id || undoSnap?.retry) undoSnap = before;
    const keptPlacement = placementNewer() && placed();
    record(start, undoSnap);
    if (keptPlacement) receipt = "Screen arrangement saved by a newer version is kept.";
    else if (skipped || !matches(id)) receipt = "Preset incomplete.";
    paint();
    return { applied, skipped };
  }
  /** Keep a refused restore retryable, without replaying unrelated writes. */
  function undo() {
    const snap = undoSnap;
    if (!snap) return false;
    const start = checkpoint();
    if (start && (start.some(entry => !entry.pending && entry.raw !== entry.cached) ||
        JSON.stringify(start) !== JSON.stringify(snap.guard))) {
      receipt = "Layout changed. Undo stopped to protect newer settings.";
      paint();
      return false;
    }
    busy = true;
    try {
      if (snap.retry) {
        for (const key of snap.retry) store().set(key, store().getStored(key));
      } else {
        restore(snap);
        store().set(KEY, snap.preset);
      }
    } finally { busy = false; }
    const saved = record(start, snap, true);
    if (saved) undoSnap = null;
    paint();
    return saved;
  }

  // ── PORTRAIT & LANDSCAPE (#4529 part 1) ─────────────────────────────────
  // SHARED (shipped) is apex26.appearanceShapes absent: one set of values for
  // both orientations, exactly as before this row existed; any other stored
  // value, the reverted #4897's {v:1} included, reads SHARED. SEPARATE is
  // {v:2, mode:"separate", live, park}: the live keys always hold the CURRENT
  // orientation's values, so every owner keeps reading its own key, and `park`
  // holds the other orientation's SHAPE_KEYS (null until it has its own).
  // AppearanceStudio (eager) calls syncShape(now) only after SheetShape's ICB
  // classifier (body[data-shape]) has settled on `now` with the tab visible.
  // Colours, text, units, the home scene and titleLayout ({v:2, wide, tall}
  // itself) stay device-wide. SHARED again keeps the current values for both.
  const SHAPES_KEY = "appearanceShapes";
  const SHAPE_KEYS = SettingsDefaults.tagged("perShape");   // the schema's perShape tag (#7924 m5)
  const studio = () => (typeof AppearanceStudio !== "undefined" && AppearanceStudio) || null;
  const isObj = M4.isObj;
  const pick = (v) => { const o = {}; for (const k of SHAPE_KEYS) o[k] = v[k] === undefined ? null : v[k]; return o; };
  /** Any stored value -> {separate, live, park}; park is clamped like the live keys (a missing key reads shipped). */
  function normalizeShapes(raw) {
    const ok = isObj(raw) && raw.v === 2 && raw.mode === "separate", a = studio();
    return { separate: ok, live: ok && (raw.live === "wide" || raw.live === "tall") ? raw.live : null,
      park: ok && isObj(raw.park) && SHAPE_KEYS.some((k) => Object.hasOwn(raw.park, k)) && a ? pick(a.normalizeSnapshot(pick(raw.park))) : null };
  }
  const shapes = () => normalizeShapes(store() ? store().get(SHAPES_KEY, null) : null);
  /** SEPARATE only: the settled orientation is `now`. Park the outgoing values
   *  and apply the parked ones. True when values were swapped. */
  function syncShape(now) {
    const st = shapes(), a = studio(), s = store();
    if (!a || !s || !st.separate || (now !== "wide" && now !== "tall") || st.live === now) return false;
    const cur = a.snapshot(), out = pick(cur), park = st.park;
    // The shapes write rides applySnapshot's one store.batch (#7924 m4): a rotation is one summary, not 1 + up to 20 notifies.
    const prelude = () => s.set(SHAPES_KEY, { v: 2, mode: "separate", live: now, park: out });
    // A HUD layout is offsets of one screen shape (#6598): the first rotation parks it and the other shape starts shipped, not on top-bar offsets.
    if (!park && out.hudLayout) { undoSnap = null; a.applySnapshot(Object.assign(cur, { hudLayout: null }), { history: false, prelude }); paint(); return true; }
    if (!park || JSON.stringify(park) === JSON.stringify(out)) { prelude(); return false; }
    if (undoSnap) undoSnap = null;   // its snapshot is the other orientation's
    a.applySnapshot(Object.assign(cur, park), { history: false, prelude });
    paint();
    return true;
  }
  /** "separate" starts from the current values in both orientations; "shared" removes the key. */
  function setShapeMode(mode) {
    const s = store(), a = studio();
    if (!s) return false;
    if (mode !== "separate") { s.set(SHAPES_KEY, null); return true; }
    if (shapes().separate) return true;
    const now = a && a.shapeNow ? a.shapeNow() : null;
    s.set(SHAPES_KEY, { v: 2, mode: "separate", live: now, park: null });
    return true;
  }
  const ORIENT_ROW = "pm-orientation";
  const ORIENT_VALUES = [["shared", "SHARED"], ["separate", "SEPARATE"]];
  const orientNow = () => (shapes().separate ? "separate" : "shared");

  // ── the row ──────────────────────────────────────────────────────────────
  const values = () => PRESETS.map((p) => [p.id, p.name]).concat([["custom", "CUSTOM", true]]);
  let ui = null;
  function noteText(cur) {
    const what = cur === "custom" ? "Your own mix: a knob was changed after a preset."
      : (BY_ID[cur] ? BY_ID[cur].note : "");
    const hint = undoSnap && !undoSnap.retry ? " Was " + nameOf(undoSnap.label) + "." : "";
    return (receipt ? receipt + " " : "") + what + hint;
  }
  function paint() {
    if (!ui || busy) return;
    const cur = current();
    if (has("SettingRow")) SettingRow.paint(ui.row, cur);
    ui.note.textContent = noteText(cur);
    ui.undo.hidden = !undoSnap;
    if (undoSnap) ui.undo.textContent = undoSnap.retry ? "RETRY UNDO" : "UNDO · " + nameOf(undoSnap.label);
  }
  let queued = false;
  function queuePaint() {
    if (queued || busy) return;
    queued = true;
    setTimeout(() => { queued = false; paint(); }, 0);
  }
  function managed(key) {
    if (key == null || key === KEY || key === "titleLayout") return true;
    for (const k in PAUSE_KNOBS) if (PAUSE_KNOBS[k].key === key) return true;
    for (const s of screens()) if (s.key === key) return true;
    return false;
  }

  /** Build and wire the row once, above the Appearance Studio (or at the top
   *  of the panel without it). Returns the row element, or null. */
  function mount() {
    if (ui) return ui.row;
    const panel = byId("pm-panel-appearance");
    if (!panel || !has("SettingRow") || !has("ScreenLooks") || !has("GameStore")) return null;
    const built = SettingRow.build(ROW, "LAYOUT PRESET", values());
    const box = doc.createElement("div");
    box.id = ROW + "-box";
    const note = doc.createElement("p");
    note.id = ROW + "-note";
    note.className = "adv-help";
    note.setAttribute("aria-live", "polite");
    const undoBtn = doc.createElement("button");
    undoBtn.id = ROW + "-undo";
    undoBtn.type = "button";
    undoBtn.className = "adv-more-btn";
    undoBtn.hidden = true;
    undoBtn.addEventListener("click", (e) => { if (e && e.stopPropagation) e.stopPropagation(); undo(); });
    box.appendChild(built.row);
    box.appendChild(note);
    box.appendChild(undoBtn);
    const studio = byId("appearance-studio");
    const help = panel.children && panel.children[0];
    const anchor = studio && studio.parentNode === panel ? studio
      : help && help.tagName === "P" ? panel.children[1] || null : (panel.children && panel.children[0]) || null;
    panel.insertBefore(box, anchor);
    ui = { row: built.row, note, undo: undoBtn, box };
    const orient = SettingRow.build(ORIENT_ROW, "PORTRAIT & LANDSCAPE", ORIENT_VALUES);
    const orientNote = doc.createElement("p");
    orientNote.id = ORIENT_ROW + "-note";
    orientNote.className = "adv-help";
    orientNote.textContent = "SHARED: one set of sizes and screen looks for both orientations. SEPARATE: portrait and landscape each keep their own UI and HUD sizes, pause menu and screen looks on this device, starting from your current ones. Colours and text stay shared.";
    box.appendChild(orient.row);
    box.appendChild(orientNote);
    SettingRow.wire(orient.row, { values: ORIENT_VALUES, read: orientNow, write: (v) => { setShapeMode(v); } });
    SettingRow.wire(built.row, { values: values(), read: current, write: (v) => { apply(v); } });
    const st = store();
    if (st && st.subscribe) st.subscribe((c) => {
      if (managed(c && c.key)) { if (!busy) receipt = ""; queuePaint(); }
      if (c && c.key === SHAPES_KEY) SettingRow.paint(orient.row, orientNow());
    });
    SettingRow.paint(orient.row, orientNow());
    paint();
    return built.row;
  }

  if (doc) {
    try {
      if (doc.readyState === "loading") doc.addEventListener("DOMContentLoaded", mount, { once: true });
      else mount();
    } catch (e) { warn("mount failed: " + (e && e.message)); }
  }

  return Object.freeze({ KEY, PRESETS, PAUSE_KNOBS, apply, undo, current, matches, expected, mount, snapshot,
    SHAPES_KEY, SHAPE_KEYS, shapes, normalizeShapes, syncShape, setShapeMode,
    get canUndo() { return !!undoSnap; } });
})();
