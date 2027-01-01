/* Apex 26 — TrackDesigner: the TRACK DESIGNER screen (#trackdesigner), where the
   player composes a circuit — drags and inserts control points, stamps
   straights, corners, hairpins, chicanes and S-bends onto the loop, draws one
   freehand or randomises one — picks a theme, names it, and saves it into MY
   CIRCUITS (CustomTracks), then races it through the ordinary RACE / TIME TRIAL
   doors. The preview is the ENGINE's own centreline (TrackValidate), debounced
   80 ms and never mid-drag; a RED issue blocks SAVE and RACE, and a draft is
   autosaved so nothing is lost on close. Built into the shell's empty <dialog>
   on first init (the Data Hub pattern: index.html ships the Escape target and
   the heading); LAZY_EDITOR, last in the bundle, so every editor module and the
   FULL roster are present when init runs. */
const TrackDesigner = (function () {
  "use strict";
  const el = Dom.el;
  const S = TrackShape;
  const PREVIEW_MS = 80, DRAFT_MS = 600, UNDO_CAP = 100, NUDGE_MS = 500, IMPORT_MAX = 64 * 1024;
  const TOOLS = [["select", "SELECT"], ["draw", "DRAW"], ["straight", "STRAIGHT"], ["corner", "CORNER"], ["hairpin", "HAIRPIN"], ["chicane", "CHICANE"], ["sbend", "S-BEND"]];
  const MODES = Object.freeze([
    ["draw", "DRAW"],
    ["edit", "EDIT"],
    ["elevation", "ELEVATION"],
    ["scenery", "SCENERY"],
    ["test", "TEST"],
  ]);
  const STEPS = { L: 10, R: 5, deg: 5 };
  const PARAM_LABEL = { L: "LENGTH m", R: "RADIUS m", deg: "ANGLE °" };
  /** The HOW TO tab's text, one table (docs/TRACK-DESIGNER.md is the long form):
   *  STEPS in the order a first circuit is built, GESTURES per input, LIMITS. */
  const HOWTO = Object.freeze({
    STEPS: Object.freeze([
      { n: 1, title: "Start", text: "Open DRAW and use RANDOMISE for a starting circuit, START FROM… for a template, or DRAW one closed loop." },
      { n: 2, title: "Shape", text: "Open EDIT and drag a selected point to move the road; RANGE selects a whole section. UNDO restores the previous edit." },
      { n: 3, title: "Corners", text: "In EDIT, choose a corner shape and its size, then tap a point to place it. REPLACE THE SELECTED SPAN reshapes a selected section." },
      { n: 4, title: "Elevation", text: "Open ELEVATION to adjust point heights or add ROAD BRIDGES. Select a turn here; BANK ° tilts it; KERB chooses flat, sausage or rumble, and BERMS supports banked corners." },
      { n: 5, title: "Look", text: "Open SCENERY and choose a theme; LIVE SCENERY shows an overhead preview. Tune the atmosphere or place objects beside the road." },
      { n: 6, title: "Checks", text: "Open TEST and resolve red CHECKS before saving. Use FIX where a repair is available." },
      { n: 7, title: "Race and share", text: "Name your circuit and SAVE, then RACE or TIME TRIAL. SHARE copies a link; CARD / EXPORT / IMPORT move one circuit; MY CIRCUITS → EXPORT ALL / IMPORT LIBRARY backs up the collection." },
    ]),
    TASKS: Object.freeze([
      { id: "selection", title: "Select several points", mode: "edit", steps: [
        "Open EDIT or ELEVATION → SELECT POINTS → RANGE.",
        "On either view, tap the first and last points or drag between them. On desktop, click then Shift-click also works.",
        "Both views highlight the same section. Check the point count; use point numbers or FOCUS for crowded points.",
        "Use LOWER / RAISE under HEIGHT to change every selected point by the shown metres, without leaving EDIT or RANGE. Switch to POINT to move the group on the map.",
        "SELECT ALL picks the loop; CLEAR resets selection.",
      ], note: "A range includes every point between its ends in driving order; an earlier end wraps over the start line. Separate Ctrl/Cmd-click selections are not supported." },
      { id: "height", title: "Raise, lower or smooth a section", mode: "elevation", steps: [
        "HEIGHT colours the road from low purple to high yellow; the legend shows metres above sea level. Toggle HEIGHT above the map to hide it.",
        "Select one point, or use RANGE for a section, on either view. Under HEIGHT, enter a change in metres and press LOWER or RAISE; the whole selection moves together, even in EDIT.",
        "Choose POINT, then drag a selected grip up or down on the elevation strip; the selected points move together.",
        "For precision, enter POINT m / SPAN m or choose a 0.25, 1 or 5 m step and use − / +.",
        "LEVEL makes the selection the same height, SMOOTH softens its slopes, and ZERO returns it to sea level; UNDO reverses the change.",
      ], note: "Raising a range preserves its hills within the height limits; points outside the selection stay unchanged." },
      { id: "scenery", title: "Preview a theme and place scenery", mode: "scenery", steps: [
        "Open SCENERY → THEMES and choose a look; LIVE SCENERY updates the overhead map automatically.",
        "Open ATMOSPHERE to change time of day, trees and crowd; use OUTLINE when you want a clear editing map.",
        "Open OBJECTS and search or filter NATURE, TERRAIN, WATER or RACE VENUE. Choose an object, then tap a map point or enter its number; for a section, enter the start and end points.",
        "Choose LEFT, RIGHT or BOTH, set the roadside gap, then PLACE; the map updates and UNDO removes the placement.",
      ], note: "Mountains, hills, dunes and rocks decorate the ground; use ELEVATION to change the road. Landscape objects that overlap the road are hidden. RACE or TIME TRIAL opens the full 3D circuit." },
      { id: "draw", title: "Start a new loop", mode: "draw", steps: [
        "Use RANDOMISE, TRACK OF THE DAY or START FROM… for a starting circuit, or draw one closed loop on the map.",
        "Open EDIT to reshape points and corners. UNDO restores the previous circuit if you replace an unsaved design.",
      ], note: "The map, elevation profile and undo history belong to the same working circuit across all modes." },
      { id: "test", title: "Check, save and test drive", mode: "test", steps: [
        "Use the footer CHECKS button to review validation. Fix red issues before saving or racing; FIX and FIX ALL offer repairs when available.",
        "Enter a name and country, then SAVE. RACE and TIME TRIAL open the full circuit; TEST HERE starts from a selected point.",
        "In DESIGN, open SHARE & FILES for a link, picture card, export or import. MY CIRCUITS contains the saved collection.",
      ], note: "Warnings are advice. Red checks block saving and racing; navigation and UNDO remain available." },
    ]),
    GESTURES: Object.freeze([
      { input: "Touch", text: "Tap a point to select · RANGE then tap or drag to an end point on either view for a SPAN · drag a selected point or span to move · tap the road to add / double-tap to delete · press and hold for DELETE / START HERE · pinch to zoom, drag empty space to pan · on the elevation strip, tap then drag vertically (≥44 px)." },
      { input: "Mouse", text: "Click a point to select · RANGE drag selects a section without moving it · POINT drag past a short threshold moves it (a SPAN moves as a group) · click the road to add one · double-click to delete · wheel to zoom, drag empty space to pan · shift-click a second point to select the span between them." },
      { input: "Keyboard", text: "[ ] cycle points (Tab moves on) · arrows nudge the selected point or SPAN 1 m (10 m with Shift) · Delete removes the anchor · Enter stamps · Esc deselects · Ctrl/⌘Z undo · Shift+Ctrl/⌘Z redo · on the elevation strip, Up/Down set height (whole SPAN when one is selected)." },
      { input: "Gamepad", text: "The d-pad and A work every button and chip. With a point or SPAN selected, the d-pad nudges it on the canvas; B lets go of the selection, and B again closes the designer." },
    ]),
    LIMITS: "2.5–7 km a lap · 8–200 points · 24 saved circuits · no online play on your own circuits yet.",
  });
  const COACH_KEY = "designerCoached";

  let G = null, custom = null, root = null, built = false, openFlag = false, returnFocus = null;
  /** @type {((starting: boolean) => HTMLElement | void) | null} */
  let onClose = null;
  let /** @type {ReturnType<typeof DesignerCanvas.create> | null} */ cv = null, canvas = null;
  const ui = {};                       // named nodes, built once
  let lineage = 0;   // which loaded design a history entry belongs to (restore)
  let labelAsk = null;   // the open SAME CIRCUIT dialog (one at a time; close() drops it)
  let design = null, verdict = null, sel = -1, span = -1, tool = "select", mode = "edit";
  // spanArm: next pick sets the span end (touch-friendly stand-in for shift-tap).
  let spanArm = false, selectionMode = "point", /** @type {ReturnType<typeof DesignerSelection.create> | null} */ selectionPanel = null, heightStep = 1;
  let params = { L: 200, R: 60, deg: 90, dir: 1 };
  // propKind: the scenery-mode props palette selection (TrackDesignerProps.KINDS).
  let propKind = "stand", /** @type {ReturnType<typeof DesignerScenery.create> | null} */ scenery = null, sceneryView = false, /** @type {ReturnType<typeof DesignerFollowup.repairPanel> | null} */ repair = null, /** @type {ReturnType<typeof DesignerBridges.create> | null} */ bridges = null, /** @type {ReturnType<typeof DesignerWorkspace.create> | null} */ workspace = null, seatFootFn = null;
  const undo = [], redo = [];
  let replacementGeneration = 0, lifecycleWired = false;
  let libraryImportGeneration = 0, libraryImportPlan = null;
  let previewT = 0, draftT = 0, confirmDel = null, msgT = 0, msgIsHint = false;
  // savedSnap: the design as last saved or loaded unchanged from MY CIRCUITS — anything else is unsaved
  // work a load must not drop. nudge: the arrow-key run one undo entry covers.
  // checksSaid: the red/amber counts last announced through ui.msg.
  let savedSnap = null, nudge = null, checksSaid = null;
  // ctxAt: the point the canvas's press-and-hold row acts on (-1 = hidden).
  // randomisedOnOpen: this visit began on a fresh RANDOMISE (the coach card says so).
  let ctxAt = -1, randomisedOnOpen = false;
  // Storage refused the last write of the draft / of the design stash() replaced (#15804).
  let draftRefused = false, prevRefused = false;
  // The same refusal with the work safe in MY CIRCUITS: the draft on disk is an older one (#15958).
  let draftStale = false;
  const STALE_TEXT = "Saved to MY CIRCUITS. Storage refused the draft copy: after a reload, open it from MY CIRCUITS, not the older draft";

  // ── helpers ───────────────────────────────────────────────────────────────
  const tick = () => { if (G && G.soundOn && typeof GameAudio !== "undefined" && GameAudio.uiTick) GameAudio.uiTick(); };
  const selectSnd = () => { if (G && G.soundOn && typeof GameAudio !== "undefined" && GameAudio.uiSelect) GameAudio.uiSelect(); };
  const copy = (d) => JSON.parse(JSON.stringify(d));
  const lattice = (pts) => pts.map((p) => [CustomTracks.q(p[0]), CustomTracks.q(p[1])]);
  const fmtKm = (m) => DesignerProfile.fmtKm(m);
  const fmtLap = (s, empty = "—", decimals = 1) => Dom.fmtLap(s, empty, decimals, true);
  function blank() {
    // kerbStyle / berms omitted at defaults (flat + berms on) so content ids match older saves.
    return { name: "MY CIRCUIT", seed: (Date.now() % 4294967296) >>> 0, theme: TrackThemes.ORDER[0], baseHW: 7, pts: [], heights: [], hwZones: [], bankZones: [], elevations: [], bridges: [], turns: [], lengthM: 0 };
  }
  const KERB_STYLES = (typeof CustomTracks !== "undefined" && CustomTracks.KERB_STYLES) || ["flat", "sausage", "rumble"];
  const hasSpan = () => !!design && sel >= 0 && span >= 0 && sel !== span && sel < design.pts.length && span < design.pts.length;
  function kerbOf(d) {
    const v = d && d.kerbStyle;
    return KERB_STYLES.includes(v) ? v : "flat";
  }
  function bermsOn(d) { return !(d && d.berms === false); }
  /** Parallel heights for the current pts (Flat when missing — old saves). */
  function ensureHeights(d) {
    if (!d || !Array.isArray(d.pts)) return d;
    const src = d.heights;
    d.heights = (typeof ElevPresets !== "undefined" ? ElevPresets.sanitize(d.pts, src)
      : (typeof CustomTracks !== "undefined" && CustomTracks.sanitizeHeights ? CustomTracks.sanitizeHeights(d.pts, src)
        : d.pts.map((_, i) => (Array.isArray(src) && Number.isFinite(+src[i]) ? +src[i] : 0))));
    return d;
  }
  function flatHeights(pts) {
    return (Array.isArray(pts) ? pts : []).map(() => 0);
  }
  /** What a CANDIDATE loop is judged against: the look of the circuit (theme,
   *  width, seed, kerbs, berms), never the old loop's heights / elevations /
   *  bridges / zones — those belong to a road that is about to be replaced, and
   *  a hill on an unrelated loop is a grade RED (RANDOMISE failed 12/12 after any
   *  ELEVATION edit, and TRACK OF THE DAY gave a different circuit per player). */
  function cleanBase(d) {
    const out = {};
    for (const key of ["theme", "baseHW", "seed", "look", "kerbStyle", "berms"]) if (d && d[key] !== undefined) out[key] = d[key];
    return out;
  }
  /** A new loop on the same sheet (DRAW, RANDOMISE, USE, START FROM): the old
   *  loop's zones, bridges, authored props and turn marks are arc fractions of a
   *  road that is gone, so they would land at arbitrary places on this one. */
  function freshLoop(d, pts, seed) {
    const next = Object.assign({}, d, { pts, heights: flatHeights(pts), hwZones: [], bankZones: [], elevations: [], bridges: [], turns: [], originId: undefined, asLoaded: undefined });
    // A new loop is a new design for restore(): UNDO back across it brings the
    // old design's library link (originId) back instead of keeping this one's (G425).
    next.lin = ++lineage;
    if (seed !== undefined) next.seed = seed;
    delete next.props;
    return next;
  }
  function message(text, warn, hint) {
    if (!ui.msg) return;
    msgIsHint = !!(text && hint);
    ui.msg.textContent = text || "";
    ui.msg.dataset.warn = warn ? "1" : "";
    clearTimeout(msgT);
    if (text) msgT = setTimeout(() => { if (ui.msg.textContent === text) ui.msg.textContent = ""; }, 6000);
  }
  /** The game's store (G.store, the GameStore façade) — null in a bare harness. */
  const gstore = () => (G && G.store) || (typeof GameStore !== "undefined" && GameStore.store) || null;
  function coached() { const st = gstore(); try { return !!(st && st.get(COACH_KEY, false)); } catch (_) { return true; } }
  function setCoached() { const st = gstore(); try { if (st) st.set(COACH_KEY, true); } catch (e) { Log.warn("track", "designer: coach flag not stored: " + (e && e.message)); } }
  /** The active tool's one-line instruction (the stage hint, the rail copy, the status line on a change). */
  function toolHint() {
    if (mode === "elevation") return "ELEVATION: POINT or RANGE on either view · drag height or enter metres · zoom for precise picks";
    if (mode === "scenery") return (sceneryView ? "LIVE SCENERY" : "OUTLINE") + ": theme → atmosphere → objects · HOW TO for help";
    if (mode === "test") return "TEST: fix red CHECKS, then RACE, TIME TRIAL, or TEST HERE from a selected point";
    if (mode === "draw" || tool === "draw") return "DRAW: draw one closed loop in a single stroke — it closes and smooths itself";
    const kind = TrackStamps.KINDS[tool];
    return kind ? kind.label + ": click a point to stamp it after that point (or REPLACE THE SELECTED SPAN when a group is selected)"
      : "EDIT: POINT selects one · RANGE selects a section on either view · switch to POINT to move the group · UNDO reverses edits";
  }
  function refreshMapView() {
    if (cv && design && cv.setScenery) cv.setScenery(design, sceneryView);
    for (const [b, on] of [[ui.outlineView, !sceneryView], [ui.sceneryView, sceneryView]]) if (b) {
      b.classList.toggle("active", on); Dom.paintPressed(b, on);
    }
    if (ui.hint && design) ui.hint.textContent = toolHint();
  }
  /** "CORNER R 45 m × 90° LEFT" — what STAMP will lay down with the stepper values. */
  function stampExample() {
    const kind = TrackStamps.KINDS[tool]; if (!kind) return "";
    const p = stampParams(), bits = [kind.label];
    if (p.L != null) bits.push(p.L + " m");
    if (p.R != null) bits.push("R " + p.R + " m");
    if (p.deg != null) bits.push("× " + p.deg + "°");
    if (p.dir != null) bits.push(p.dir === -1 ? "RIGHT" : "LEFT");
    if (p.Ls > 0) bits.push("· SPIRAL " + p.Ls + " m");
    return bits.join(" ");
  }
  function btn(label, cls, onClick) {
    const b = el("button", cls, label); b.type = "button";
    b.addEventListener("click", (ev) => { tick(); onClick(ev); });
    return b;
  }

  // ── zones follow the loop (TrackZones) ───────────────────────────────────
  // hwZones, bankZones, elevations, bridges, props and heights[] move with the
  // control polygon. TrackZones owns that map; this screen only calls it.

  // ── state transitions ─────────────────────────────────────────────────────
  function snapshot() { return JSON.stringify(design); }
  /** What savedSnap compares: the preview works out turns and lengthM itself, so they are no edit (#16388 P2). */
  const content = () => JSON.stringify(Object.assign({}, design, { turns: undefined, lengthM: undefined }));
  function pushUndo(snap) { undo.push(snap); if (undo.length > UNDO_CAP) undo.shift(); redo.length = 0; }
  const REMAP = /^(insert|delete|stamp:)/, MOVE = /^(move|nudge)(-span)?$/;
  /** Replace the design (geometry edits go through here so UNDO sees them). A
   *  run of arrow nudges on one point (or one span) inside NUDGE_MS is ONE entry. */
  function commit(next, kind) {
    ++replacementGeneration;
    const now = Date.now();
    const nudgeKind = kind === "nudge" || kind === "nudge-span";
    const sameNudge = nudge && nudge.sel === sel && nudge.span === span && nudge.kind === kind && now - nudge.t < NUDGE_MS && undo.length;
    if (nudgeKind && sameNudge) redo.length = 0;
    else pushUndo(snapshot());
    nudge = nudgeKind ? { sel, span, kind, t: now } : null;
    next.pts = lattice(next.pts);
    if (REMAP.test(kind || "") && design && design.pts) next = TrackZones.remapZones(next, design.pts, next.pts);
    else if (MOVE.test(kind || "") && design && design.pts) next = TrackZones.moveZones(next, design.pts, next.pts);
    ensureHeights(next);
    design = next;
    afterChange(kind);
    // First real edit dismisses the coach so SHAPE / mode chips stay usable.
    if (ui.coach && kind && kind !== "blank" && kind !== "undo" && kind !== "redo") dismissCoach(false);
  }
  /** A generated or traced loop takes the whole design's place (RANDOMISE, TRACK OF THE DAY, USE, START FROM): the
   *  one UNDO entry ends with the page, so unsaved work goes to the previous-draft slot too. The new loop is marked
   *  untouched, so pressing again never pushes that work out (#16388 P4). */
  function replaceLoop(next, kind) {
    if (unsaved()) keepPrev();
    commit(next, kind);
    design.asLoaded = print();
  }
  function afterChange(kind) {
    if (sel >= design.pts.length) sel = -1;
    if (span >= design.pts.length) span = -1;
    if (ctxAt >= 0) hideCtx();                         // its point index may name another point now
    if (cv) cv.batch(() => { cv.setPoints(design.pts); cv.setSelection(sel, span); });
    schedulePreview();
    scheduleDraft();
    refreshControls();
    Log.debug("track", "designer edit: " + (kind || "change") + " (" + design.pts.length + " pts)");
  }
  function schedulePreview() { clearTimeout(previewT); previewT = setTimeout(runPreview, PREVIEW_MS); }
  function runPreview() {
    clearTimeout(previewT); previewT = 0;
    if (!design) return null;
    verdict = design.pts.length ? TrackValidate.check(design) : { ok: false, red: 1, amber: 0, issues: [{ code: "points", level: "red", msg: "Draw a loop, stamp one, or press RANDOMISE" }], stats: null, tr: null, turns: [] };
    // A design the registry refuses outright (a loop under 1 km, a point out
    // of range) builds nothing and may name no red: never show "All checks pass".
    if (!verdict.ok && !verdict.red) verdict = Object.assign({}, verdict, { red: 1, issues: verdict.issues.concat([{ code: "bounds", level: "red", msg: "This loop cannot be built — make it bigger (2.5–7 km) and keep its points in range" }]) });
    // Preview is the source of truth for corner markers until SAVE copies them;
    // keep design.turns aligned so EXPORT / IMPORT prefer the current loop (#14655).
    if (verdict.ok && verdict.tr) {
      design.turns = verdict.turns.slice();
      design.lengthM = Math.round(verdict.tr.total);
    }
    if (cv) cv.batch(() => { cv.setBuilt(verdict.tr); cv.setIssues(verdict.issues); refreshMapView(); });
    renderIssues(); renderStats(); announceChecks();
    if (workspace) workspace.review(verdict);
    renderInsight();
    renderProfile();
    const blocked = !verdict.ok;
    for (const b of [ui.save, ui.race, ui.tt]) if (b) { b.disabled = blocked; b.setAttribute("aria-disabled", blocked ? "true" : "false"); }
    return verdict;
  }
  function scheduleDraft() { ++replacementGeneration; clearTimeout(draftT); draftT = setTimeout(saveDraft, DRAFT_MS); }
  /** Write the draft; false when it lives in this visit only. A design already safe in MY CIRCUITS is no loss. */
  function saveDraft() {
    clearTimeout(draftT); draftT = 0;
    if (!design || !custom || !design.pts.length) return true;
    const was = draftRefused;
    draftStale = custom.setDraft(design) === false;
    draftRefused = draftStale && content() !== savedSnap;
    if (draftRefused !== was) paintDraftWarn();
    if (draftRefused && !was && openFlag) message("Draft NOT saved — storage refused it. It lasts this visit only", true);
    return !draftRefused;
  }
  /** The standing warning at the top of the tools while the draft is unsaved: EXPORT it or RETRY. */
  function paintDraftWarn() {
    if (!ui.paneDesign) return;
    if (!draftRefused) {
      if (!ui.draftWarn) return;
      const held = ui.draftWarn.contains(document.activeElement);
      ui.draftWarn.remove(); ui.draftWarn = ui.draftRetry = null;
      if (held && openFlag) workspaceControl(ui.tabDesign).focus();
      return;
    }
    const card = el("div", "td-group"), row = el("div", "td-chips");
    card.dataset.role = "draft-warning"; card.setAttribute("role", "group"); card.setAttribute("aria-label", "Draft not saved");
    const text = el("div", "td-issue", "DRAFT NOT SAVED — storage is full or blocked, so a reload may lose this design. EXPORT a copy, or free some space and RETRY.");
    text.dataset.level = "amber";
    ui.draftRetry = btn("RETRY", "sel-chip", () => { const ok = saveDraft(); message(ok ? "This design is saved" : "Storage still refuses the draft — EXPORT it to keep it", !ok); });
    ui.draftRetry.setAttribute("aria-label", "Retry saving the draft");
    const out = btn("EXPORT", "sel-chip", () => exportFile(true)); out.setAttribute("aria-label", "Export this draft");
    row.append(out, ui.draftRetry); card.append(text, row);
    ui.draftWarn = card;
    ui.paneDesign.insertBefore(card, ui.paneDesign.firstChild);
  }
  /** The CHECKS list is not a live region (it is rebuilt every preview); the
   *  status line says only when the red / amber counts change. */
  function announceChecks() {
    if (!verdict || !openFlag || !ui.msg) return;
    const key = verdict.red + "/" + verdict.amber;
    if (key === checksSaid) return;
    const first = checksSaid == null;
    checksSaid = key;
    if (first) return;
    const n = (k, w) => k + " " + w + (k === 1 ? "" : "s");
    const said = verdict.red ? n(verdict.red, "red issue") + (verdict.amber ? ", " + n(verdict.amber, "warning") : "") : verdict.amber ? n(verdict.amber, "warning") : "all checks pass";
    const base = String(ui.msg.textContent || "").split(" · CHECKS: ")[0];
    message((base ? base + " · " : "") + "CHECKS: " + said, base ? ui.msg.dataset.warn === "1" : verdict.red > 0, base && msgIsHint);
  }

  // ── edits ─────────────────────────────────────────────────────────────────
  function stampParams() {
    const k = TrackStamps.KINDS[tool]; if (!k) return null;
    const out = {};
    for (const key of Object.keys(k.params)) out[key] = params[key] != null ? params[key] : k.params[key];
    return out;
  }
  /** Stamp the active tool after control i0, or over the span (i0 … i1). */
  function applyStamp(i0, i1, kind) {
    const k = kind || tool;
    if (!TrackStamps.KINDS[k]) { message("Pick a shape tool first (STRAIGHT, CORNER, HAIRPIN, CHICANE, S-BEND)", true); return false; }
    const p = kind ? Object.assign({}, TrackStamps.KINDS[k].params, params) : stampParams();
    let r, seed = design.seed;
    if (design.pts.length < 3) {
      // A first stamp on an empty sheet: a loop from the seed, closed by the splice. Splice
      // first and commit once, so a refused splice leaves nothing; an unlucky clock seed
      // falls through to a few derived seeds, and the one that took is stored (#13815).
      for (let j = 0; j < 8; j++) {
        const s = j ? Hash32.mix((design.seed + j) >>> 0) >>> 0 : design.seed;
        const t = TrackStamps.splice(TrackRandom.generate(s, { targetL: 3800 }).pts, 0, 0, k, p);
        if (!r || t.ok) { r = t; seed = s; }
        if (t.ok) break;
      }
    } else {
      if (!(i0 >= 0)) i0 = Math.max(0, sel);
      r = TrackStamps.splice(design.pts, i0, i1 == null ? i0 : i1, k, p);
    }
    if (!r.ok) { message(r.reason, true); return false; }
    sel = r.sel[1]; span = -1;
    commit(Object.assign({}, design, { pts: r.pts, seed }), "stamp:" + k);
    message(TrackStamps.KINDS[k].label + " stamped" + (r.word ? " (rejoin " + r.word + ")" : ""));
    return true;
  }
  /** A freehand pointer path (world metres) → a closed, spaced, start-rotated loop. */
  function freehand(path) {
    if (!path || path.length < 3) return false;
    let p = S.rdp(path, 3);
    p = S.resample(p, 30, false);
    if (p.length < 3) { message("Draw a bigger loop", true); return false; }
    const a = p[0], z = p[p.length - 1], gap = Math.hypot(z[0] - a[0], z[1] - a[1]);
    if (gap < 60) { if (gap < 12) p.pop(); }
    else {
      // Close the loop with the gentlest Dubins fill from the pen-up pose to the pen-down pose.
      const h = (pts, i, j) => Math.atan2(pts[j][0] - pts[i][0], pts[j][1] - pts[i][1]);
      const q0 = { x: z[0], z: z[1], th: h(p, p.length - 2, p.length - 1) }, q1 = { x: a[0], z: a[1], th: h(p, 0, 1) };
      let fill = null;
      for (const r of [80, 50, 30, 20]) { const d = S.dubins(q0, q1, r, 25); if (d && d.len < gap * 4 + 2 * Math.PI * r) { fill = d; break; } }
      if (fill) p = p.concat(fill.pts.slice(0, -1));
    }
    for (let i = 0; i < 20; i++) if (!TrackRandom.fixAngles(p, 100)) break;
    p = S.enforceSpacing(p, TrackStamps.SPACING);
    if (p.length < CustomTracks.LIMITS.ptsMin) { message("Draw a bigger loop — at least " + CustomTracks.LIMITS.ptsMin + " points", true); return false; }
    // One RDP pass can leave a long smooth stroke over the cap: grow eps until it fits (#10643 E3).
    if (p.length > CustomTracks.LIMITS.ptsMax) {
      const base = p;
      for (let eps = 2; p.length > CustomTracks.LIMITS.ptsMax && eps < 1000; eps *= 1.6) p = S.rdp(base, eps);
    }
    p = startOnLongestStraight(p);
    sel = -1; span = -1;
    commit(freshLoop(design, p), "draw");   // a new circuit: SAVE adds, never replaces
    message("Loop drawn — drag the points to tune it");
    return true;
  }
  function startOnLongestStraight(p) {
    try {
      const ls = TrackRandom.longestStraight(p);
      if (!ls || !ls.dense || !ls.dense.length) return p;
      const along = Math.min(Math.max(ls.lenM * 0.6, 240), Math.max(ls.lenM - 140, 0));
      const d = ls.dense[(ls.start + Math.round(along / 4)) % ls.dense.length];
      return S.rotate(p, S.project(p, d[0], d[1]).i);
    } catch (_) { return p; }
  }
  function randomise(seed) {
    const s = Number.isFinite(seed) ? (seed >>> 0) : ((Math.imul(design.seed ^ (design.seed >>> 16), 0x45d9f3b) + 0x9e3779b9) >>> 0);
    const base = cleanBase(design);
    const r = TrackRandom.generateValid(s, (pts) => TrackValidate.check(Object.assign({}, base, { pts })).ok, 12);
    if (!r.ok) {
      // generateValid returns the last attempt either way — do not commit a known-RED
      // loop over a design the player already had (UNDO would be the only recovery).
      message("No clean loop in 12 tries — RANDOMISE again or tune the points", true);
      return false;
    }
    sel = -1; span = -1;
    replaceLoop(freshLoop(design, r.pts, r.seed), "randomise");   // a new circuit, as DRAW
    if (cv) cv.fit();
    message("Randomised — seed " + r.seed);
    return true;
  }
  function reverse() {
    const pts = design.pts;
    if (pts.length < 3) return false;
    // The start point stays; every arc fraction f is 1 − f on the reversed loop.
    const hs = Array.isArray(design.heights) ? design.heights : flatHeights(pts);
    const next = TrackZones.withZones(design, {
      pts: [pts[0]].concat(pts.slice(1).reverse()),
      heights: [hs[0] || 0].concat(hs.slice(1).reverse()),
    }, (f) => 1 - f, true);
    // Old point k > 0 lands at N − k: keep the player's pick on the same point,
    // and a span's ends swap so it still runs forward over the same road.
    const N = pts.length, at = (k) => (k > 0 ? N - k : k);
    if (hasSpan()) { const a = at(span); span = at(sel); sel = a; }
    else { sel = at(sel); span = at(span); }
    commit(next, "reverse");
    message("Direction reversed");
    return true;
  }
  function setStart(i) {
    const pts = design.pts, N = pts.length;
    if (!(i > 0 && i < N)) { message("Select a point that is not already the start", true); return false; }
    const hs = Array.isArray(design.heights) ? design.heights.slice() : flatHeights(pts);
    const turned = {
      pts: S.rotate(pts, i),
      heights: hs.length === pts.length ? hs.slice(i).concat(hs.slice(0, i)) : flatHeights(pts),
    };
    const next = TrackZones.onStart(pts, i, (at) => TrackZones.withZones(design, turned, at, false)) || Object.assign({}, design, turned);
    sel = 0; span = -1;
    commit(next, "start");
    message("Start line moved");
    return true;
  }
  function deletePoint(i) {
    const pts = design.pts;
    if (!(i >= 0 && i < pts.length)) return false;
    if (pts.length <= CustomTracks.LIMITS.ptsMin) { message("A loop needs at least " + CustomTracks.LIMITS.ptsMin + " points", true); return false; }
    const next = pts.slice(); next.splice(i, 1);
    sel = -1; span = -1;
    commit(Object.assign({}, design, { pts: next }), "delete");
    return true;
  }
  /** Cycle the selected control point (PREV / NEXT POINT, [ ]). */
  function cyclePoint(dir) {
    if (!design || !design.pts || !design.pts.length) return false;
    const N = design.pts.length;
    const d = dir < 0 ? -1 : 1;
    sel = sel < 0 ? (d > 0 ? 0 : N - 1) : (sel + d + N) % N;
    span = -1; spanArm = false;
    if (cv) cv.setSelection(sel, span);
    if (prof && mode === "elevation") {
      if (prof.setSelection) prof.setSelection(sel, span);
      else prof.select(sel);
    }
    refreshControls();
    return true;
  }
  function selectRange(i, j) {
    if (!design || !Number.isInteger(i)) return false;
    const n = design.pts.length;
    sel = i < 0 ? -1 : Math.min(i, n - 1);
    const end = Number.isInteger(j) && j >= 0 ? Math.min(j, n - 1) : -1;
    span = sel >= 0 && end !== sel ? end : -1;
    spanArm = false;
    if (cv) cv.setSelection(sel, span);
    refreshControls();
    return true;
  }
  function setSelectionMode(value) {
    selectionMode = value === "range" ? "range" : "point";
    spanArm = false;
    if (tool !== "select") setTool("select");
    if (cv) cv.setSelection(sel, span);
    refreshControls();
    return selectionMode;
  }
  function focusSelection() {
    if (!design || sel < 0) return false;
    const c = TrackZones.cumArc(design.pts), f = c[sel] / (c[design.pts.length] || 1);
    if (cv && verdict && verdict.tr) cv.focusAt(f * verdict.tr.total);
    if (prof && prof.zoom) prof.zoom(4);
    return true;
  }
  function profileView(action) {
    if (!prof) return false;
    if (action === "fit") prof.fit();
    else if (action === "left" || action === "right") prof.pan(action === "left" ? -0.4 : 0.4);
    else prof.zoom(action === "in" ? 2 : 0.5);
    return true;
  }
  function shiftSelectedHeight(direction) {
    if (!design || sel < 0) return false;
    ensureHeights(design);
    const ids = S.spanIndices(sel, span, design.pts.length), limit = CustomTracks.LIMITS.rise;
    const values = ids.map(i => design.heights[i] || 0);
    // Stop the whole selection at the limit; do not squash its relative hills.
    const delta = Math.max(-limit - Math.min(...values), Math.min(limit - Math.max(...values), direction * heightStep));
    if (!delta) { message("Selected points have reached the height limit", true); return false; }
    const next = design.heights.slice();
    for (const i of ids) next[i] = elevH(next[i] + delta);
    const changed = setHeights(next, sel);
    if (changed) {
      toggleElevationHeat(true);
      message((delta > 0 ? "Raised " : "Lowered ") + ids.length + (ids.length === 1 ? " point" : " points") + " by " + Math.abs(delta) + " m · UNDO to revert");
    }
    return changed;
  }
  function revealSelectionHeight() {
    if (ui.rail && sel >= 0 && (mode === "edit" || mode === "elevation")) ui.rail.scrollTop = 0;
  }
  function adjustElevation(action) {
    if (!design || sel < 0 || !["level", "smooth", "zero"].includes(action)) return false;
    const src = design.heights, next = src.slice(), n = src.length, group = TrackShape.spanIndices(sel, span, n);
    for (const [k, i] of group.entries()) {
      if (action === "smooth" && group.length > 1 && group.length < n && (k === 0 || k === group.length - 1)) continue;
      next[i] = elevH(action === "zero" ? 0 : action === "level" ? src[sel] : (src[(i - 1 + n) % n] + 2 * src[i] + src[(i + 1) % n]) / 4);
    }
    return setHeights(next, sel);
  }
  /** Arm the next tap as the span end (touch-friendly group select). */
  function armSpanEnd() {
    if (!design || sel < 0) { message("Select a start point first, then SELECT END", true); return false; }
    selectionMode = "point";
    spanArm = !spanArm;
    if (spanArm) message("Select the end point for the SPAN (group move · elevate · replace)");
    refreshControls();
    return spanArm;
  }
  /** Restore a history entry. Name and library link (id / originId) are not
   *  undoable edits — setName and SAVE write them outside commit() — so inside
   *  one loaded design they stay as they are; an entry from ANOTHER design (the
   *  stash load() keeps) brings its own back (`lin` marks which design it was). */
  function restore(snap) {
    const was = design, next = ensureHeights(JSON.parse(snap));
    if (was && next.lin === was.lin) {
      next.name = was.name;
      for (const k of ["id", "originId", "country"]) { if (was[k] === undefined) delete next[k]; else next[k] = was[k]; }
    } else invalidateShares();
    design = next; sel = -1; span = -1; nudge = null;
  }
  // A drag in flight holds its own copy of the points: drop it first, or the
  // release would commit that stale copy over the restored design (and wipe redo).
  function doUndo() { if (!undo.length) return false; if (cv) cv.reset(); if (prof) prof.reset(); redo.push(snapshot()); restore(undo.pop()); afterChange("undo"); return true; }
  function doRedo() { if (!redo.length) return false; if (cv) cv.reset(); if (prof) prof.reset(); undo.push(snapshot()); restore(redo.pop()); afterChange("redo"); return true; }
  function setTheme(id) {
    if (!TrackThemes.has(id) || id === design.theme) return false;
    commit(Object.assign({}, design, { theme: id }), "theme");
    return true;
  }
  /** A scenery option (TrackThemes.LOOK): one UNDO entry; all at default stores none. */
  function setLook(key, v) {
    if (!TrackThemes.LOOK[key] || !TrackThemes.LOOK[key].includes(v)) return false;
    const cur = TrackThemes.lookOf(design);
    if (cur[key] === v) return false;
    const look = TrackThemes.sanitizeLook(Object.assign({}, cur, { [key]: v }));
    const next = Object.assign({}, design);
    if (look) next.look = look; else delete next.look;
    commit(next, "look");
    return true;
  }
  /** Apply a complete atmosphere as one undoable edit, using the existing look schema. */
  function setAtmosphere(id) {
    const preset = DesignerScenery.PRESETS[id];
    if (!preset || !design) return false;
    const look = TrackThemes.sanitizeLook(preset);
    if (JSON.stringify(look) === JSON.stringify(TrackThemes.sanitizeLook(design.look))) return false;
    const next = Object.assign({}, design);
    if (look) next.look = look; else delete next.look;
    commit(next, "atmosphere");
    return true;
  }
  /** Scenery props palette: select which kind PLACE AT POINT will add. */
  function setPropKind(kind) {
    if (typeof TrackDesignerProps === "undefined" || !TrackDesignerProps.has(kind)) return false;
    if (propKind === kind) return false;
    propKind = kind;
    refreshControls();
    return true;
  }
  /** Place the selected prop kind at the selected control point (or start). */
  function placeProp(kind) {
    if (typeof TrackDesignerProps === "undefined" || !design || !design.pts.length) return false;
    const k = kind || propKind;
    if (!TrackDesignerProps.has(k)) return false;
    const i = sel >= 0 ? sel : 0;
    const opts = scenery ? scenery.placement(k) : { side: 1, count: 1 };
    if (opts.mode === "range" && (sel < 0 || span < 0 || sel === span)) { message("Select a start and end point for the scenery section", true); return false; }
    const start = TrackDesignerProps.pointFrac(design.pts, i), end = span >= 0 ? TrackDesignerProps.pointFrac(design.pts, span) : null;
    const next = TrackDesignerProps.placeBatch(design.props, k, Object.assign({ start, end }, opts));
    if (!next) { message("Placement exceeds the object limit — reduce positions or choose one side", true); return false; }
    const added = next.length - (design.props || []).length;
    const d = Object.assign({}, design);
    if (next.length) d.props = next; else delete d.props;
    commit(d, "prop");
    message("Placed " + added + " " + (TrackDesignerProps.LABELS[k] || k) + (opts.mode === "range" ? " along the selected section" : " at point " + (i + 1)));
    return true;
  }
  /** Remove only the chosen kind; never silently remove a different object. */
  function removeProp(kind) {
    if (typeof TrackDesignerProps === "undefined" || !design) return false;
    const list = design.props;
    if (!list || !list.length) { message("No props to remove", true); return false; }
    const k = kind || propKind;
    const next = TrackDesignerProps.removeLast(list, k);
    if (next.length === list.length) return false;
    const d = Object.assign({}, design);
    if (next.length) d.props = next; else delete d.props;
    commit(d, "prop");
    return true;
  }
  function removePropAt(i) {
    if (!design || !design.props || !Number.isInteger(i) || i < 0 || i >= design.props.length) return false;
    const next = Object.assign({}, design), props = TrackDesignerProps.removeAt(design.props, i);
    if (props.length) next.props = props; else delete next.props;
    commit(next, "prop");
    return true;
  }
  function editPropAt(i, patch) {
    if (!design) return false;
    const props = TrackDesignerProps.updateAt(design.props, i, patch);
    if (!props) return false;
    commit(Object.assign({}, design, { props }), "prop"); return true;
  }
  function copyPropAt(i) {
    const p = design && design.props && design.props[i]; if (!p || sel < 0 || sel >= design.pts.length) return false;
    const props = TrackDesignerProps.place(design.props, p.kind, Object.assign({}, p, { s: TrackDesignerProps.pointFrac(design.pts, sel) }));
    if (!props) { message("Object limit reached", true); return false; }
    commit(Object.assign({}, design, { props }), "prop"); return true;
  }
  function setWidth(hw) {
    hw = Math.round(Math.min(CustomTracks.LIMITS.hwMax, Math.max(CustomTracks.LIMITS.hwMin, hw)) * 10) / 10;
    if (hw === design.baseHW) return false;
    commit(Object.assign({}, design, { baseHW: hw }), "width");
    return true;
  }
  function setName(s) { ++replacementGeneration; design.name = CustomTracks.sanitizeName(s); scheduleDraft(); if (ui.name && ui.name.value !== design.name && document.activeElement !== ui.name) ui.name.value = design.name; }
  /** The ghost a stamp would lay down from control i, in world metres from
   *  that point's pose (the canvas draws it under the pointer). */
  function ghost(i) {
    if (!design || !TrackStamps.KINDS[tool] || !(i >= 0 && i < design.pts.length) || design.pts.length < 3) return null;
    const a = design.pts[i];
    const st = TrackStamps.sample(tool, stampParams(), { x: a[0], z: a[1], th: S.heading(design.pts, i) });
    return st && st.pts.length ? { pts: [[a[0], a[1]]].concat(st.pts) } : null;
  }
  /** cv.setTool(name, previewFn): a canvas without the ghost ignores the second argument. */
  function canvasTool() {
    if (!cv) return;
    if (mode === "draw") { cv.setTool("draw"); return; }
    // Scenery / elevation / test: pick a point only — no road-insert, drag or
    // double-tap delete (PLACE AT POINT / strip / CHECKS own the edits).
    if (mode === "elevation" || mode === "scenery" || mode === "test") {
      cv.setTool("select", null, { pickOnly: true });
      return;
    }
    if (TrackStamps.KINDS[tool]) cv.setTool(tool, ghost); else cv.setTool(tool);
  }
  function setTool(name) {
    if (workspace) workspace.remember();
    const was = tool;
    tool = TOOLS.some((t) => t[0] === name) ? name : "select";
    if (tool !== "select") selectionMode = "point";
    // Stamp / draw chips also switch mode so the rail stays coherent.
    if (tool === "draw" && mode !== "draw") mode = "draw";
    else if (tool !== "draw" && (mode === "draw" || mode === "elevation" || mode === "scenery" || mode === "test")) mode = "edit";
    canvasTool();
    refreshControls();
    if (ui.coach) dismissCoach(false);
    if (tool !== was && built && design) message(toolHint(), false, true);
  }
  function setMode(name) {
    if (workspace) workspace.remember();
    const next = MODES.some((m) => m[0] === name) ? name : "edit";
    if (next === "scenery") sceneryView = true;
    if (next === mode) { refreshControls(); return mode; }
    hideCtx();
    mode = next;
    if (mode === "elevation") toggleElevationHeat(true);
    if (mode === "draw") tool = "draw";
    else if (mode === "edit" && tool === "draw") tool = "select";
    else if (mode !== "edit" && mode !== "draw") tool = "select";
    canvasTool();
    refreshControls();
    if (ui.coach) dismissCoach(false);
    if (built && design) message(toolHint(), false, true);
    return mode;
  }
  /** The design as the player would know it: its shape, look and label. `asLoaded` holds this print of a design
   *  that arrived whole (a link, an import, a generated loop), so a later visit still knows nobody edited it. It
   *  rides the draft as originId does; sanitize drops it, so it never reaches a saved circuit or a share code. */
  function print() {
    const it = custom && custom.sanitize && custom.sanitize(design, { draft: true });
    return it ? Hash32.fnv1a(custom.canonical(it) + "|" + it.name + "|" + (it.country || "")) : null;
  }
  /** A copy for every reader outside this screen: the mark is the draft's, not the circuit's. */
  const circuit = () => { const d = design ? copy(design) : null; if (d) delete d.asLoaded; return d; };
  const untouched = () => design.asLoaded != null && design.asLoaded === print();
  const unsaved = () => !!(design && design.pts && design.pts.length) && content() !== savedSnap;
  /** Copy the design to the ONE previous-draft slot (apex26.customTrackDraftPrev), so the next design's autosave
   *  cannot clobber it. A design nobody edited never takes the place of one already there (#16388 P1). */
  function keepPrev(force) {
    if (!custom || !custom.setDraftPrev || (!force && untouched() && draftItem(true))) return;
    prevRefused = custom.setDraftPrev(JSON.parse(snapshot())) === false;
  }
  /** Unsaved work about to be replaced → one UNDO away and in the slot. True
   *  when something was kept; prevRefused when only UNDO holds it. */
  function stash(force) {
    if (!unsaved()) return false;
    pushUndo(snapshot());
    keepPrev(force);
    return true;
  }
  /** Replace the design. `origin`: the MY CIRCUITS id it was opened from, which
   *  SAVE replaces instead of adding a copy per geometry change (it rides the
   *  design as `originId`; sanitize drops it, so it never reaches the id). */
  function load(item, label, origin) {
    dismissLabel();
    ++replacementGeneration;
    const back = label === "draft" || label === "recover";   // the player's own design coming back: it keeps its mark
    const kept = stash(label === "recover");                   // RECOVER swaps the two, whatever they are
    if (!kept && !prevRefused) { undo.length = 0; redo.length = 0; }   // refused: UNDO is the only copy of the work
    invalidateShares();
    design = copy(item);
    design.lin = ++lineage;
    for (const k of ["hwZones", "bankZones", "elevations", "bridges", "turns"]) if (!Array.isArray(design[k])) design[k] = [];
    ensureHeights(design);   // old saves without heights → flat zeros
    if (origin) design.originId = origin; else delete design.originId;
    if (!back) design.asLoaded = print();
    sel = -1; span = -1; nudge = null;
    if (prof) prof.reset();   // drop the previous circuit's drag / live height
    clearCandidates();
    afterChange(label || "load");
    // Imports and shares are unsaved documents even before their first edit.
    // A restored draft may retain its library origin while containing edits:
    // only an unchanged stored design can be replaced without stashing it.
    const saved = origin && custom && custom.get(origin);
    const current = saved && custom.sanitize(design);
    savedSnap = saved && current && custom.canonical(saved) === custom.canonical(current)
      && saved.name === current.name && (saved.country || "") === (current.country || "") ? content() : null;
    if (cv) cv.fit();
    return kept;
  }
  const keptNote = (kept) => (kept ? " · UNDO brings back the design you had" + (prevRefused ? ", this visit only (storage refused the copy)" : "") : "");
  /** The autosaved draft, whatever its length: a work in progress may be red. */
  function draftItem(previous) {
    const d = previous ? (custom.draftPrev && custom.draftPrev()) : custom.draft();
    const it = d && custom.sanitize(d, { draft: true });
    if (!it || !it.pts.length) return null;
    if (typeof d.originId === "string") it.originId = d.originId;
    if (Number.isFinite(d.asLoaded)) it.asLoaded = d.asLoaded;
    return it;
  }

  function recoverDraft() {
    const previous = draftItem(true);
    if (!previous) { renderLibrary(); return false; }
    // Recovery always keeps the current draft, including name-only edits.
    savedSnap = null;
    const kept = load(previous, "recover", previous.originId);
    savedSnap = null;
    const ok = saveDraft();
    showPane("design");
    message("Previous draft recovered" + (ok ? "" : " for this visit only — storage refused it") + keptNote(kept), !ok);
    return true;
  }

  // ── save / race ───────────────────────────────────────────────────────────
  /** The saved circuit this design's SHAPE already is (the id is a hash of the shape), when saving would relabel
   *  it: another name or country, and not the entry this design was opened from (#5947 A). Else null. */
  function labelClash() {
    const it = custom.get && custom.sanitize(design);
    const mine = it && it.id !== design.originId ? custom.get(it.id) : null;
    return mine && (mine.name !== it.name || (mine.country || "") !== (it.country || "")) ? mine : null;
  }
  // The pending save (possibly a race) belongs to the design that asked.
  function dismissLabel() {
    const dlg = labelAsk;
    if (!dlg) return;
    labelAsk = null;
    if (dlg.open && typeof dlg.close === "function") dlg.close();
    dlg.remove();
  }
  /** Ask before a shared copy of your own circuit relabels it. The track shape is the same either way, so the
   *  sheet shows both labels and each door names the one it keeps (#15784). The house modal (a `dialog.screen`
   *  sheet, like the share-card preview) over the designer; Escape keeps the saved label. Each door paints
   *  at least 44 px at any UI SIZE (the pause menu's floor, css/dialogs.css #3274). */
  function askLabel(mine, done) {
    if (labelAsk) return labelAsk;   // a second SAVE while it is open asks nothing new (G431)
    const dlg = el("dialog", "screen dim");
    dlg.id = "td-label-ask";
    dlg.setAttribute("aria-labelledby", "td-label-ask-title");
    dlg.setAttribute("data-esc-close", "td-label-keep");
    const sheet = el("div", "sheet"); sheet.style.setProperty("--sheet-w", "460px");
    const head = el("div", "sheet-head"), title = el("h2", "", "SAME CIRCUIT");
    title.id = "td-label-ask-title"; head.appendChild(title);
    const body = el("div", "sheet-body pane");
    const country = (it) => it.country || "no country", named = mine.name !== design.name;
    const differs = named && (mine.country || "") !== (design.country || "") ? "name and country" : named ? "name" : "country";
    const why = el("p", "", "MY CIRCUITS already has this exact track shape under a different " + differs + ". The track does not change — pick the label to keep.");
    why.id = "td-label-ask-why"; dlg.setAttribute("aria-describedby", why.id);
    body.append(why, el("p", "", "SAVED LABEL: " + mine.name + " · " + country(mine)), el("p", "", "NEW LABEL: " + design.name + " · " + country(design)));
    const foot = el("div", "sheet-foot");
    const finish = (keep) => {
      if (labelAsk !== dlg) return;
      dismissLabel();
      done(keep);
    };
    const door = (id, label, cls, keep) => {
      const b = btn(label, cls, () => finish(keep)); b.id = id;
      b.style.minHeight = b.style.minWidth = "max(var(--tap, 44px), calc(44px / var(--sheet-scale, var(--ui-scale, 1))))";
      foot.appendChild(b);
      return b;
    };
    const keepBtn = door("td-label-keep", "KEEP SAVED LABEL", "bigbtn", true);
    door("td-label-theirs", "USE NEW LABEL", "bigbtn alt", false);
    sheet.append(head, body, foot);
    dlg.appendChild(sheet);
    dlg.addEventListener("cancel", (ev) => { ev.preventDefault(); finish(true); });
    document.body.appendChild(dlg);
    if (typeof dlg.showModal === "function") dlg.showModal(); else dlg.setAttribute("open", "");
    keepBtn.focus();
    labelAsk = dlg;
    return dlg;
  }
  function save(forRace, after, asked) {
    if (previewT || !verdict) runPreview();
    if (!verdict || !verdict.ok) { setMode("test"); message("Fix the red issues before " + (forRace ? "racing" : "saving"), true); return { ok: false, reason: "red" }; }
    design.turns = verdict.turns.slice();
    design.lengthM = Math.round(verdict.tr.total);
    design.name = CustomTracks.sanitizeName(ui.name ? ui.name.value : design.name);
    const mine = asked ? null : labelClash();
    if (mine) {
      askLabel(mine, (keep) => {
        if (keep) {
          design.name = mine.name;
          if (mine.country) design.country = mine.country; else delete design.country;
          if (ui.name) ui.name.value = design.name;
          if (ui.country) ui.country.value = design.country || "";
        }
        const r = save(forRace, null, true);
        if (r.ok && after) after(r);
      });
      return { ok: false, reason: "ask" };
    }
    const r = custom.upsert(design, { replace: design.originId });
    if (!r.ok) {
      // A race runs a SAVED circuit, so a full library blocks racing a new design too.
      message(r.reason === "full" ? "MY CIRCUITS is full (" + r.limit + " circuits) — delete one in MY CIRCUITS to " + (forRace ? "race" : "save") + " this design" : "Could not save this design", true);
      Log.warn("track", "designer save refused: " + r.reason);
      return r;
    }
    design.id = r.id; design.originId = r.id;
    // The draft may already be on disk: a reload must edit this saved id,
    // rather than add a duplicate through the old, now-replaced library link.
    savedSnap = r.durable ? content() : null;
    saveDraft();
    message(!r.durable ? "Saved — but storage is full, so it may not survive a reload"
      : draftStale ? STALE_TEXT
        : "Saved to MY CIRCUITS", !r.durable || draftStale);
    Log.info("track", "designer saved " + r.id + " (" + design.name + ", " + design.lengthM + " m)");
    renderLibrary();
    return r;
  }
  function race(mode) {
    const r = save(true, (saved) => raceId(saved.id, mode));
    if (!r.ok) return false;
    return raceId(r.id, mode);
  }
  function raceId(id, mode) {
    const idx = custom.select(id);
    if (idx < 0) { message("That circuit is not in the list any more", true); return false; }
    G.trackIdx = idx;
    close(true);
    // Two literal lookups, not one computed id: the shell-id guard reads them.
    const door = mode === "tt" ? document.getElementById("mb-tt") : document.getElementById("mb-race");
    if (door) door.click();
    Log.info("track", "designer → " + (mode === "tt" ? "time trial" : "race") + " on " + id);
    return true;
  }

  // ── DOM ───────────────────────────────────────────────────────────────────
  function build() {
    if (built || !root) return;
    built = true;
    const closeBtn = document.getElementById("td-close");
    if (closeBtn) { closeBtn.hidden = false; closeBtn.addEventListener("click", leave); }

    const body = el("div", "td-body");
    // stage
    const stage = el("div", "td-stage");
    canvas = el("canvas");
    canvas.tabIndex = 0;
    canvas.setAttribute("role", "application");
    canvas.setAttribute("aria-label", "Circuit design. POINT selects one point; RANGE selects a section on this map or the elevation strip. Switch to POINT to move the selected group. OUTLINE and LIVE SCENERY change the view. Arrow keys nudge the selection.");
    ui.stats = el("div", "td-stats");
    ui.hint = el("div", "td-hint", "Click to select · SELECT END / shift-click a SPAN · drag moves the group · click the road to add one");
    // The canvas's press-and-hold row (hooks.onContext): absolute over the
    // stage at the press, acting on one point; any new press on the canvas hides it.
    ui.ctx = el("div", "td-chips td-ctx"); ui.ctx.hidden = true; ui.ctx.setAttribute("role", "group");
    ui.ctxDel = btn("DELETE", "sel-chip", () => { const i = ctxAt; hideCtx(); deletePoint(i); });
    ui.ctxStart = btn("START HERE", "sel-chip", () => { const i = ctxAt; hideCtx(); setStart(i); });
    ui.ctxClose = btn("CLOSE", "sel-chip", () => hideCtx());
    ui.ctx.append(ui.ctxDel, ui.ctxStart, ui.ctxClose);
    ui.ctxTest = btn("TEST HERE", "sel-chip", () => { const i = ctxAt; hideCtx(); testHere(i); });
    ui.ctx.appendChild(ui.ctxTest);
    canvas.addEventListener("pointerdown", () => hideCtx());
    stage.append(canvas, ui.stats, ui.hint, ui.ctx);
    // Canvas toolbar: UNDO / REDO always visible (not buried under DETAILS).
    ui.toolbar = el("div", "td-chips");
    ui.toolbar.setAttribute("data-role", "toolbar");
    ui.toolbar.setAttribute("role", "toolbar");
    ui.toolbar.setAttribute("aria-label", "Edit history and map view");
    ui.undo = btn("UNDO", "sel-chip", () => doUndo());
    ui.redo = btn("REDO", "sel-chip", () => doRedo());
    ui.undo.setAttribute("aria-keyshortcuts", "Control+Z Meta+Z");
    ui.redo.setAttribute("aria-keyshortcuts", "Control+Shift+Z Meta+Shift+Z");
    ui.fitBtn = btn("FIT VIEW", "sel-chip", () => cv && cv.fit());
    ui.toolbar.append(ui.undo, ui.redo, ui.fitBtn);
    ui.outlineView = btn("OUTLINE", "sel-chip", () => { sceneryView = false; refreshMapView(); });
    ui.sceneryView = btn("LIVE SCENERY", "sel-chip", () => { sceneryView = true; refreshMapView(); });
    ui.outlineView.dataset.mapView = "outline"; ui.sceneryView.dataset.mapView = "scenery";
    ui.heightHeat = btn("HEIGHT", "sel-chip", () => toggleElevationHeat());
    ui.heightHeat.setAttribute("aria-label", "Elevation heat map");
    Dom.paintPressed(ui.heightHeat, heightHeatOn);
    ui.heightHeat.title = "Colour road height: low purple → high yellow; legend in metres above sea level";
    ui.toolbar.append(ui.outlineView, ui.sceneryView, ui.heightHeat);
    stage.insertBefore(ui.toolbar, canvas);
    // rail
    const rail = el("div", "td-rail"); ui.rail = rail;
    const tabs = el("div", "td-tabs");
    tabs.setAttribute("role", "tablist");
    tabs.setAttribute("aria-label", "Track Designer workspace");
    ui.tabDesign = tabBtn("DESIGN", "design"); ui.tabLib = tabBtn("MY CIRCUITS", "library"); ui.tabHow = tabBtn("HOW TO", "howto");
    tabs.append(ui.tabDesign, ui.tabLib, ui.tabHow);
    const compact = el("label", "td-workspace-picker");
    const select = /** @type {HTMLSelectElement} */ (el("select", "td-input"));
    ui.workspaceSelect = select;
    select.dataset.arrows = "own";
    for (const tab of [ui.tabDesign, ui.tabLib, ui.tabHow]) {
      const option = /** @type {HTMLOptionElement} */ (el("option", "", tab.textContent));
      option.value = tab.dataset.pane;
      select.appendChild(option);
    }
    select.addEventListener("change", () => showPane(select.value));
    select.addEventListener("keydown", (ev) => {
      if (ev.isTrusted !== false || (ev.key !== "ArrowLeft" && ev.key !== "ArrowRight")) return;
      const count = select.options.length;
      select.selectedIndex = (select.selectedIndex + (ev.key === "ArrowLeft" ? -1 : 1) + count) % count;
      ev.preventDefault();
      showPane(select.value);
    });
    compact.append(el("span", "td-label", "Workspace"), select);
    ui.paneDesign = el("section", "td-pane"); ui.paneDesign.id = "td-pane-design"; ui.paneDesign.setAttribute("role", "tabpanel"); ui.paneDesign.dataset.pane = "design";
    ui.paneLib = el("section", "td-pane"); ui.paneLib.id = "td-pane-library"; ui.paneLib.setAttribute("role", "tabpanel"); ui.paneLib.dataset.pane = "library"; ui.paneLib.hidden = true;
    ui.paneHow = el("section", "td-pane"); ui.paneHow.id = "td-pane-howto"; ui.paneHow.setAttribute("role", "tabpanel"); ui.paneHow.dataset.pane = "howto"; ui.paneHow.hidden = true;
    ui.paneHow.setAttribute("aria-label", "How to build a circuit");
    rail.append(tabs, compact, ui.paneDesign, ui.paneLib, ui.paneHow);
    buildDesignPane(ui.paneDesign);
    const libraryFiles = el("div", "td-chips"); libraryFiles.dataset.role = "library-files";
    ui.recoverDraft = btn("RECOVER PREVIOUS DRAFT", "sel-chip", recoverDraft);
    ui.recoverDraft.hidden = true;
    libraryFiles.append(ui.recoverDraft, btn("EXPORT ALL", "sel-chip", exportLibraryFile), btn("IMPORT LIBRARY", "sel-chip", () => ui.libraryFile.click()));
    ui.libraryFile = el("input"); ui.libraryFile.type = "file"; ui.libraryFile.accept = ".json,application/json"; ui.libraryFile.hidden = true;
    ui.libraryFile.setAttribute("aria-label", "Import a circuit library file");
    ui.libraryFile.addEventListener("change", () => { const f = ui.libraryFile.files && ui.libraryFile.files[0]; ui.libraryFile.value = ""; if (f) importLibraryFile(f); });
    ui.libraryReview = group("REVIEW LIBRARY IMPORT"); ui.libraryReview.hidden = true;
    ui.libraryProgress = el("p", "adv-help"); ui.libraryProgress.setAttribute("role", "status");
    ui.libraryRecords = el("ul", "td-issues"); ui.libraryRecords.setAttribute("aria-label", "Incoming circuits");
    ui.libraryApply = btn("IMPORT", "sel-chip", commitLibraryImport); ui.libraryApply.disabled = true;
    ui.libraryApply.dataset.role = "library-import-apply";
    ui.libraryCancel = btn("CANCEL", "sel-chip", () => cancelLibraryImport(true));
    ui.libraryCancel.dataset.role = "library-import-cancel";
    const importActions = el("div", "td-chips"); importActions.append(ui.libraryApply, ui.libraryCancel);
    ui.libraryReview.append(ui.libraryProgress, ui.libraryRecords, importActions);
    ui.lib = el("div", "td-grid"); ui.paneLib.append(libraryFiles, ui.libraryFile, ui.libraryReview, ui.lib);
    buildHowTo(ui.paneHow);
    body.append(ui.modeGroup, stage, rail);
    // foot
    const foot = el("div", "td-foot");
    ui.save = btn("SAVE", "sel-edit", () => save(false));
    ui.race = btn("RACE", "sel-edit", () => race("gp"));
    ui.tt = btn("TIME TRIAL", "sel-edit", () => race("tt"));
    // MY CIRCUITS and HOW TO hide the draft, so there its actions (SHARE, CARD and EXPORT too) give way to the road back to it (#15803).
    ui.toDraft = btn("BACK TO DRAFT", "sel-edit", () => { showPane("design"); workspaceControl(ui.tabDesign).focus(); });
    ui.toDraft.dataset.role = "to-draft"; ui.toDraft.hidden = true;
    ui.share = btn("SHARE", "sel-chip", () => share());
    ui.card = btn("CARD", "sel-chip", () => shareCard());
    ui.card.setAttribute("aria-label", "Share a picture card of this circuit");
    ui.export = btn("EXPORT", "sel-chip", () => exportFile());
    ui.import = btn("IMPORT", "sel-chip", () => ui.file.click());
    ui.file = el("input"); ui.file.type = "file"; ui.file.accept = ".json,application/json"; ui.file.hidden = true; ui.file.setAttribute("aria-label", "Import a circuit file");
    // A native chooser can leave focus on <body> when it closes; hand it back to the menu that opened it.
    const refocusFiles = () => { const t = ui.filesTrigger, a = document.activeElement; if (t && root && !root.hidden && (!a || a === document.body || !root.contains(a))) t.focus({ preventScroll: true }); };
    ui.file.addEventListener("change", () => { const f = ui.file.files && ui.file.files[0]; ui.file.value = ""; refocusFiles(); if (f) Promise.resolve(importFile(f)).then(refocusFiles, refocusFiles); });
    ui.file.addEventListener("cancel", refocusFiles);
    ui.msg = el("div", "td-msg"); ui.msg.setAttribute("role", "status"); ui.msg.setAttribute("aria-live", "polite");
    const files = el("div", "td-chips"); files.dataset.role = "file-actions";
    files.append(ui.share, ui.card, ui.export, ui.import);
    foot.append(ui.save, ui.race, ui.tt, ui.toDraft, files, ui.file, ui.msg);
    root.append(body, foot);
    // The compact header is zero-height; the designer reserves a grid cell by its footer for this action.
    // Short landscape phone: the foot rides under the rail (inside the body) so the dialog never scrolls.
    // Sizes are the effective ones (UI SIZE zooms the dialog); a very narrow effective width keeps the stacked layout.
    const seatFoot = (force) => {
      if (root.hidden && force !== true) return;   // closed: no style read / reparent per resize
      let tuck = false;
      try {
        const cs = getComputedStyle(document.documentElement);
        const k = UiScale.current() * (parseFloat(cs.getPropertyValue("--look-designer-size")) || 1);
        // The layout viewport (UI contract 2026-11-06 rule 1): inner* can still hold the portrait pair on a Home Screen landscape launch.
        const de = document.documentElement, vw = de.clientWidth > 0 ? de.clientWidth : innerWidth, vh = de.clientHeight > 0 ? de.clientHeight : innerHeight;
        tuck = vw > vh && (vh <= 500 || vh / k <= 600) && vw / k >= 560;   // a small UI SIZE makes a phone's effective height tall, never its glass (#16042)
      } catch (_) { /* no layout engine (unit VM): the foot stays under the body */ }
      const home = tuck ? body : root;
      if (foot.parentNode !== home) {   // a no-op re-append can drop focus from SAVE/RACE
        // Moving the foot moves the control focused inside it, and the platform
        // drops that focus on <body>: the Enter already on its way then seeds
        // MenuNav's landing (the pressed mode chip) instead of opening SHARE &
        // FILES (deploy red b852807e, 844x390 right after the designer opened).
        const had = document.activeElement;
        home.appendChild(foot);
        if (had && had !== document.body && foot.contains(had) && document.activeElement !== had) {
          try { had.focus({ preventScroll: true }); } catch (_) { /* detached */ }
        }
      }
      root.dataset.foot = tuck ? "in" : "out";
    };
    if (typeof addEventListener === "function") addEventListener("resize", seatFoot);
    // UI SIZE / DESIGNER SIZE re-zoom the dialog with no window resize: the tuck read a stale scale and the layout
    // depended on which landed first (#14063: 1194x834@200 profile overflow, 734x343@150 SHARE & FILES timeout).
    if (typeof ResizeObserver === "function") new ResizeObserver(() => seatFoot()).observe(root);
    seatFootFn = seatFoot;
    seatFoot(true);
    workspace = DesignerWorkspace.create({ root, ui, files, el, btn,
      onTest: () => { showPane("design"); setMode("test"); },
      onHelp: () => {
        const task = mode === "edit" ? "selection" : mode === "elevation" ? "height" : mode;
        for (const d of ui.paneHow.querySelectorAll("details")) d.open = d.dataset.helpTask === task;
        showPane("howto");
        const active = ui.paneHow.querySelector('[data-help-task="' + task + '"]');
        if (active) requestAnimationFrame(() => { active.querySelector("summary").focus(); active.scrollIntoView({ block: "nearest" }); });
      } });

    cv = DesignerCanvas.create(canvas, {
      rangeSelect: () => selectionMode === "range" && (mode === "edit" || mode === "elevation"),
      extendSelection: () => spanArm,
      onBegin: () => { ++replacementGeneration; },
      onChange: (pts, kind) => { commit(Object.assign({}, design, { pts }), kind); },
      onLimit: () => message(CustomTracks.LIMITS.ptsMax + " points is the most a circuit holds — delete one first", true),
      onSelect: (i, j) => {
        sel = Number.isInteger(i) ? i : -1;
        span = (sel >= 0 && Number.isInteger(j) && j !== sel) ? j : -1;
        if (sel < 0) { span = -1; spanArm = false; }
        if (span >= 0) spanArm = false;
        refreshControls(); revealSelectionHeight();
      },
      onPick: (i, ev) => {
        const extend = !!(ev && (ev.shiftKey || spanArm));
        if (TrackStamps.KINDS[tool]) {
          if (extend && sel >= 0 && sel !== i) applyStamp(sel, i);
          else applyStamp(i, i);
          spanArm = false;
          return;
        }
        if (extend && sel >= 0 && sel !== i) { span = i; spanArm = false; }
        else { sel = i; span = -1; }
        cv.setSelection(sel, span);
        if (prof && mode === "elevation" && prof.setSelection) prof.setSelection(sel, span);
        refreshControls(); revealSelectionHeight();
      },
      onDelete: (i) => deletePoint(i),
      onDraw: (path) => freehand(path),
      // A canvas that supports press-and-hold calls this; an older one never does.
      onContext: (i, at) => showCtx(i, at),
    });
    canvasTool();
    buildProfile(stage);
    // Window CAPTURE, ahead of TopModal's document-capture Escape and the
    // dialog's own cancel (a pad's B arrives as `cancel`): with a point
    // selected the focused canvas owns the arrows, so Escape / B first lets go
    // of it — deselect and move focus to the rail — rather than close the screen.
    if (typeof window !== "undefined" && typeof window.addEventListener === "function") {
      window.addEventListener("keydown", onBack, true);
      window.addEventListener("cancel", onBack, true);
    }
  }
  function tabBtn(label, pane) {
    const b = btn(label, "sel-chip td-tab", () => showPane(pane));
    b.id = "td-tab-" + pane;
    b.dataset.pane = pane;
    b.setAttribute("role", "tab");
    b.setAttribute("aria-controls", "td-pane-" + pane);
    b.tabIndex = -1;
    b.addEventListener("keydown", (e) => {
      const keys = ["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "Home", "End"];
      if (!keys.includes(e.key)) return;
      const tabs = [ui.tabDesign, ui.tabLib, ui.tabHow];
      const at = tabs.indexOf(b);
      if (at < 0) return;
      const next = e.key === "Home" ? 0 : e.key === "End" ? tabs.length - 1
        : (at + ((e.key === "ArrowRight" || e.key === "ArrowDown") ? 1 : -1) + tabs.length) % tabs.length;
      e.preventDefault(); e.stopPropagation();
      const target = tabs[next];
      showPane(target.dataset.pane);
      target.focus();
    });
    return b;
  }
  function workspaceControl(tab) {
    return ui.workspaceSelect?.getClientRects?.().length ? ui.workspaceSelect : tab;
  }
  function showPane(pane) {
    if (workspace) workspace.remember();
    if (pane !== "library" && pane !== "howto") pane = "design";
    if (pane !== "library") confirmDel = null;
    if (pane !== "design" && msgIsHint) message(""); // a mode hint belongs to the DESIGN pane (#11128)
    if (root) root.dataset.pane = pane;
    ui.workspaceSelect.value = pane;
    for (const [b, p, id] of [[ui.tabDesign, ui.paneDesign, "design"], [ui.tabLib, ui.paneLib, "library"], [ui.tabHow, ui.paneHow, "howto"]]) {
      const on = id === pane;
      p.hidden = !on;
      b.classList.toggle("active", on); b.setAttribute("aria-selected", on ? "true" : "false");
      b.setAttribute("aria-controls", p.id);
      b.tabIndex = on ? 0 : -1;
      p.setAttribute("aria-labelledby", b.id);
    }
    for (const b of [ui.save, ui.race, ui.tt, ui.share, ui.card, ui.export]) b.hidden = pane !== "design";
    ui.toDraft.hidden = pane === "design";
    if (pane === "library") renderLibrary();
    if (workspace) workspace.navigate(pane === "design" ? "design:" + mode : pane);
  }
  function group(label) { return DesignerWorkspace.group(el, label); }
  /** HOW TO: flat info rows (the CHECKS row recipe) under .td-label headings, from HOWTO. */
  function buildHowTo(pane) {
    pane.appendChild(el("p", "td-hint", "Start with a task below. Selection is shared between the main map and elevation strip; UNDO reverses your edits."));
    for (const task of HOWTO.TASKS) {
      const details = el("details", "td-group"); details.dataset.helpTask = task.id;
      details.open = task.id === "selection";
      details.appendChild(el("summary", "td-label", task.title));
      const steps = el("ol");
      for (const text of task.steps) steps.appendChild(el("li", "td-hint", text));
      details.append(steps, el("p", "td-hint", task.note), btn("OPEN " + task.mode.toUpperCase(), "sel-chip", () => {
        setMode(task.mode);
        showPane("design");
        workspaceControl(ui.tabDesign).focus();
      }));
      pane.appendChild(details);
    }
    const list = (label, rows) => {
      const ul = el("ul", "td-issues"); ul.setAttribute("aria-label", label);
      for (const t of rows) { const li = el("li", "td-issue", t); li.dataset.level = "info"; ul.appendChild(li); }
      pane.append(el("div", "td-label", label), ul);
    };
    list("Your first circuit", HOWTO.STEPS.map((st) => st.n + " · " + st.title.toUpperCase() + " — " + st.text));
    list("Controls", HOWTO.GESTURES.map((g) => g.input.toUpperCase() + " — " + g.text));
    list("Limits", [HOWTO.LIMITS]);
  }
  /** The first-open card: docks BELOW the mode/SHAPE tools (never covers them),
   *  until GOT IT, a mode/tool change, or the first edit. */
  function showCoach() {
    if (ui.coach || coached() || !ui.paneDesign) return;
    const lead = randomisedOnOpen ? "RANDOMISE gave you a circuit to start from. " : "";
    const card = el("div", "td-group");
    card.setAttribute("data-role", "coach");
    const li = el("div", "td-issue", lead + "EDIT shapes the road; ELEVATION changes height; SCENERY previews its look. Select one point with POINT, or a section with RANGE. HOW TO has step-by-step guides.");
    li.dataset.level = "info";
    const row = el("div", "td-chips");
    const howTo = btn("HOW TO", "sel-chip", () => showPane("howto"));
    row.append(howTo, btn("GOT IT", "sel-chip", () => dismissCoach(true)));
    card.append(li, row);
    ui.coach = card; ui.coachFirst = howTo;
    // Dock after the tool groups so SHAPE chips stay clickable (FINDINGS #3 / UX-1).
    const anchor = ui.checksGroup || ui.themeGroup || null;
    if (anchor && anchor.parentNode === ui.paneDesign) ui.paneDesign.insertBefore(card, anchor);
    else ui.paneDesign.appendChild(card);
  }
  function dismissCoach(focusRail) {
    if (!ui.coach) return;
    setCoached();
    ui.coach.remove(); ui.coach = null; ui.coachFirst = null;
    if (focusRail && ui.modes && ui.modes.firstChild) ui.modes.firstChild.focus();
    else if (focusRail && ui.tools && ui.tools.firstChild) ui.tools.firstChild.focus();
  }
  /** The canvas's press-and-hold: DELETE · START HERE · CLOSE for point i, anchored at the press. */
  function showCtx(i, at) {
    if (!ui.ctx || !design || !(i >= 0 && i < design.pts.length)) return;
    ctxAt = i; sel = i; span = -1; spanArm = false;
    if (cv) cv.setSelection(sel, span);
    refreshControls();
    const x = Math.max(0, +(at && at.x) || 0), y = Math.max(0, +(at && at.y) || 0);
    const r = canvas && ((window.CssZoom && CssZoom.viewportRect(canvas)) || canvas.getBoundingClientRect());
    const w = (r && r.width) || 0, h = (r && r.height) || 0;
    const stage = canvas && canvas.parentElement;
    // No currentCSSZoom (Safari < 26.4): CssZoom.of() reads 1, so take the zoom from the painted / local width.
    const offW = canvas && canvas.offsetWidth || 0;
    const z = w && offW && !(root && root.currentCSSZoom > 0) ? w / offW : (root && window.CssZoom) ? CssZoom.of(root) : 1;
    const offX = canvas && canvas.offsetLeft || 0, offY = canvas && canvas.offsetTop || 0;
    const mapW = canvas && canvas.clientWidth || (w && w / z) || 0;
    const lx = offX + x / z, ly = offY + y / z;
    // Open away from the nearer edges so the row never hangs off the canvas map.
    const st = ui.ctx.style;
    if (mapW && x > w / 2) { st.left = ""; st.right = Math.round((stage && stage.clientWidth || offX + mapW) - lx) + "px"; }
    else { st.right = ""; st.left = Math.round(lx) + "px"; }
    const stageH = stage && stage.clientHeight || 0;
    if (h && y > h / 2) {
      st.top = "";
      st.bottom = Math.round((stageH || (canvas && canvas.clientHeight || 0) + offY) - ly) + "px";
    } else { st.bottom = ""; st.top = Math.round(ly) + "px"; }
    ui.ctx.setAttribute("aria-label", "Point " + (i + 1));
    ui.ctxStart.disabled = i === 0;
    ui.ctx.hidden = false;
  }
  function hideCtx() { ctxAt = -1; if (ui.ctx) ui.ctx.hidden = true; }
  function stepper(label, get, set, step, fmt, editable) {
    const row = el("div", "td-row");
    const lab = el("span", "", label);
    const delta = () => typeof step === "function" ? step() : step;
    const minus = btn("−", "sel-chip", () => set(get() - delta()));
    const val = el(editable ? "input" : "span", editable ? "td-input td-num" : "td-num", editable ? "" : fmt ? fmt(get()) : String(get()));
    if (editable) {
      val.type = "number"; val.step = "0.25"; val.min = String(-CustomTracks.LIMITS.rise); val.max = String(CustomTracks.LIMITS.rise);
      val.setAttribute("aria-label", "Selected point height in metres");
      const applyValue = () => { if (val.value.trim() && Number.isFinite(+val.value)) set(+val.value); val.value = String(get()); };
      val.addEventListener("change", applyValue);
      val.addEventListener("keydown", (ev) => { if (ev.key === "Enter") { ev.preventDefault(); applyValue(); } });
    }
    const plus = btn("+", "sel-chip", () => set(get() + delta()));
    minus.setAttribute("aria-label", label + " down"); plus.setAttribute("aria-label", label + " up");
    row.append(lab, minus, val, plus);
    row._label = lab;
    row._refresh = () => { if (editable) { if (document.activeElement !== val) val.value = String(get()); } else val.textContent = fmt ? fmt(get()) : String(get()); };
    return row;
  }
  function buildDesignPane(pane) {
    // Mode tabs first — clear switch between draw / edit / elevation / scenery / test.
    const modes = el("div", "td-group");
    modes.dataset.role = "mode-bar"; ui.modeGroup = modes;
    ui.modes = el("div", "td-chips");
    ui.modes.setAttribute("role", "group");
    ui.modes.setAttribute("aria-label", "Designer mode");
    for (const [id, label] of MODES) {
      const b = btn(label, "sel-chip", () => { showPane("design"); setMode(id); });
      b.dataset.mode = id; b.setAttribute("aria-pressed", "false");
      ui.modes.appendChild(b);
    }
    modes.appendChild(ui.modes);
    // tools
    // The rail reads as the order a circuit is built in: 1 SHAPE … 5 CHECKS.
    const tools = group("SHAPE");
    ui.tools = el("div", "td-chips");
    for (const [id, label] of TOOLS) {
      const b = btn(label, "sel-chip", () => setTool(id)); b.dataset.tool = id; b.setAttribute("aria-pressed", "false");
      b.hidden = id === "draw"; ui.tools.appendChild(b);
    }
    // The stage's hint is hidden on a phone (css/editor.css): this copy stays in the rail.
    ui.toolHint = el("div", "td-hint", toolHint());
    tools.append(ui.tools, ui.toolHint);
    ui.toolsGroup = tools;
    // stamp params
    ui.shape = group("CORNERS");
    ui.shapeLabel = ui.shape._label;
    ui.paramRows = {};
    for (const key of ["L", "R", "deg"]) {
      const row = stepper(PARAM_LABEL[key], () => params[key], (v) => { params[key] = clampParam(key, v); refreshControls(); }, STEPS[key]);
      ui.paramRows[key] = row; ui.shape.appendChild(row);
    }
    const dirRow = el("div", "td-chips");
    ui.dirL = btn("TURNS LEFT", "sel-chip", () => { params.dir = 1; refreshControls(); });
    ui.dirR = btn("TURNS RIGHT", "sel-chip", () => { params.dir = -1; refreshControls(); });
    dirRow.append(ui.dirL, ui.dirR); ui.shape.appendChild(dirRow);
    ui.apply = btn("STAMP AT SELECTED POINT", "sel-edit", () => applyStamp(sel >= 0 ? sel : 0, span >= 0 ? span : null));
    // Always keep 2 CORNERS in the rail (hiding the whole group left 1 SHAPE → 3 LOOK).
    ui.shapeHint = el("div", "td-hint", "Pick STRAIGHT, CORNER, HAIRPIN, CHICANE or S-BEND under SHAPE to stamp.");
    ui.shape.append(ui.apply, ui.shapeHint);
    // Scenery owns discovery and placement controls; all writes remain in this
    // module so history, validation, autosave and race hand-off share one path.
    scenery = DesignerScenery.create({ el, btn, group, stepper,
      onTheme: setTheme, onLook: setLook, onPreset: setAtmosphere, onKind: setPropKind,
      onPlace: () => placeProp(), onRemove: () => removeProp(), onRemoveAt: removePropAt,
      onSelect: selectRange, onEditAt: editPropAt, onCopyAt: copyPropAt,
      onRecipe: (props) => { commit(Object.assign({}, design, { props }), "prop"); return true; } });
    const theme = scenery.root; ui.themeGroup = theme;
    // circuit
    const circuit = group("ROAD"); ui.circuitGroup = circuit;
    ui.name = el("input", "td-input"); ui.name.type = "text"; ui.name.maxLength = CustomTracks.LIMITS.name; ui.name.autocomplete = "off"; ui.name.spellcheck = false;
    ui.name.setAttribute("aria-label", "Circuit name"); ui.name.placeholder = "CIRCUIT NAME";
    ui.name.addEventListener("input", () => { design.name = CustomTracks.sanitizeName(ui.name.value); scheduleDraft(); });
    ui.name.addEventListener("blur", () => { ui.name.value = design.name; });
    circuit.appendChild(ui.name);
    // COUNTRY: the picker's flag and LOCATION row. One entry per flag the game
    // draws (Flags lists aliases too: the first name per flag is the label).
    ui.country = el("select", "td-input"); ui.country.setAttribute("aria-label", "Country");
    const seenFlag = new Set(), names = [];
    for (const n of (typeof Flags !== "undefined" ? Flags.countries() : [])) { const c = Flags.code(n); if (c && !seenFlag.has(c)) { seenFlag.add(c); names.push(n); } }
    for (const n of [""].concat(names.sort())) { const o = el("option", "", n ? n.toUpperCase() : "NO COUNTRY"); o.value = n; ui.country.appendChild(o); }
    ui.country.addEventListener("change", () => { design.country = CustomTracks.sanitizeCountry(ui.country.value); if (!design.country) delete design.country; scheduleDraft(); });
    circuit.appendChild(ui.country);
    // build() runs before the first design is loaded: read through the null.
    ui.width = stepper("HALF-WIDTH m", () => (design ? design.baseHW : 7), (v) => setWidth(v), 0.5, (v) => v.toFixed(1));
    circuit.appendChild(ui.width);
    const actions = el("div", "td-chips");
    ui.randomise = btn("RANDOMISE", "sel-chip", () => randomise());
    ui.reverse = btn("REVERSE", "sel-chip", () => reverse());
    ui.start = btn("START HERE", "sel-chip", () => setStart(sel));
    ui.del = btn("DELETE POINT", "sel-chip", () => deletePoint(sel));
    ui.prevPt = btn("PREV POINT", "sel-chip", () => cyclePoint(-1));
    ui.nextPt = btn("NEXT POINT", "sel-chip", () => cyclePoint(1));
    ui.spanEnd = btn("SELECT END", "sel-chip", () => armSpanEnd());
    ui.prevPt.setAttribute("aria-label", "Prev point: select previous control point");
    ui.nextPt.setAttribute("aria-label", "Next point: select next control point");
    ui.spanEnd.setAttribute("aria-label", "Select end: next tap sets the end of a selected span (group move, elevate, or replace)");
    ui.spanEnd.setAttribute("aria-pressed", "false");
    actions.append(ui.randomise, ui.reverse, ui.start, ui.del, ui.prevPt, ui.nextPt, ui.spanEnd);
    ui.testHere = btn("TEST HERE", "sel-chip", () => testHere());
    ui.testHere.setAttribute("aria-label", "Test here: test drive from the selected point");
    actions.appendChild(ui.testHere);
    circuit.appendChild(actions);
    // Elevation presets (always built; shown in elevation mode).
    ui.elevGroup = group("ELEVATION");
    ui.elevPresets = el("div", "td-chips");
    ui.elevPresets.setAttribute("aria-label", "Elevation presets");
    for (const name of ["flat", "rolling", "hilly"]) {
      const b = btn(name.toUpperCase(), "sel-chip", () => applyElevPreset(name));
      b.dataset.elev = name;
      ui.elevPresets.appendChild(b);
    }
    ui.elevHint = el("div", "td-hint", "Pick a point anywhere in its profile column. Drag vertically to change height, or enter metres below. RANGE selects a whole section on either view.");
    ui.elevNode = stepper("POINT m", () => {
      if (!design || sel < 0 || !design.heights) return 0;
      return design.heights[sel] || 0;
    }, (v) => setNodeHeight(sel, v), () => heightStep, null, true);
    const steps = el("div", "td-chips"); steps.setAttribute("aria-label", "Elevation adjustment step");
    for (const v of [0.25, 1, 5]) {
      const b = btn(v + " m STEP", "sel-chip", () => { heightStep = v; refreshControls(); });
      b.dataset.heightStep = String(v); Dom.paintPressed(b, v === heightStep); b.classList.toggle("active", v === heightStep); steps.appendChild(b);
    }
    ui.elevActions = el("div", "td-chips");
    for (const [id, text] of [["level", "LEVEL"], ["smooth", "SMOOTH"], ["zero", "ZERO"]]) {
      const b = btn(text, "sel-chip", () => adjustElevation(id));
      b.title = id === "level" ? "Set selected points to the first point's height" : id === "smooth" ? "Soften selected heights; keep range endpoints" : "Set selected heights to zero"; ui.elevActions.appendChild(b);
    }
    ui.elevGroup.append(ui.elevHint, steps, ui.elevNode, ui.elevActions, el("div", "td-label", "WHOLE CIRCUIT PRESETS"), ui.elevPresets);
    // Banking + kerbs (E+F) and berms (G): elevation mode owns the road cross-section.
    ui.bankGroup = group("BANKING & KERBS");
    ui.bankGroup.setAttribute("data-role", "bank-kerbs");
    ui.bankHint = el("div", "td-hint", "Tap a row under TURNS, then set BANK ° · kerbs and berms apply to the whole circuit");
    ui.kerbChips = el("div", "td-chips");
    ui.kerbChips.setAttribute("aria-label", "Kerb style");
    ui.kerbChips.setAttribute("data-role", "kerb-style");
    for (const name of KERB_STYLES) {
      const b = btn(name.toUpperCase(), "sel-chip", () => setKerbStyle(name));
      b.dataset.kerb = name;
      ui.kerbChips.appendChild(b);
    }
    ui.bermChips = el("div", "td-chips");
    ui.bermChips.setAttribute("aria-label", "Berms on banked corners");
    ui.bermChips.setAttribute("data-role", "berms");
    ui.bermOn = btn("BERMS ON", "sel-chip", () => setBerms(true));
    ui.bermOff = btn("BERMS OFF", "sel-chip", () => setBerms(false));
    ui.bermChips.append(ui.bermOn, ui.bermOff);
    ui.bankGroup.append(ui.bankHint, ui.kerbChips, ui.bermChips);
    // issues
    const issues = el("div", "td-group");
    ui.checksGroup = issues;
    // The label row carries FIX ALL (shown while a red issue has an automatic fix).
    const head = el("div", "td-chips");
    ui.fixAll = btn("FIX ALL", "sel-chip", () => fixEverything());
    ui.fixAll.hidden = true; ui.fixAll.setAttribute("aria-label", "Fix all: fix every issue the designer can repair");
    head.append(el("div", "td-label", "CHECKS"), ui.fixAll);
    // Not a live region: it is rebuilt on every preview (announceChecks speaks the counts).
    ui.issues = el("ul", "td-issues"); ui.issues.setAttribute("aria-label", "Design checks");
    repair = DesignerFollowup.repairPanel({ el, btn, getDesign: () => design, check: TrackValidate.check, onApply: (next, codes, msg) => { commitFix(next, codes); message(msg); } });
    issues.append(head, ui.issues, repair.root);
    // share in: a pasted code or link (SHARE on the foot copies one out)
    const sharing = group("SHARE CODE"); ui.sharingGroup = sharing;
    ui.code = el("input", "td-input"); ui.code.type = "text"; ui.code.autocomplete = "off"; ui.code.spellcheck = false;
    ui.code.placeholder = "PASTE A SHARE CODE OR LINK"; ui.code.setAttribute("aria-label", "Share code or link");
    ui.code.addEventListener("keydown", (ev) => { if (ev.key === "Enter") { ev.preventDefault(); loadFrom(ui.code.value); } });
    const loadRow = el("div", "td-chips");
    ui.load = btn("LOAD", "sel-chip", () => loadFrom(ui.code.value));
    loadRow.appendChild(ui.load);
    sharing.append(ui.code, loadRow);
    selectionPanel = DesignerSelection.create({ el, btn, group, onSelect: selectRange, onMode: setSelectionMode, onCycle: cyclePoint, onFocus: focusSelection, onView: profileView });
    ui.quickHeight = el("div", "td-group"); ui.quickHeight.dataset.role = "selection-height";
    ui.quickHeightLabel = el("div", "td-label");
    const quickRow = el("div", "td-chips"); quickRow.dataset.role = "height-shift";
    const lower = btn("LOWER", "sel-chip", () => shiftSelectedHeight(-1)); lower.setAttribute("aria-label", "Lower selected points");
    const raise = btn("RAISE", "sel-chip", () => shiftSelectedHeight(1)); raise.setAttribute("aria-label", "Raise selected points");
    ui.heightDelta = el("input", "td-input"); ui.heightDelta.type = "number";
    ui.heightDelta.min = "0.25"; ui.heightDelta.max = String(CustomTracks.LIMITS.rise * 2); ui.heightDelta.step = "0.25";
    ui.heightDelta.setAttribute("aria-label", "Elevation change in metres");
    const readDelta = () => {
      if (ui.heightDelta.value.trim() && Number.isFinite(+ui.heightDelta.value)) heightStep = Math.max(0.25, Math.min(CustomTracks.LIMITS.rise * 2, CustomTracks.q(+ui.heightDelta.value)));
      ui.heightDelta.value = String(heightStep); refreshControls();
    };
    ui.heightDelta.addEventListener("change", readDelta);
    ui.heightDelta.addEventListener("keydown", ev => { if (ev.key === "Enter") { ev.preventDefault(); readDelta(); } });
    quickRow.append(lower, ui.heightDelta, raise);
    ui.quickHeightHint = el("div", "td-hint");
    ui.quickHeight.append(ui.quickHeightLabel, quickRow, ui.quickHeightHint);
    selectionPanel.root.insertBefore(ui.quickHeight, selectionPanel.endRow);
    pane.append(selectionPanel.root, tools, ui.shape, ui.elevGroup, ui.bankGroup, theme, circuit, issues, sharing);
    buildInsight(pane, circuit, actions, sharing);
    buildAuthoring();
    buildDesigned(circuit);
    bridges = DesignerBridges.create({ el, btn, group, onChange: (next, msg) => { commit(next, "bridges"); message(msg + " · open TEST to check clearance"); } });
    ui.elevGroup.appendChild(bridges.root);
  }

  // ── share out / in ────────────────────────────────────────────────────────
  let lastCode = null;
  let codeGeneration = 0, shareGeneration = 0, shareSession = 0;
  // Replacing the loaded document or changing visits withdraws every pending
  // share. Edits within one document keep the snapshot chosen at the click.
  function invalidateShares() {
    ++codeGeneration; ++shareGeneration; ++shareSession;
  }
  let clipboardWrite = Promise.resolve(false);
  /** The APXT1 code for the current design (null when it does not sanitise). */
  async function encodeShareItem(item) {
    const generation = ++codeGeneration;
    const code = item && item.pts.length ? await TrackCodec.encode(item) : null;
    if (generation === codeGeneration) lastCode = code;
    return code;
  }
  const shareCode = () => encodeShareItem(design);
  /** Copy the share link; the code also lands in the SHARE CODE field for a long-press copy. */
  async function share() {
    const generation = ++shareGeneration;
    const current = () => generation === shareGeneration;
    if (previewT || !verdict) runPreview();
    if (!verdict || !verdict.ok) { setMode("test"); message("Fix the red issues before sharing", true); return null; }
    const code = await shareCode();
    if (!current()) return null;
    if (!code) { message("This design cannot be encoded", true); return null; }
    const url = TrackCodec.shareUrl(code);
    if (ui.code) ui.code.value = url;
    // An OS clipboard write already in progress cannot be cancelled. Let it
    // settle before writing a newer link, and skip superseded queued links.
    clipboardWrite = clipboardWrite.then(() => current() && typeof ApexClipboard !== "undefined" &&
      ApexClipboard.write && ApexClipboard.write(url, { mayFallback: current })).catch(() => false);
    const copied = await clipboardWrite;
    if (!current()) return null;
    if (!copied) {
      showPane("design"); setMode("test"); ui.sharingGroup.open = true;
      ui.code.focus(); ui.code.select(); ui.code.scrollIntoView({ block: "nearest" });
    }
    message(copied ? "Share link copied" : "Share link is in the SHARE CODE field — copy it from there", !copied);
    Log.info("track", "designer share " + (design.id || "(unsaved)") + " " + code.length + " chars" + (copied ? " copied" : ""));
    return url;
  }
  /** The `apex26.track` file envelope for the current design (what EXPORT writes).
   *  Gated like SHARE / CARD: a RED design must not leave the machine as a file. */
  /** `draft`: the way out for work storage refused, so a red design may leave too, if IMPORT can read it back
   *  (encode() refuses what it cannot). */
  async function exportEnvelope(draft) {
    if (!design || !design.pts.length) return null;
    if (previewT || !verdict) runPreview();
    if (!draft && (!verdict || !verdict.ok)) { setMode("test"); message("Fix the red issues before exporting", true); return null; }
    const d = circuit();
    const code = await TrackCodec.encode(d);
    if (!code) return null;
    delete d.originId;   // this player's library link, not the circuit
    return TrackCodec.fileEnvelope(d, code);
  }
  async function exportFile(draft) {
    const env = await exportEnvelope(draft === true);
    if (!env && draft === true) { setMode("test"); message("IMPORT could not read this design back — fix the red issues, then EXPORT", true); return false; }
    if (!env) { if (!verdict || verdict.ok) message("Nothing to export yet", true); return false; }
    const name = fileStem(env.design) + ".apextrack.json";
    const blob = new Blob([JSON.stringify(env, null, 2)], { type: "application/json" });
    try {
      await saveFile(blob, name);
      message("Exported " + name);
      return true;
    } catch (e) { message("Export failed: " + (e && e.message || e), true); return false; }
  }
  async function exportLibraryFile() {
    const data = custom.exportCollection();
    try {
      await saveFile(new Blob([JSON.stringify(data, null, 2)], { type: "application/json" }), "apex26-circuits.apextracks.json");
      message("Exported " + data.items.length + " saved circuits"); return true;
    } catch (e) { message("Library export failed: " + (e && e.message || e), true); return false; }
  }
  function libraryImportError(r) {
    const why = r.reason === "full" ? "MY CIRCUITS holds at most " + custom.LIMITS.items + " circuits — remove some before importing"
      : r.reason === "invalid" || r.reason === "collision" ? "Circuit " + (r.index + 1) + " " + (r.reason === "collision" ? "has a conflicting content ID" : "failed validation")
      : r.reason === "write" ? "Library storage write failed"
      : r.reason === "changed" ? "MY CIRCUITS changed — review the file again"
      : "Not a supported Apex 26 circuit library";
    message(why + ". Nothing imported.", true);
  }
  function paintLibraryProgress(p) {
    if (!ui.libraryProgress) return;
    ui.libraryProgress.textContent = p.done + " of " + p.total + " checked · " + p.added + " to add · " + p.skipped + " duplicates";
    ui.libraryRecords.textContent = "";
    for (const row of p.records) ui.libraryRecords.appendChild(el("li", "", row.name + " — " + (row.status === "error" ? row.reason : row.status === "add" ? "ADD" : "DUPLICATE · KEEP EXISTING")));
  }
  function cancelLibraryImport(tell) {
    ++libraryImportGeneration;
    if (libraryImportPlan) custom.cancelCollectionPreflight(libraryImportPlan);
    libraryImportPlan = null;
    if (ui.libraryReview) { ui.libraryReview.hidden = true; ui.libraryReview.removeAttribute("aria-busy"); }
    if (ui.libraryApply) ui.libraryApply.disabled = true;
    if (tell) { message("Import canceled. Nothing imported."); workspaceControl(ui.tabLib)?.focus(); }
  }
  function commitLibraryImport() {
    if (!libraryImportPlan) return false;
    const r = custom.commitCollectionPreflight(libraryImportPlan);
    cancelLibraryImport(false);
    if (!r.ok) { libraryImportError(r); return false; }
    renderLibrary(); showPane("library");
    message("Imported " + r.added + " circuits · " + r.skipped + " duplicates kept unchanged" + (r.durable ? "" : " · storage unavailable: export a backup before reloading"), !r.durable);
    workspaceControl(ui.tabLib)?.focus();
    return true;
  }
  async function loadCollection(data, generation) {
    if (generation == null) { cancelLibraryImport(false); generation = libraryImportGeneration; }
    const valid = () => generation === libraryImportGeneration;
    showPane("library");
    ui.libraryReview.hidden = false; ui.libraryReview.setAttribute("aria-busy", "true"); ui.libraryApply.disabled = true;
    paintLibraryProgress({ done: 0, total: data && Array.isArray(data.items) ? data.items.length : 0, added: 0, skipped: 0, records: [] });
    ui.libraryCancel.focus();
    const r = await custom.preflightCollection(data, TrackValidate.check, { valid, onProgress: (p) => { if (valid()) paintLibraryProgress(p); } });
    if (!valid()) { custom.cancelCollectionPreflight(r); return false; }
    ui.libraryReview.removeAttribute("aria-busy");
    // A refused preflight closes the review box as CANCEL does (#11799 E3); the message says why.
    if (!r.ok) { cancelLibraryImport(false); libraryImportError(r); workspaceControl(ui.tabLib)?.focus(); return false; }
    libraryImportPlan = r; ui.libraryApply.disabled = false;
    message("Review " + r.added + " additions and " + r.skipped + " duplicates, then IMPORT. Nothing imported yet.");
    ui.libraryApply.focus();
    return true;
  }
  async function importLibraryFile(file) {
    cancelLibraryImport(false);
    const generation = libraryImportGeneration;
    if (!file || !(file.size <= IMPORT_MAX * custom.LIMITS.items)) { message("Library file is too large (" + (IMPORT_MAX * custom.LIMITS.items >> 10) + " KB max)", true); return false; }
    try {
      const data = JSON.parse(await file.text());
      return generation === libraryImportGeneration ? await loadCollection(data, generation) : false;
    } catch (_) { if (generation === libraryImportGeneration) message("Could not read the library file. Nothing imported.", true); return false; }
  }
  const tooBig = (what, max) => { message("That is too big to be an Apex 26 " + what + " (" + (max >> 10) + " KB max)", true); return false; };
  async function importFile(file) {
    const generation = ++replacementGeneration;
    // An exported circuit is a few KB, a library at most LIMITS.items of them; never read a larger file to find out (#11791 A3).
    if (!file || !(file.size <= IMPORT_MAX * custom.LIMITS.items)) return tooBig("circuit or library", IMPORT_MAX * custom.LIMITS.items);
    try { const text = await file.text(); return generation === replacementGeneration ? await loadFrom(text, generation) : false; } catch (e) { if (generation === replacementGeneration) message("Could not read that file", true); return false; }
  }
  /** Load a design from any of: a share link, a bare APXT1 code, or an exported file's JSON. */
  async function loadFrom(text, generation = ++replacementGeneration) {
    const s = String(text || "").trim();
    if (!s) { message("Paste a share code or link first", true); return false; }
    // Every route (paste, LOAD, a file) stops a huge blob before JSON.parse or the codec (#11547).
    // An EXPORT ALL library outgrows one circuit's cap: a head naming the library format gets the library's cap (#11791 A3).
    const lib = s[0] === "{" && s.slice(0, 256).includes(JSON.stringify(custom.COLLECTION_FORMAT));
    if (s.length > (lib ? IMPORT_MAX * custom.LIMITS.items : IMPORT_MAX)) return lib ? tooBig("library", IMPORT_MAX * custom.LIMITS.items) : tooBig("circuit", IMPORT_MAX);
    let code = null, fromDesign = null;
    if (s[0] === "{") {
      let obj = null; try { obj = JSON.parse(s); } catch (_) { obj = null; }
      if (obj && obj.format === custom.COLLECTION_FORMAT) return loadCollection(obj);
      if (s.length > IMPORT_MAX) return tooBig("circuit", IMPORT_MAX);
      const f = TrackCodec.fromFile(obj);
      if (!f) { message("Not an Apex 26 circuit file", true); return false; }
      // The file's design is the richer record; its code is the fallback (#6871).
      if (f.design) { try { fromDesign = custom.sanitize(f.design); } catch (_) { fromDesign = null; } }
      if (!fromDesign) code = f.code || null;
    } else if (/[#&]track=/.test(s)) {
      try { code = TrackCodec.fromHash(s.slice(Math.max(0, s.indexOf("#")))); } catch (_) { code = null; }
      if (!code) { message("That link carries no readable share code", true); return false; }
    } else code = s;
    let it = fromDesign;
    if (!it && code) {
      let r = null;
      try { r = await TrackCodec.decode(code); } catch (_) { r = null; }
      if (generation !== replacementGeneration) return false;
      if (!r) { message("That share code could not be read", true); return false; }
      if (!r.ok) { message("That share code was refused (" + r.reason + ")", true); return false; }
      it = r.design;
    }
    if (!it) { message("That design could not be loaded", true); return false; }
    const kept = load(it, "import");
    showPane("design");
    message("Loaded " + it.name + " — SAVE to keep it in MY CIRCUITS" + keptNote(kept));
    return true;
  }
  function clampParam(key, v) {
    const k = TrackStamps.KINDS[tool] || TrackStamps.KINDS.corner;
    const lo = k.min && k.min[key] != null ? k.min[key] : (key === "L" ? 20 : 10), hi = k.max && k.max[key] != null ? k.max[key] : (key === "L" ? 1200 : 600);
    return Math.min(hi, Math.max(lo, Math.round(v)));
  }
  function refreshControls() {
    if (!built || !design) return;
    refreshMapView();
    if (ui.modes) for (const b of ui.modes.children) {
      const on = b.dataset.mode === mode;
      b.classList.toggle("active", on); Dom.paintPressed(b, on);
    }
    for (const b of ui.tools.children) { const on = b.dataset.tool === tool; b.classList.toggle("active", on); Dom.paintPressed(b, on); }
    const kind = TrackStamps.KINDS[tool];
    const showElev = mode === "elevation";
    if (ui.toolsGroup) ui.toolsGroup.hidden = mode !== "edit";
    // #1039: keep 2 CORNERS in the rail so numbering never skips 1 → 3; hide only stamp controls (and only outside EDIT).
    if (ui.shape) ui.shape.hidden = mode !== "edit";
    if (ui.elevGroup) ui.elevGroup.hidden = !showElev;
    // Banking/kerbs live in elevation mode (road cross-section); turn BANK ° also
    // stays under TURNS when a corner is selected (buildAuthoring).
    if (ui.bankGroup) ui.bankGroup.hidden = !showElev;
    if (ui.themeGroup) ui.themeGroup.hidden = !(mode === "scenery");
    if (ui.shapeHint) ui.shapeHint.hidden = !!kind || mode !== "edit";
    if (ui.apply) ui.apply.hidden = !kind || mode !== "edit";
    for (const key of ["L", "R", "deg"]) {
      const row = ui.paramRows[key];
      row.hidden = !(kind && key in kind.params) || mode !== "edit";
      if (!row.hidden) { params[key] = clampParam(key, params[key] != null ? params[key] : kind.params[key]); row._refresh(); }
    }
    const dir = !!(kind && "dir" in kind.params) && mode === "edit";
    ui.dirL.hidden = ui.dirR.hidden = !dir;
    if (kind && mode === "edit") {
      ui.dirL.classList.toggle("active", params.dir === 1); ui.dirR.classList.toggle("active", params.dir === -1);
      Dom.paintPressed(ui.dirL, params.dir === 1); Dom.paintPressed(ui.dirR, params.dir === -1);
      ui.apply.textContent = span >= 0 && sel >= 0 ? "REPLACE THE SELECTED SPAN" : sel >= 0 ? "STAMP AFTER POINT " + (sel + 1) : "STAMP AT THE START";
      ui.shapeLabel.textContent = "CORNERS · " + stampExample();
    } else if (ui.shapeLabel) {
      ui.shapeLabel.textContent = "CORNERS";
    }
    if (bridges && showElev) bridges.refresh({ design, sel });
    if (scenery) scenery.refresh({ design, sel, span, propKind });
    if (selectionPanel) selectionPanel.refresh({ design, sel, span, mode, selectionMode });
    if (ui.quickHeight) {
      ui.quickHeight.hidden = sel < 0 || (mode !== "edit" && !showElev);
      if (sel >= 0) {
        const count = S.spanIndices(sel, span, design.pts.length).length;
        ui.quickHeightLabel.textContent = "HEIGHT CHANGE (m) · " + count + (count === 1 ? " POINT" : " POINTS");
        ui.quickHeightHint.textContent = "Change all " + count + " by " + heightStep + " m. Keeps relative hills and your selection.";
        if (document.activeElement !== ui.heightDelta) ui.heightDelta.value = String(heightStep);
      }
      for (const b of root.querySelectorAll("[data-height-step]")) {
        const on = +b.dataset.heightStep === heightStep; b.classList.toggle("active", on); Dom.paintPressed(b, on);
      }
    }
    if (ui.elevActions) for (const b of ui.elevActions.children) b.disabled = sel < 0;
    if (document.activeElement !== ui.name) ui.name.value = design.name;
    if (ui.country) ui.country.value = design.country || "";
    ui.width._refresh();
    if (ui.undo) ui.undo.disabled = !undo.length;
    if (ui.redo) ui.redo.disabled = !redo.length;
    ui.start.disabled = ui.del.disabled = !(sel >= 0);
    if (ui.prevPt) { ui.prevPt.disabled = !design.pts.length; ui.prevPt.hidden = mode !== "test"; }
    if (ui.nextPt) { ui.nextPt.disabled = !design.pts.length; ui.nextPt.hidden = mode !== "test"; }
    if (ui.spanEnd) {
      ui.spanEnd.hidden = true; // RANGE is the single visible selection workflow.
      ui.spanEnd.disabled = !(sel >= 0);
      ui.spanEnd.classList.toggle("active", !!spanArm);
      Dom.paintPressed(ui.spanEnd, spanArm);
      ui.spanEnd.textContent = hasSpan() ? ("SPAN " + (sel + 1) + "–" + (span + 1)) : (spanArm ? "END POINT…" : "SELECT END");
    }
    ui.hint.textContent = ui.toolHint.textContent = toolHint();
    if (ui.elevNode) {
      ui.elevNode.hidden = !(showElev && sel >= 0);
      if (!ui.elevNode.hidden) {
        // SPAN: label shows the group so POINT m reads as a group offset.
        if (ui.elevNode._label) ui.elevNode._label.textContent = hasSpan() ? ("SPAN m · " + (sel + 1) + "–" + (span + 1)) : "POINT m";
        ui.elevNode._refresh();
      }
    }
    if (ui.kerbChips) for (const b of ui.kerbChips.children) {
      const on = b.dataset.kerb === kerbOf(design);
      b.classList.toggle("active", on); Dom.paintPressed(b, on);
    }
    if (ui.bermOn) {
      const on = bermsOn(design);
      ui.bermOn.classList.toggle("active", on); Dom.paintPressed(ui.bermOn, on);
      ui.bermOff.classList.toggle("active", !on); Dom.paintPressed(ui.bermOff, !on);
    }
    if (ui.circuitGroup) {
      ui.circuitGroup.hidden = mode === "scenery" || showElev;
      ui.circuitGroup._label.textContent = mode === "draw" ? "START A CIRCUIT" : mode === "test" ? "CIRCUIT DETAILS" : "ROAD";
      for (const node of [ui.name, ui.country]) node.hidden = mode !== "test";
      ui.width.hidden = ui.spanW.hidden = mode !== "edit";
      for (const node of [ui.reverse, ui.start, ui.del]) node.hidden = mode !== "edit";
      for (const node of [ui.heat, ui.testHere]) node.hidden = mode !== "test";
      ui.seedRow.hidden = ui.styleRow.hidden = mode !== "draw";
      ui.candidateSection.hidden = mode !== "draw";
    }
    if (ui.turnsGroup) ui.turnsGroup.hidden = mode === "draw" || mode === "scenery";
    if (ui.checksGroup) ui.checksGroup.hidden = mode !== "test";
    if (ui.sharingGroup) ui.sharingGroup.hidden = mode !== "test";
    if (root) root.dataset.mode = mode;
    if (workspace) { workspace.refresh(mode, tool); workspace.navigate(root.dataset.pane === "design" ? "design:" + mode : root.dataset.pane); }
    refreshAuthoring();
    syncProfile();
    if (ui.testHere) ui.testHere.setAttribute("aria-disabled", sel >= 0 ? "false" : "true");
  }
  // ── FIX: TrackFixes (the editor fixes module) repairs what it can; each is one UNDO entry ──
  const fixer = () => (typeof TrackFixes !== "undefined" && TrackFixes ? TrackFixes : null);
  function canFix(it) { const F = fixer(); try { return !!(F && F.canFix && F.canFix(it)); } catch (_) { return false; } }
  function fixIssue(it) {
    const F = fixer();
    let r = null;
    try { r = F && F.apply ? F.apply(design, it, verdict) : null; } catch (e) { Log.warn("track", "designer fix " + (it && it.code) + " threw: " + (e && e.message)); r = null; }
    if (!r || !r.design || r.design === design) { message("No automatic fix for this one", true); return false; }
    repair.preview(r.design, [it.code], "Fixed: " + (r.msg || it.code) + " — UNDO to revert");
    return true;
  }
  /** One UNDO entry for a remedy, keyed off issue.code (never issue.fix: the
   *  crossing's tag is "bridge"). A start remedy rotates point 0 like setStart;
   *  a length remedy rescales everything, so the view refits. */
  function commitFix(next, codes) {
    sel = codes.includes("start") ? 0 : -1; span = -1;
    commit(next, "fix");
    if (codes.includes("length") && cv) cv.fit();
  }
  function fixEverything() {
    const F = fixer();
    let r = null;
    try { r = F && F.fixAll ? F.fixAll(design, TrackValidate.check) : null; } catch (e) { Log.warn("track", "designer fix all threw: " + (e && e.message)); r = null; }
    const applied = r && Array.isArray(r.applied) ? r.applied : [];
    // Nothing applied → fixAll hands back the SAME design object: no commit.
    if (!r || !r.design || r.design === design || !applied.length) { message("Nothing here can be fixed automatically", true); return false; }
    repair.preview(r.design, applied, "Fixed " + applied.join(", ") + " — UNDO to revert");
    return true;
  }
  function renderIssues() {
    if (!ui.issues) return;
    while (ui.issues.firstChild) ui.issues.removeChild(ui.issues.firstChild);
    const list = verdict ? verdict.issues : [];
    if (ui.fixAll) ui.fixAll.hidden = !list.some((it) => it.level === "red" && canFix(it));
    if (!list.length) { const li = el("li", "td-issue", "All checks pass — ready to save and race"); li.dataset.level = "ok"; ui.issues.appendChild(li); return; }
    const order = { red: 0, amber: 1, info: 2 };
    for (const it of list.slice().sort((a, b) => (order[a.level] || 0) - (order[b.level] || 0))) {
      const li = el("li", "td-issue", it.msg); li.dataset.level = it.level; li.tabIndex = 0;
      const go = () => { if (Number.isFinite(it.s) && cv) cv.focusAt(it.s); if (Number.isFinite(it.ctrl)) { sel = it.ctrl; span = -1; cv.setSelection(sel, span); refreshControls(); } if (it.fix === "start" && sel >= 0) message("START HERE moves the line to the selected point"); };
      // The row's own presses only: a key or click on its FIX chip is the chip's.
      li.addEventListener("click", (ev) => { if (ev && ev.target && ev.target !== li) return; go(); });
      li.addEventListener("keydown", (ev) => { if (ev.target && ev.target !== li) return; if (ev.key === "Enter" || ev.key === " ") { ev.preventDefault(); go(); } });
      if (canFix(it)) {
        const fix = btn("FIX", "sel-chip", (ev) => { if (ev && ev.stopPropagation) ev.stopPropagation(); fixIssue(it); });
        fix.setAttribute("aria-label", "Fix: " + it.msg);
        li.appendChild(fix);
      }
      ui.issues.appendChild(li);
    }
  }
  function renderStats() {
    if (!ui.stats) return;
    while (ui.stats.firstChild) ui.stats.removeChild(ui.stats.firstChild);
    const st = verdict && verdict.stats, tr = verdict && verdict.tr;
    const cells = tr ? [
      fmtKm(tr.total), "est lap " + fmtLap(st && st.estLapS, "—", 1), "min R " + (st && st.minR != null ? st.minR + " m" : "—"),
      (st && st.turns != null ? st.turns : (verdict.turns || []).length) + " corners", design.pts.length + " pts", "seed " + design.seed,
    ] : [design.pts.length + " pts"];
    for (const c of cells) ui.stats.appendChild(el("span", "", c));
  }
  function renderLibrary() {
    if (!ui.lib) return;
    const active = document.activeElement, cards = Array.from(ui.lib.children);
    const at = cards.findIndex((card) => card.contains(active));
    const action = at < 0 ? -1 : Array.from(cards[at].querySelectorAll("button")).indexOf(active);
    const focusedId = at < 0 ? null : cards[at].dataset.trackId;
    if (ui.recoverDraft) ui.recoverDraft.hidden = !draftItem(true);
    while (ui.lib.firstChild) ui.lib.removeChild(ui.lib.firstChild);
    const items = custom.list();
    if (!items.length) ui.lib.appendChild(el("div", "td-empty", "No saved circuits yet — open DESIGN, then SAVE your circuit. Saved circuits also show under MY CIRCUITS in the RACE picker."));
    for (const it of items) {
      const card = el("div", "td-card"); card.dataset.trackId = it.id;
      const c = el("canvas"); c.width = 320; c.height = 220; c.setAttribute("aria-hidden", "true");
      const def = Tracks.LIST.find((t) => t.id === it.id);
      try { if (def) TrackMaps.draw(c, def, { width: 3, color: "#f6f6f9" }); } catch (e) { Log.warn("track", "library thumbnail failed: " + (e && e.message)); }
      const name = el("strong", "", it.name);
      const meta = el("div", "td-card-meta", fmtKm(it.lengthM) + " · " + (TrackThemes.get(it.theme).label || it.theme) + " · " + (it.turns ? it.turns.length : 0) + " corners");
      const row = el("div", "td-chips");
      const editB = btn("EDIT", "sel-chip", () => { const kept = load(it, "library", it.id); showPane("design"); message("Editing " + it.name + keptNote(kept)); });
      editB.setAttribute("aria-label", "Edit " + it.name);
      const raceB = btn("RACE", "sel-chip", () => raceId(it.id, "gp"));
      raceB.setAttribute("aria-label", "Race " + it.name);
      const armed = confirmDel === it.id;
      const delB = btn(armed ? "DELETE?" : "DELETE", armed ? "sel-chip armed" : "sel-chip", () => {
        if (confirmDel !== it.id) { confirmDel = it.id; renderLibrary(); return; }
        confirmDel = null; const removed = custom.remove(it.id);
        if (design && design.id === it.id) delete design.id;
        if (design && design.originId === it.id) delete design.originId;
        renderLibrary();
        message(removed.durable ? "Deleted " + it.name : "Removed " + it.name + " for now — deletion could not be saved and it may return after reload", !removed.durable);
      });
      delB.setAttribute("aria-label", (armed ? "Confirm delete " : "Delete ") + it.name);
      row.append(editB, raceB, delB);
      card.append(c, name, meta, row);
      ui.lib.appendChild(card);
    }
    if (action >= 0 && openFlag && !ui.paneLib.hidden) {
      const same = items.findIndex((it) => it.id === focusedId);
      const card = ui.lib.children[same < 0 ? Math.min(at, items.length - 1) : same];
      // A removed row lands on EDIT, so repeating Enter cannot delete its neighbour.
      const target = card && card.querySelectorAll("button")[same < 0 ? 0 : action];
      (target || workspaceControl(ui.tabLib)).focus();
    }
  }

  // ── lifecycle ─────────────────────────────────────────────────────────────
  function init(G_, deps) {
    G = G_ || G; custom = (deps && deps.custom) || custom || (typeof CustomTracks !== "undefined" ? CustomTracks : null);
    root = (deps && deps.root) || document.getElementById("trackdesigner");
    if (!root || !custom) { Log.warn("track", "track designer: no #trackdesigner dialog in this shell"); return false; }
    build();
    if (!lifecycleWired) {
      const flush = () => { if (!draftT) return; saveDraft(); if (typeof GameStore !== "undefined" && GameStore.store && GameStore.store.mirrorFlush) GameStore.store.mirrorFlush(); };
      if (typeof window !== "undefined" && window.addEventListener) window.addEventListener("pagehide", flush);
      if (document.addEventListener) document.addEventListener("visibilitychange", () => { if (document.visibilityState === "hidden") flush(); });
      lifecycleWired = true;
    }
    return true;
  }
  function onBack(ev) {
    if (ev.target?.closest?.("#screen-arranger")) return;
    if (workspace && workspace.closeMenu(ev)) return;
    if (ev.type === "keydown" && (ev.key === "z" || ev.key === "Z") && (ev.ctrlKey || ev.metaKey)) {
      if (!openFlag) return;
      const t = ev.target;
      if (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.tagName === "SELECT" || t.isContentEditable)) return;
      ev.preventDefault();
      if (ev.shiftKey) doRedo(); else doUndo();
      return;
    }
    if (profileBack(ev)) return;
    if (!openFlag || !canvas || sel < 0 || document.activeElement !== canvas) return;
    if (ev.type === "keydown" && ev.key !== "Escape") return;
    ev.preventDefault(); ev.stopPropagation();
    sel = -1; span = -1;
    if (cv) cv.setSelection(sel, span);
    refreshControls();
    const first = (ui.modes && ui.modes.children[0]) || (ui.tools && ui.tools.children[0]);
    if (first) first.focus();
  }
  function open(opts) {
    invalidateShares();
    ++replacementGeneration;
    if (!built && !init()) return false;
    // A share link opened while the screen is up (hashchange) must not make
    // close() hand focus back into the hidden dialog.
    if (!openFlag) {
      returnFocus = document.activeElement;
      onClose = opts?.onClose || null;
    }
    if (cv) cv.reset();
    if (prof) prof.reset();   // a drag or live height from the last visit must not carry in (#12419 M1)
    // A fresh page has the player's unsaved draft only on disk: bring it in
    // first, so a share link's design replaces it through stash(), not over it.
    if (!design && opts && opts.design) {
      const it = draftItem();
      if (it) { load(it, "draft", it.originId); if (!custom.get(it.id)) savedSnap = null; }
    }
    if (opts && opts.design) { const kept = load(opts.design, "open", opts.shared ? null : opts.originId); if (opts.shared) message("Shared circuit loaded — SAVE to keep it in MY CIRCUITS" + keptNote(kept)); }
    else if (!design) {
      const it = draftItem();
      if (it) { load(it, "draft", it.originId); if (!custom.get(it.id)) savedSnap = null; message("Draft restored"); }
      else { design = blank(); afterChange("blank"); randomise(design.seed); randomisedOnOpen = true; undo.length = 0; redo.length = 0; refreshControls(); }
    }
    root.hidden = false; openFlag = true; checksSaid = null;
    if (seatFootFn) seatFootFn(true);   // a resize while closed was skipped
    showPane("design");
    hideCtx();
    showCoach();
    confirmDel = null;
    Log.info("track", "designer open");
    // Boxes exist only once TopModal's observer has opened the dialog (a
    // microtask after the hidden flip): size and fit the canvas then.
    requestAnimationFrame(() => { if (openFlag && cv) { cv.resize(); cv.fit(); } });
    // Focus the first-open card's HOW TO while the card is up: focusing the first
    // tool chip scrolled a phone's rail past the card (portrait, 412x915, measured).
    queueMicrotask(() => {
      if (!openFlag) return;
      // Prefer MODE tabs so the coach (docked below) never steals the first focus scroll.
      const first = (ui.modes && ui.modes.firstChild) || (ui.coach && ui.coachFirst) || (ui.tools && ui.tools.firstChild);
      if (first) first.focus();
    });
    if (draftStale) {   // storage may have room again since the last visit
      saveDraft();
      if (draftStale && !draftRefused) message(STALE_TEXT, true);   // RACE closed the screen over SAVE's own message
    }
    schedulePreview();
    if (opts && opts.resume) resume(opts.resume);
    return true;
  }
  /** The close button and Escape. A draft first refused here holds the screen open once, so the player can
   *  EXPORT or RETRY; leaving again closes it. */
  function leave() {
    const known = draftRefused;
    if (saveDraft() || known) { close(); return; }
    showPane("design");
    message("Draft NOT saved — EXPORT it or RETRY. Close again to leave without saving", true);
    ui.draftRetry.focus();
  }
  function close(starting = false) {
    if (!root || !openFlag) return;
    invalidateShares();
    ++replacementGeneration;   // pending single-circuit reads/decodes no longer own this visit
    saveDraft();
    clearTimeout(previewT); previewT = 0;   // open() schedules a fresh preview
    if (typeof cancelAnimationFrame === "function") cancelAnimationFrame(fromFrame);
    ++fromJob;
    if (ui.from) ui.fromBtn.setAttribute("aria-expanded", "false");
    if (ui.from) { while (ui.from.firstChild) ui.from.removeChild(ui.from.firstChild); ui.from.hidden = true; }
    clearCandidates();
    cancelLibraryImport(false);
    if (repair) repair.cancel();
    if (cv) cv.reset();
    if (prof) prof.reset();
    hideCtx();
    // An unanswered SAME CIRCUIT sheet is fixed to body: leaving drops the save (G431).
    dismissLabel();
    // The card is a one-time note: seen for one visit is enough (GOT IT also stores it).
    if (ui.coach) dismissCoach(false);
    randomisedOnOpen = false;
    root.hidden = true; openFlag = false;
    Log.info("track", "designer close");
    const back = onClose, opener = returnFocus;
    onClose = null; returnFocus = null;
    const focus = back?.(starting === true) || opener;
    // The native dialog releases the underlying picker on its hidden mutation.
    if (back && starting !== true) queueMicrotask(() => { if (!openFlag && focus?.isConnected) focus.focus?.(); });
    else if (focus?.isConnected) focus.focus?.();
  }
  const isOpen = () => openFlag;
  /** For tests and the agent: a plain snapshot of what the screen shows. */
  function state() {
    return {
      open: openFlag, tool, mode, sel, span, selectionMode, spanArm: !!spanArm, pending: !!previewT, propKind, view: cv ? cv.view() : null,
      design: circuit(),
      ok: !!(verdict && verdict.ok), red: verdict ? verdict.red : null, amber: verdict ? verdict.amber : null,
      issues: verdict ? verdict.issues.map((i) => i.code + ":" + i.level) : [],
      stats: verdict && verdict.stats ? copy(verdict.stats) : null,
      lengthM: verdict && verdict.tr ? Math.round(verdict.tr.total) : null,
      undo: undo.length, redo: redo.length, library: custom ? custom.list().map((i) => i.id) : [],
      lastCode,
      corners: ins.map((c) => ({ n: c.n, dir: c.dir, angDeg: Math.round(c.angDeg), R: Math.round(c.R), kmh: Math.round(c.vApex * 3.6), lenM: Math.round(c.lenM), i0: c.i0, i1: c.i1, fit: c.fit ? copy(c.fit) : null })),
      heat: heatOn, elevationHeat: heightHeatOn,
      candidates: cands.map((c) => ({ seed: c.seed >>> 0, score: +c.score.toFixed(3) })),
      thumbs: { cached: thumbTr.size, maxPts: Math.max(0, ...[...thumbTr.values()].map((t) => t.n)) },
      coach: !!ui.coach,
    };
  }

  // ── insight: TURNS, SPEED, TRACK OF THE DAY, START FROM (TrackInsight) ──
  // ins: the TURNS rows of the last preview; heatV: its per-node speeds (m/s).
  let ins = [], heatOn = false, heightHeatOn = false, heatV = null, fromJob = 0, fromFrame = 0;
  // START FROM: def id → the OUTLINE DesignerCanvas.thumb strokes ({ px, pz, n }, at most
  // THUMB_PTS points), built once. It held each whole line-less centreline: 52 circuits,
  // ~4 MB pinned for the page after the panel opened once, for a 160×110 card.
  const thumbTr = new Map(), THUMB_PTS = 256;
  function thumbOutline(tr) {
    const step = Math.max(1, Math.ceil(tr.n / THUMB_PTS)), n = Math.ceil(tr.n / step);
    const px = new Float32Array(n), pz = new Float32Array(n);
    for (let k = 0; k < n; k++) { px[k] = tr.px[k * step]; pz[k] = tr.pz[k * step]; }
    return { px, pz, n };
  }
  const insight = () => (typeof TrackInsight !== "undefined" ? TrackInsight : null);
  /** The 4 DETAILS rows become [RANDOMISE][TRACK OF THE DAY][START FROM…] over
   *  [REVERSE]…[FIT VIEW][SPEED]; the START FROM cards and a TURNS group after 5 CHECKS. */
  function buildInsight(pane, circuit, actions, before) {
    const seedRow = el("div", "td-chips"); ui.seedRow = seedRow;
    ui.totd = btn("TRACK OF THE DAY", "sel-chip", () => trackOfTheDay());
    ui.fromBtn = btn("START FROM…", "sel-chip", () => toggleStartFrom());
    ui.fromBtn.setAttribute("aria-expanded", "false");
    ui.randomise.remove();                              // moves up from the actions row
    seedRow.append(ui.randomise, ui.totd, ui.fromBtn);
    circuit.insertBefore(seedRow, actions);
    ui.heat = btn("SPEED", "sel-chip", () => toggleHeat());
    ui.heat.setAttribute("aria-pressed", "false");
    ui.heat.setAttribute("aria-label", "Speed map: colour the road slow (yellow) to fast (purple)");
    // SPEED sits before TEST HERE (#766 appends that chip last; the doc reads "… FIT VIEW · SPEED · TEST HERE").
    actions.insertBefore(ui.heat, ui.testHere && ui.testHere.parentNode === actions ? ui.testHere : null);
    ui.from = el("div", "td-grid"); ui.from.hidden = true; ui.from.setAttribute("aria-label", "Start from a real circuit");
    circuit.appendChild(ui.from);
    const turns = group("TURNS"); ui.turnsGroup = turns;
    ui.turns = el("ul", "td-issues"); ui.turns.setAttribute("aria-label", "Corners, in driving order");
    turns.appendChild(ui.turns);
    pane.appendChild(DesignerFollowup.learningPanel({ el, btn, ensure: (def) => (def._metaOnly && G && G.ensureCircuit ? G.ensureCircuit(Tracks.LIST.indexOf(def)) : null) }).root);
    pane.insertBefore(turns, before);
  }
  const fmtTurn = (c) => "T" + c.n + " · " + (c.dir < 0 ? "RIGHT " : "LEFT ") + Math.round(Math.abs(c.angDeg)) + "° · R " + Math.round(c.R) + " m · " + Math.round(c.vApex * 3.6) + " km/h · " + Math.round(c.lenM) + " m" + turnTags(c);
  /** After each preview: the TURNS rows and, while SPEED is on, the road's colours. */
  function renderInsight() {
    const I = insight(), tr = verdict && verdict.tr;
    heatV = I && tr ? verdict.v || I.speedProfile(tr) : null;   // check() already built it (#11665)
    ins = I && tr ? I.corners(tr, design.pts, heatV, verdict.turns) : [];
    refreshHeat();
    refreshAuthoring();
    if (!ui.turns) return;
    while (ui.turns.firstChild) ui.turns.removeChild(ui.turns.firstChild);
    if (!ins.length) { const li = el("li", "td-issue", tr ? "No corners yet" : "Build a loop to list its corners"); li.dataset.level = "info"; ui.turns.appendChild(li); return; }
    for (const c of ins) {
      const li = el("li", "td-issue", fmtTurn(c)); li.dataset.level = "info"; li.tabIndex = 0;
      li.setAttribute("aria-label", fmtTurn(c).replace(/·/g, ",") + ". Select to reshape it with the " + (c.fit ? c.fit.kind : "corner") + " tool");
      li.addEventListener("click", () => selectCorner(c.n));
      li.addEventListener("keydown", (ev) => { if (ev.key === "Enter" || ev.key === " ") { ev.preventDefault(); selectCorner(c.n); } });
      ui.turns.appendChild(li);
    }
  }
  /** A TURNS row: select its control span, centre on the apex, and prefill the
   *  CORNER (or HAIRPIN) tool with the arc that fits the span — 2 CORNERS then
   *  offers REPLACE THE SELECTED SPAN. No data-model field: the fit is the record. */
  function selectCorner(n) {
    if (previewT || !verdict) runPreview();
    const c = ins.find((x) => x.n === n);
    if (!c || !(c.i0 >= 0) || !(c.i1 >= 0) || !c.fit) { message("Turn " + n + " cannot be selected", true); return false; }
    sel = c.i0; span = c.i1;
    params = Object.assign({}, params, { R: c.fit.R, dir: c.fit.dir }, c.fit.kind === "corner" ? { deg: c.fit.deg } : {});
    if (cv) { cv.setSelection(sel, span); cv.focusAt(c.sApex); }
    if (mode !== "elevation" && mode !== "test") setTool(c.fit.kind);
    refreshControls();
    message("T" + n + (mode === "elevation" ? " selected — set BANK ° below" : mode === "test" ? " selected — TEST HERE to drive this section" : " selected — tune it and press REPLACE THE SELECTED SPAN"));
    return true;
  }
  function refreshHeat() {
    for (const [button, on] of [[ui.heat, heatOn], [ui.heightHeat, heightHeatOn]]) if (button) {
      Dom.paintPressed(button, on); button.classList.toggle("active", on);
    }
    if (cv && cv.setHeat) cv.setHeat(heightHeatOn ? verdict && verdict.tr && verdict.tr.py : heatOn ? heatV : null, heightHeatOn ? "elevation" : "speed");
  }
  function toggleHeat(on) {
    heatOn = on == null ? !heatOn : !!on;
    if (heatOn) heightHeatOn = false;
    refreshHeat();
    return heatOn;
  }
  function toggleElevationHeat(on) {
    heightHeatOn = on == null ? !heightHeatOn : !!on;
    if (heightHeatOn) heatOn = false;
    refreshHeat();
    return heightHeatOn;
  }
  /** TRACK OF THE DAY: the same RANDOMISE seed for everyone on one UTC day. */
  function trackOfTheDay(day) {
    const I = insight(); if (!I) return false;
    const seed = I.totdSeed(day), ok = randomise(seed);
    if (ok) message("Track of the day (" + I.dayKey(day) + ") — seed " + seed);
    return ok;
  }
  /** START FROM: a shipped circuit traced into a new design (one UNDO entry; SAVE adds, never replaces). */
  function startFrom(id) {
    const I = insight();
    const def = Tracks.LIST.find((t) => t.id === id && !t.custom);
    if (!I || !def) { message("That circuit is not available", true); return false; }
    const generation = ++replacementGeneration;
    // Picker entries may still be metadata only. Hydrate just the chosen circuit;
    // edits, another pick or closing the screen revoke this pending replacement.
    if (def._metaOnly) {
      if (!G || typeof G.ensureCircuit !== "function") { message("Could not load " + def.name, true); return false; }
      // Pin the map view before "Loading…" reflows the foot: a mid-hydration
      // resize must not re-fit under a drag the player (or the pending-drag
      // spec) already aimed — that miss became a pan with no onBegin (#6031).
      if (cv && cv.holdFit) cv.holdFit(true);
      message("Loading " + def.name + "…");
      const releaseFit = () => { if (cv && cv.holdFit) cv.holdFit(false); };
      return Promise.resolve().then(() => G.ensureCircuit(Tracks.LIST.indexOf(def))).then(async () => {
        if (generation !== replacementGeneration) return false;
        if (def._metaOnly) { message("Could not load " + def.name, true); return false; }
        // A handle press can still become a drag after hydrate resolves; wait
        // for the map/profile gesture to go idle, then re-check the generation
        // so a deliberate move revokes and a selection-only tap still applies.
        if (cv && cv.whenIdle) await cv.whenIdle();
        if (prof && prof.whenIdle) await prof.whenIdle();
        if (generation !== replacementGeneration) return false;
        return traceCircuit(I, def);
      }).catch((e) => {
        if (generation === replacementGeneration) message("Could not load " + def.name + " — try again", true);
        Log.warn("track", "start from " + id + " failed: " + (e && e.message || e));
        return false;
      }).finally(releaseFit);
    }
    return traceCircuit(I, def);
  }
  function traceCircuit(I, def) {
    let f = null;
    try { f = I.fromCircuit(def); } catch (e) { Log.warn("track", "start from " + def.id + " failed: " + (e && e.message || e)); f = null; }
    if (!f || f.pts.length < CustomTracks.LIMITS.ptsMin) { message("Could not trace " + def.name, true); return false; }
    sel = -1; span = -1;
    replaceLoop(Object.assign(freshLoop(design, f.pts, (Date.now() % 4294967296) >>> 0), { baseHW: f.baseHW, name: CustomTracks.sanitizeName(def.name + " REMIX") }), "seed:" + def.id);
    if (ui.name) ui.name.value = design.name;
    if (cv) cv.fit();
    if (ui.from) { ui.from.hidden = true; ui.fromBtn.setAttribute("aria-expanded", "false"); }
    message(def.name + " traced — make it yours, UNDO to go back");
    return true;
  }
  function toggleStartFrom() {
    if (!ui.from) return false;
    const open = ui.from.hidden;
    ui.from.hidden = !open; ui.fromBtn.setAttribute("aria-expanded", open ? "true" : "false");
    if (open) renderStartFrom();                        // cheap: the outlines are memoised
    return open;
  }
  const cornerCount = (def) => (def._metaOnly ? "…" : ((def.turns && def.turns.length) || 0)) + " corners";   // a stub has no turns yet
  /** One card per shipped circuit; the outlines draw ONE per frame from a
   *  memoised line-less build (DesignerCanvas.thumb — never TrackMaps' baked line). */
  function renderStartFrom() {
    while (ui.from.firstChild) ui.from.removeChild(ui.from.firstChild);
    const job = ++fromJob, queue = [];
    for (const def of Tracks.LIST) {
      if (def.custom) continue;
      const card = el("div", "td-card");
      const c = el("canvas"); c.width = 160; c.height = 110; c.setAttribute("aria-hidden", "true");
      const meta = el("div", "td-card-meta", (+def.lengthKm || 0).toFixed(2) + " km · " + cornerCount(def));
      const go = btn(def.name, "sel-chip", () => startFrom(def.id));
      go.setAttribute("aria-label", "Start from " + def.name);
      card.append(c, meta, go);
      ui.from.appendChild(card);
      queue.push([c, def, meta]);
    }
    const next = () => {
      if (job !== fromJob || !queue.length || ui.from.hidden) return;   // closed: the next open starts over
      const [c, def, meta] = queue[0];
      // A picker stub has no path or turns: hydrate it first (the game boots meta-only).
      if (def._metaOnly && G && G.ensureCircuit && !thumbTr.has(def.id)) {
        return void Promise.resolve().then(() => G.ensureCircuit(Tracks.LIST.indexOf(def))).catch(() => {}).then(() => {
          if (def._metaOnly) queue.shift();             // still a stub (load failed): leave this card blank
          else meta.textContent = meta.textContent.replace(/\S+ corners$/, cornerCount(def));
          next();
        });
      }
      queue.shift();
      try {
        let tr = thumbTr.get(def.id);
        if (!tr) { tr = thumbOutline(Tracks.buildCenterline(def, { line: false })); thumbTr.set(def.id, tr); }
        DesignerCanvas.thumb(c, tr, { color: "#f6f6f9", width: 2 });
      } catch (e) { Log.warn("track", "start-from thumbnail " + def.id + " failed: " + (e && e.message)); }
      fromFrame = requestAnimationFrame(next);
    };
    fromFrame = requestAnimationFrame(next);
  }

  // ── authoring: SPIRAL m, SPAN WIDTH m, the SELECTED TURN's BANK ° ─────────
  // No data-model field: SPIRAL is a stamp parameter (TrackStamps.spiralSweep),
  // SPAN WIDTH writes an hwZone and BANK a bankZone — the shapes sanitize and
  // the share code already carry. Neither zone kind is a REMAP edit: the
  // control points do not move, and a later insert / delete / stamp carries
  // the zone along through remapZones, a move or nudge through moveZones.
  const ZONE_EPS = 1e-9;
  /** 2 CORNERS: SPIRAL m before the direction chips (the curved kinds only);
   *  4 DETAILS: SPAN WIDTH m under HALF-WIDTH; TURNS: a SELECTED TURN block. */
  function buildAuthoring() {
    ui.spiral = stepper("SPIRAL m", () => params.Ls || 0, (v) => { params.Ls = clampParam("Ls", v); refreshControls(); }, 5);
    ui.shape.insertBefore(ui.spiral, ui.dirL.parentNode);
    // Right after HALF-WIDTH (children indexes in the browser and in the test DOM alike).
    const box = ui.width.parentNode, at = Array.prototype.indexOf.call(box.children, ui.width);
    ui.spanW = stepper("SPAN WIDTH m", spanHW, (v) => setSpanWidth(v), 0.1, (v) => (hasSpan() ? v.toFixed(1) : "—"));
    // Stable ids: SettingDeps.EXPLAIN says why −/+ are aria-disabled (#2851).
    ui.spanW.children[1].id = "td-spanw-dn"; ui.spanW.children[3].id = "td-spanw-up";
    box.insertBefore(ui.spanW, box.children[at + 1] || null);
    ui.turnPick = el("div"); ui.turnPick.hidden = true; ui.turnPick.setAttribute("role", "group"); ui.turnPick.setAttribute("aria-label", "Selected turn");
    ui.turnPickLabel = el("div", "td-label", "SELECTED TURN");
    ui.bank = stepper("BANK °", pickedBank, (v) => { const c = pickedTurn(); if (c) setCornerBank(c, v); }, 2, (v) => (v ? v + "°" : "FLAT"));
    ui.turnPick.append(ui.turnPickLabel, ui.bank);
    ui.turns.parentNode.appendChild(ui.turnPick);
  }
  /** The stepper's − and + (stepper() builds label, −, value, +). */
  const stepBtns = (row) => [row.children[1], row.children[3]];
  function refreshAuthoring() {
    if (!built || !design || !ui.spiral) return;
    const kind = TrackStamps.KINDS[tool], curved = !!(kind && "Ls" in kind.params);
    ui.spiral.hidden = !curved;
    if (curved) { params.Ls = clampParam("Ls", params.Ls != null ? params.Ls : kind.params.Ls); ui.spiral._refresh(); }
    const on = hasSpan();
    ui.spanW.setAttribute("aria-disabled", on ? "false" : "true");
    for (const b of stepBtns(ui.spanW)) b.setAttribute("aria-disabled", on ? "false" : "true");
    ui.spanW._refresh();
    const c = pickedTurn();
    ui.turnPick.hidden = !c || mode !== "elevation";
    if (c) { ui.turnPickLabel.textContent = "SELECTED TURN · T" + c.n; ui.bank._refresh(); }
  }
  // SPAN WIDTH: the span sel → span in driving order (REPLACE's span), as
  // control-polygon arc fractions — the frame remapZones keeps and toRaw maps
  // to the engine's index fractions (CustomTracks.arcToIndexFrac).
  function spanFracs() {
    const c = TrackZones.cumArc(design.pts), L = c[design.pts.length];
    return L > 0 ? [c[sel] / L, c[span] / L] : null;
  }
  /** Two lap ranges share road (s1 < s0 runs over the line; touching ends do not count).
   *  {s0: 0, s1: 1} is the whole lap (CustomTracks keeps it; zones.js / fixes.js
   *  carry it whole): its wrapped length is 0, so it is caught first. */
  function rangesOverlap(a0, a1, b0, b1) {
    if ((a0 === 0 && a1 === 1) || (b0 === 0 && b1 === 1)) return true;
    const len = (x0, x1) => TrackZones.wrap01(x1 - x0);
    const inside = (x, x0, x1) => { const d = TrackZones.wrap01(x - x0); return d > ZONE_EPS && d < len(x0, x1) - ZONE_EPS; };
    return Math.abs(TrackZones.wrap01(a0 - b0 + 0.5) - 0.5) < ZONE_EPS || inside(b0, a0, a1) || inside(a0, b0, b1);
  }
  function spanHW() {
    if (!design) return 7;
    const f = hasSpan() ? spanFracs() : null;
    // The engine keeps the narrower where zones overlap (def.js applyHwZones).
    let hw = design.baseHW;
    if (f) for (const q of design.hwZones || []) if (rangesOverlap(f[0], f[1], q.s0, q.s1)) hw = Math.min(hw, q.hw);
    return hw;
  }
  /** The parts of zone z outside the lap range [s0, s1) (wrap-aware): 0, 1 or 2
   *  zones with z's hw and ease. The full lap {0, 1} leaves the range's complement. */
  function zoneOutside(z, s0, s1) {
    if (z.s0 === 0 && z.s1 === 1) return [Object.assign({}, z, { s0: s1, s1: s0 })];
    // Unrolled on the line from z.s0; each kept end is one of the four given
    // fractions, stored as-is (wrap01's +1 would shift the low bits).
    const w = TrackZones.wrap01, ze = z.s0 + w(z.s1 - z.s0), out = [];
    for (const k of [-1, 0, 1]) {
      const c0 = s1 + k, c1 = c0 + 1 - w(s1 - s0);
      const a = z.s0 >= c0 ? z.s0 : s1, b = ze <= c1 ? z.s1 : s0;
      if (Math.min(ze, c1) - Math.max(z.s0, c0) > ZONE_EPS) out.push(Object.assign({}, z, { s0: a, s1: b }));
    }
    return out;
  }
  /** Set the selected span to half-width hw (5 m … the base): one hwZone. A zone
   *  it overlaps keeps the road outside the span (a full-lap narrowing stays on
   *  the rest of the lap); the base width clears the span. The engine only ever
   *  narrows (def.js applyHwZones keeps the smaller), so the base is the top. */
  function setSpanWidth(hw) {
    if (!hasSpan()) { message(window.matchMedia?.("(pointer: coarse)").matches ? "Select a span first: tap RANGE, then two points (or a row under TURNS)" : "Select a span first: click a point, then shift-click a second (or click a row under TURNS)", true); return false; }
    const LIM = CustomTracks.LIMITS, base = design.baseHW;
    hw = Math.round(Math.min(base, Math.max(LIM.hwMin, Number.isFinite(+hw) ? +hw : base)) * 10) / 10;
    const [s0, s1] = spanFracs(), had = design.hwZones || [];
    const keep = had.flatMap((z) => rangesOverlap(s0, s1, z.s0, z.s1) ? zoneOutside(z, s0, s1) : [z]);
    if (keep.length + (hw !== base ? 1 : 0) > LIM.zones) { message("A circuit keeps " + LIM.zones + " width zones at most — set one back to the base width first", true); return false; }
    // The taper: no steeper than 1 m of half-width per 20 m (×1.5), never under the engine's 0.025 default.
    const Lb = verdict && verdict.tr ? verdict.tr.total : S.polyLen(design.pts);
    const ease = Math.round(Math.min(0.2, Math.max(0.005, Math.max(0.025, 1.5 * 20 * Math.abs(hw - base) / Lb))) * 1000) / 1000;
    const next = hw === base ? keep : keep.concat([{ s0, s1, hw, ease }]);
    if (JSON.stringify(next) === JSON.stringify(had)) return false;
    commit(Object.assign({}, design, { hwZones: next }), "zone:hw");
    message(hw === base ? "Span back to the full " + (2 * base).toFixed(1) + " m" : "Span narrowed to " + (2 * hw).toFixed(1) + " m wide — UNDO to revert");
    return true;
  }
  // BANK: the selected TURNS row (its span is the selection) banked at its
  // apex — frac on the BUILT lap, the frame surface.js bankingProfile paints in,
  // widthM the corner's own length. The engine's re-seat snaps a loose zone to
  // the nearest apex; this one already sits on it.
  const lapDist = (a, b, L) => { const d = Math.abs(a - b) % L; return Math.min(d, L - d); };
  function pickedTurn() { return hasSpan() ? ins.find((c) => c.i0 === sel && c.i1 === span) || null : null; }
  function bankNear(c, L, reach) { return (design.bankZones || []).find((z) => lapDist(z.frac * L, c.sApex, L) < reach(z)) || null; }
  function pickedBank() {
    const c = pickedTurn(), tr = verdict && verdict.tr;
    const z = c && tr ? bankNear(c, tr.total, (q) => Math.max(q.widthM / 2, c.lenM / 2)) : null;
    return z ? z.angleDeg : 0;
  }
  /** Bank turn `row` (a TURNS row, or its number) at `deg` (0 = flat, negative = adverse). */
  function setCornerBank(row, deg) {
    if (previewT || !verdict) runPreview();
    const c = typeof row === "number" ? ins.find((x) => x.n === row) : row, tr = verdict && verdict.tr;
    if (!c || !tr || !Number.isFinite(c.sApex)) { message("Select a turn under TURNS first", true); return false; }
    const L = tr.total, LIM = CustomTracks.LIMITS, had = design.bankZones || [];
    deg = Math.round(Math.min(LIM.angleDeg, Math.max(-LIM.angleDeg, +deg || 0)));
    // The same reach pickedBank shows the angle with: a zone wider than its
    // (reshaped) turn is still this turn's, so FLAT clears it and a new angle replaces it.
    const keep = had.filter((z) => !(lapDist(z.frac * L, c.sApex, L) < Math.max((z.widthM || 0) / 2, c.lenM / 2)));
    if (deg && keep.length >= LIM.zones) { message("A circuit keeps " + LIM.zones + " banked corners at most — flatten one first", true); return false; }
    const next = deg ? keep.concat([{ frac: TrackZones.wrap01(c.sApex / L), angleDeg: deg, widthM: Math.round(Math.min(600, Math.max(20, c.lenM))) }]) : keep;
    if (JSON.stringify(next) === JSON.stringify(had)) return false;
    commit(Object.assign({}, design, { bankZones: next }), "zone:bank");
    const I = insight(), fiaMax = I && I.THRESH ? I.THRESH.bankDeg : 5.7;
    message("T" + c.n + (deg ? " banked " + deg + "°" + (Math.abs(deg) > fiaMax ? " — over the FIA's " + fiaMax + "°" : "") : " is flat again"));
    return true;
  }
  /** Whole-circuit kerb ribbon: flat / sausage / rumble (mesh.js buildKerbs). */
  function setKerbStyle(style) {
    if (!design) return false;
    const next = KERB_STYLES.includes(style) ? style : "flat";
    if (kerbOf(design) === next) return false;
    commit(Object.assign({}, design, { kerbStyle: next }), "kerb:" + next);
    message("Kerb style: " + next.toUpperCase() + " — UNDO to revert");
    return true;
  }
  /** Berms on the outer side of banked corners (surface.js). Default ON. */
  function setBerms(on) {
    if (!design) return false;
    const want = !!on;
    if (bermsOn(design) === want) return false;
    const next = Object.assign({}, design);
    if (want) {
      if ((design.bankZones || []).length) next.berms = true;
      else delete next.berms;
    } else {
      next.berms = false;
    }
    commit(next, want ? "berms:on" : "berms:off");
    message(want ? "Berms ON for banked corners" : "Berms OFF — UNDO to revert");
    return true;
  }
  /** "· BANK 6° · 12.6 m WIDE" on a TURNS row whose apex carries a zone. */
  function turnTags(c) {
    return (c.bankDeg ? " · BANK " + Math.round(c.bankDeg) + "°" : "") + (c.hwSpan != null ? " · " + +(2 * c.hwSpan).toFixed(1) + " m WIDE" : "");
  }

  // ── elevation: per-node heights[] + the strip (DesignerProfile) ──
  // Control points stay [x, z]; heights[i] is metres at point i (0.25 m lattice).
  // Presets write heights and clear legacy cosine elevations so the strip matches
  // the road. Old saves without heights load flat (ensureHeights).
  let /** @type {ReturnType<typeof DesignerProfile.create> | null} */ prof = null;
  function buildProfile(stage) {
    if (typeof DesignerProfile === "undefined" || !stage) return;
    ui.profile = el("canvas");
    ui.profile.setAttribute("data-role", "profile"); // queryable in tests + CSS
    ui.profile.setAttribute("role", "application");
    ui.profile.setAttribute("aria-label", "Elevation profile");
    // Under the main canvas, above stats — always mounted (CSS keeps it on phone).
    stage.insertBefore(ui.profile, ui.stats);
    prof = DesignerProfile.create(ui.profile, {
      rangeSelect: () => selectionMode === "range",
      extendSelection: () => spanArm,
      onChange: (i, h, live, all) => {
        if (live) { ++replacementGeneration; return; }
        if (Array.isArray(all)) setHeights(all, i);
        else setNodeHeight(i, h);
      },
      onSelect: (i, j) => {
        if (i >= 0) {
          sel = i;
          span = (Number.isInteger(j) && j !== i) ? j : -1;
          if (span >= 0) spanArm = false;
          if (cv) cv.setSelection(sel, span);
        } else {
          sel = -1; span = -1;
          if (cv) cv.setSelection(sel, span);
        }
        refreshControls(); revealSelectionHeight();
      },
    });
  }
  /** Per-node height lattice (same as ElevPresets.clampH / the strip). */
  function elevH(h) {
    return typeof ElevPresets !== "undefined" ? ElevPresets.clampH(h) : CustomTracks.q(+h || 0);
  }
  /** Replace the whole heights[] array (group elev from the strip). Keeps sel/span. */
  function setHeights(list, anchor) {
    if (!design || !Array.isArray(list)) return false;
    ensureHeights(design);
    const next = design.pts.map((_, k) => elevH(k < list.length ? list[k] : 0));
    let same = next.length === design.heights.length;
    if (same) for (let k = 0; k < next.length; k++) if (next[k] !== design.heights[k]) { same = false; break; }
    if (Number.isInteger(anchor) && anchor >= 0 && anchor < design.pts.length && !(hasSpan() && TrackShape.inSpan(anchor, sel, span, design.pts.length))) sel = anchor;
    if (same) {
      if (cv) cv.setSelection(sel, span);
      if (prof) { if (prof.setSelection) prof.setSelection(sel, span); else prof.select(sel); }
      refreshControls();
      return false;
    }
    commit(Object.assign({}, design, { heights: next, elevations: [] }), hasSpan() ? "elev:span" : "elev:node");
    if (prof) { if (prof.setSelection) prof.setSelection(sel, span); else prof.select(sel); }
    return true;
  }
  function setNodeHeight(i, h) {
    if (!design || !(i >= 0 && i < design.pts.length)) return false;
    ensureHeights(design);
    const v = elevH(h);
    const keepSpan = hasSpan() && typeof TrackShape !== "undefined" && TrackShape.inSpan(i, sel, span, design.pts.length);
    // POINT m / single-node edit: when a SPAN is selected and the anchor is in
    // it, offset every grip in the group by the same delta (relative hills stay).
    if (keepSpan) {
      const group = TrackShape.spanIndices(sel, span, design.pts.length);
      const values = group.map(j => elevH(design.heights[j] || 0));
      const limit = CustomTracks.LIMITS.rise;
      const dh = Math.max(-limit - Math.min(...values), Math.min(limit - Math.max(...values), v - elevH(design.heights[i] || 0)));
      if (dh === 0) { refreshControls(); return false; }
      const next = design.heights.slice();
      for (const j of group) next[j] = elevH((next[j] || 0) + dh);
      commit(Object.assign({}, design, { heights: next, elevations: [] }), "elev:span");
      if (prof && prof.setSelection) prof.setSelection(sel, span);
      return true;
    }
    const next = design.heights.slice();
    // Keep the screen selection on this node so POINT m / strip stay in sync.
    sel = i; span = -1; spanArm = false;
    if (next[i] === v) {
      if (cv) cv.setSelection(sel, span);
      if (prof) { if (prof.setSelection) prof.setSelection(sel, span); else prof.select(i); }
      refreshControls();
      return false;
    }
    next[i] = v;
    // Clear legacy cosine hills so they do not stack on node heights.
    commit(Object.assign({}, design, { heights: next, elevations: [] }), "elev:node");
    if (prof) { if (prof.setSelection) prof.setSelection(sel, span); else prof.select(i); }
    return true;
  }
  function applyElevPreset(style) {
    if (!design || !design.pts.length) { message("Draw or randomise a loop first", true); return false; }
    if (typeof ElevPresets === "undefined") { message("Elevation presets unavailable", true); return false; }
    const r = ElevPresets.apply(style, design.pts, { seed: design.seed });
    commit(Object.assign({}, design, { heights: r.heights, elevations: [] }), "elev:" + r.style);
    message(r.style === "flat" ? "Elevation cleared (flat)" : "Applied " + r.style.toUpperCase() + " elevation — UNDO to revert");
    if (mode !== "elevation") setMode("elevation");
    return true;
  }
  function syncProfile() {
    if (!prof || !design) return;
    ensureHeights(design);
    if (prof.setHeights) prof.setHeights(design.heights);
    const tr = verdict && verdict.tr, pts = design.pts;
    let at = null;
    if (tr && sel >= 0 && sel < pts.length) { const c = TrackZones.cumArc(pts); at = c[sel] / (c[pts.length] || 1) * tr.total; }
    prof.setCursor(at);
    if (prof.setSelection || sel >= 0) {
      if (prof.setSelection) prof.setSelection(sel, span);
      else prof.select(sel);
    }
  }
  function renderProfile() {
    if (!prof) return;
    prof.setBuilt(verdict && verdict.tr, design && design.pts);
    prof.setIssues(verdict ? verdict.issues : []);
    syncProfile();
  }
  function profileBack(ev) {
    if (!openFlag || !prof || !ui.profile || document.activeElement !== ui.profile || prof.selected() < 0) return false;
    if (ev.type === "keydown" && ev.key !== "Escape") return false;
    ev.preventDefault(); ev.stopPropagation();
    prof.select(-1);
    refreshControls();
    return true;
  }

  // ── DESIGNED RANDOMISE: FAST / TECHNICAL / MIXED, USE, MORE LIKE THIS ──
  // cands: the cards on show ({ seed, pts, score, feats, tr, stats }, best
  // first); candJob: the run in flight (a newer press drops an older one).
  const DESIGN_N = 16, DESIGN_SLICES = 4, DESIGN_STYLES = ["FAST", "TECHNICAL", "MIXED"];
  let cands = [], candStyle = null, candThumbJob = 0, candThumbFrame = 0, candBusy = false;
  let /** @type {(() => void) | null} */ cancelDesignJob = null;
  /** Drop the DESIGNED cards, the style and any run in flight: they belong to the design they came from (#11791 A2). */
  function clearCandidates() {
    if (cancelDesignJob) cancelDesignJob();
    if (typeof cancelAnimationFrame === "function") cancelAnimationFrame(candThumbFrame);
    ++candThumbJob;
    if (ui.cands) { while (ui.cands.firstChild) ui.cands.removeChild(ui.cands.firstChild); ui.cands.hidden = true; }
    cands = []; candStyle = null;
    if (ui.styles) for (const chip of Object.values(ui.styles)) { chip.setAttribute("aria-pressed", "false"); chip.classList.remove("active"); }
  }
  /** Under the RANDOMISE row's group: [FAST][TECHNICAL][MIXED] and the candidate cards. */
  function buildDesigned(circuit) {
    ui.styleRow = el("div", "td-chips");
    ui.styles = {};
    for (const st of DESIGN_STYLES) {
      const b = btn(st, "sel-chip", () => designed(st));
      b.setAttribute("aria-pressed", "false");
      b.setAttribute("aria-label", st + ": design " + DESIGN_N + " circuits and show the best four");
      ui.styles[st] = b; ui.styleRow.appendChild(b);
    }
    ui.cands = el("div", "td-grid"); ui.cands.hidden = true; ui.cands.setAttribute("aria-label", "Designed circuits, best first");
    ui.candidateSection = el("div");
    ui.from.remove();
    ui.candidateSection.append(ui.from, ui.styleRow, ui.cands);
    circuit.appendChild(ui.candidateSection);
  }
  function setDesignBusy(on) {
    candBusy = on;
    if (ui.cands) { if (on) ui.cands.setAttribute("aria-busy", "true"); else ui.cands.removeAttribute("aria-busy"); }
    if (ui.styles) for (const st of DESIGN_STYLES) ui.styles[st].disabled = on;
  }
  /** `slices` synchronous steps, each on its own timer (the first after 30 ms so
   *  the busy state paints), then done() → the Promise's value. A newer run
   *  supersedes this one (false). */
  function runSliced(text, slices, work, done) {
    if (!openFlag) return Promise.resolve(false);
    if (cancelDesignJob) cancelDesignJob();
    setDesignBusy(true); message(text);
    return new Promise((resolve) => {
      let k = 0, timer;
      const cancel = () => {
        clearTimeout(timer);
        cancelDesignJob = null;
        setDesignBusy(false);
        message("");
        resolve(false);
      };
      cancelDesignJob = cancel;
      const step = () => {
        if (cancelDesignJob !== cancel) return;
        try { work(k); } catch (e) {
          Log.warn("track", "designed randomise failed: " + (e && e.message || e));
          cancelDesignJob = null; setDesignBusy(false); message("Could not design circuits — RANDOMISE instead", true); resolve(false); return;
        }
        if (++k < slices) { timer = setTimeout(step, 0); return; }
        cancelDesignJob = null; setDesignBusy(false);
        resolve(done());
      };
      timer = setTimeout(step, 30);
    });
  }
  /** FAST / TECHNICAL / MIXED: DESIGN_N seeds (from `seed`, default the design's
   *  own) validated, scored for the style, the best four as cards. Promise<bool>. */
  function designed(style, seed) {
    const I = insight();
    if (!I || !I.rate || !TrackRandom.designOne || !TrackRandom.STYLES[style] || !design) return Promise.resolve(false);
    const s0 = design.seed >>> 0;
    const baseSeed = Number.isFinite(seed) ? seed >>> 0 : (Math.imul(s0 ^ (s0 >>> 13), 0x2c1b3c6d) + 0x6a09e667) >>> 0;
    candStyle = style;
    for (const st of DESIGN_STYLES) { const on = st === style; Dom.paintPressed(ui.styles[st], on); ui.styles[st].classList.toggle("active", on); }
    const opts = { tries: 3, base: cleanBase(design), check: TrackValidate.check, score: I.rate };
    const per = Math.ceil(DESIGN_N / DESIGN_SLICES), found = [];
    return runSliced("Designing " + DESIGN_N + " circuits…", DESIGN_SLICES, (k) => {
      for (let i = k * per; i < Math.min(DESIGN_N, (k + 1) * per); i++) found.push(TrackRandom.designOne(baseSeed, i, style, opts));
    }, () => {
      cands = TrackRandom.rank(found, 4);
      renderCandidates();
      message(cands.length ? style + ": the best " + cands.length + " of " + DESIGN_N + " — USE one, or MORE LIKE THIS" : "No clean " + style + " circuit in " + DESIGN_N + " seeds — press it again", !cands.length);
      return cands.length > 0;
    });
  }
  /** USE: the card's circuit becomes the design (one UNDO entry; SAVE adds a new circuit). */
  function useCandidate(i) {
    const c = cands[i];
    if (!c || candBusy || !design) return false;
    sel = -1; span = -1;
    replaceLoop(freshLoop(design, c.pts.map((p) => [p[0], p[1]]), c.seed >>> 0), "randomise");
    if (cv) cv.fit();
    message("Design " + (i + 1) + " loaded — seed " + (c.seed >>> 0) + ", UNDO to go back");
    return true;
  }
  /** MORE LIKE THIS: four nudges of the card's loop (TrackRandom.mutate, seeds
   *  Hash32.mix(seed + j)), validated, re-scored for the style, as the new cards. */
  function moreLikeThis(i) {
    const c = cands[i], I = insight();
    if (!c || candBusy || !I || !TrackRandom.mutate || !design) return Promise.resolve(false);
    const style = candStyle || "MIXED", base = cleanBase(design), found = [];
    return runSliced("Designing 4 circuits like design " + (i + 1) + "…", 4, (j) => {
      const seed = Hash32.mix((c.seed + j) >>> 0);
      const m = TrackRandom.mutate(c.pts, seed, { check: (pts) => TrackValidate.check(Object.assign({}, base, { pts })) });
      if (!m.ok || !m.verdict) return;
      const r = I.rate(m.verdict, style);
      found.push({ seed, pts: m.pts, score: r.score, feats: r.feats, tr: m.verdict.tr, stats: m.verdict.stats });
    }, () => {
      if (!found.length) { message("No clean variant of design " + (i + 1) + " — try another card", true); return false; }
      cands = TrackRandom.rank(found, 4);
      renderCandidates();
      message(cands.length + " circuits like design " + (i + 1) + " — USE one, or MORE LIKE THIS again");
      return true;
    });
  }
  const candMeta = (c) => {
    const km = c.tr ? c.tr.total / 1000 : 0, corners = c.feats ? Math.round(c.feats.C * km) : (c.stats ? c.stats.turns : 0);
    return km.toFixed(1) + " km · " + corners + " corners · " + ((c.stats && c.stats.passZones) || 0) + " passing";
  };
  /** The cards: outline (one per frame, DesignerCanvas.thumb over the verdict's own tr), meta, USE, MORE LIKE THIS. */
  function renderCandidates() {
    if (!ui.cands) return;
    while (ui.cands.firstChild) ui.cands.removeChild(ui.cands.firstChild);
    ui.cands.hidden = !cands.length;
    const job = ++candThumbJob, queue = [];
    cands.forEach((c, i) => {
      const card = el("div", "td-card");
      const cvs = el("canvas"); cvs.width = 160; cvs.height = 110; cvs.setAttribute("aria-hidden", "true");
      const row = el("div", "td-chips");
      const use = btn("USE", "sel-chip", () => useCandidate(i));
      use.setAttribute("aria-label", "Use design " + (i + 1) + ": " + candMeta(c));
      const more = btn("MORE LIKE THIS", "sel-chip", () => moreLikeThis(i));
      more.setAttribute("aria-label", "More like this: four variants of design " + (i + 1));
      row.append(use, more);
      card.append(cvs, el("div", "td-card-meta", candMeta(c)), row);
      ui.cands.appendChild(card);
      queue.push([cvs, c.tr]);
    });
    const next = () => {
      if (job !== candThumbJob || !queue.length) return;
      const [cvs, tr] = queue.shift();
      try { DesignerCanvas.thumb(cvs, tr, { color: "#f6f6f9", width: 2 }); } catch (e) { Log.warn("track", "designed thumbnail failed: " + (e && e.message)); }
      candThumbFrame = requestAnimationFrame(next);
    };
    candThumbFrame = requestAnimationFrame(next);
  }

  // ── files, the share card, the test drive ─────────────────────────────────
  /** "apex26-track-<name>": the stem EXPORT and CARD name their files with. */
  const fileStem = (item = design) => "apex26-track-" + (item && item.name || "circuit").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
  /** A blob onto the player's device: the native share sheet where the app
   *  shell has one (NativeDownload), else an <a download>. Throws what they throw. */
  async function saveFile(blob, name) {
    if (typeof NativeDownload !== "undefined" && NativeDownload.viable && NativeDownload.viable() && NativeDownload.saveBlob) { await NativeDownload.saveBlob(blob, name); return true; }
    const a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = name;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
    return true;
  }
  /** canvas → PNG blob (js/ui/photo-studio.js keeps its own copy private). */
  function blobOf(c) {
    return new Promise((resolve, reject) => {
      try { c.toBlob((b) => (b ? resolve(b) : reject(new Error("The image could not be encoded"))), "image/png"); } catch (e) { reject(e); }
    });
  }
  // The 640×360 card raster lives in DesignerShareCard. These two stay on the
  // public API. The getters read the live lets (the screen reassigns them);
  // theme and name ride design.
  const shareCards = DesignerShareCard.create({
    shareSession: () => shareSession,
    verdict: () => verdict,
    design: circuit,
    previewT: () => previewT,
    runPreview,
    setMode,
    message,
    copy,
    encode: encodeShareItem,
    fmtKm,
    fmtLap,
    fileStem,
    blobOf,
    saveFile,
  });
  async function cardCanvas() { return shareCards.cardCanvas(); }
  async function shareCard() { return shareCards.shareCard(); }
  /** Arc s (m) of the preview build's node nearest control point i, or -1. */
  function builtS(i) {
    const tr = verdict && verdict.tr, p = design && design.pts[i];
    if (!tr || !tr.n || !p) return -1;
    let k = 0, best = Infinity;
    for (let j = 0; j < tr.n; j++) { const d = (tr.px[j] - p[0]) * (tr.px[j] - p[0]) + (tr.pz[j] - p[1]) * (tr.pz[j] - p[1]); if (d < best) { best = d; k = j; } }
    return k * tr.total / tr.n;
  }
  /** The player at rest at arc s — the fields __apex.jump (js/agent/apex.js)
   *  and launchFlyingLap (js/game.js) write for a teleport and a standing lap:
   *  track and world pose, cleared transients and teleport accumulators, seeded
   *  render anchors. prog = s − total makes it an OUT-LAP: the first line
   *  crossing starts the timed lap, so no partial lap reaches the TT board. */
  function placeAt(p, track, s) {
    const L = track.total, smp = { p: [0, 0, 0], t: [0, 0, 1], r: [1, 0, 0], hw: 0 };
    s = ((s % L) + L) % L;
    Tracks.sample(track, s, smp);
    p.prog = s - L; p.s = p._prevS = s;
    p.x = p.xVis = 0;                                    // on the centreline
    p.px = smp.p[0]; p.pz = smp.p[2];
    p.head = Math.atan2(smp.t[0], smp.t[2]);
    p.speed = 0;                                         // a standing start: no raw m/s against PACE
    p.vLat = 0; p.yawRateCur = 0; p.yawVis = 0; p.steerVis = 0;
    p.rescueT = 0; p.wallT = 0; p.wasOnWall = false; p.wrongT = 0; p.wrongWay = false; p.offT = 0;
    p.rPrevPx = p.px; p.rPrevPz = p.pz; p.rPrevS = p.s; p.rPrevX = p.x; p.rPrevHead = p.head; p.rPrevYawVis = 0;
    return s;
  }
  /** The solo start every other route plays: the pre-race screen (garage leave, card, flyby), which runs
   *  startRace itself once the card is up. A headless or hidden page has no frames for it (raceIntro's other
   *  callers take the same quick path) and a throw before the card starts the race anyway — the title is
   *  already hidden. Resolves with startRace's own result; never when the player abandons the intro. */
  function startViaIntro() {
    if (typeof G.raceIntro !== "function" || G.headlessMode || document.hidden) return G.startRace();
    return new Promise((resolve, reject) => {
      const go = () => { try { resolve(G.startRace()); } catch (e) { reject(e); } };
      try { G.raceIntro(go); } catch (e) { Log.warn("track", "test drive pre-race screen failed — starting straight away: " + (e && e.message || e)); go(); }
    });
  }
  /** The car at rest on a test drive's point and green at once. Every start while the return is armed comes
   *  here (CustomTracks.afterStart): the first, TRY AGAIN and the pause RESTART alike.
   *  Also relocates when startRace's awaits let the lights finish so state is already
   *  "race" before afterStart runs (selected-4 TEST HERE, tip 210d293 / ship #1296). */
  function placeTest(r) {
    if (!G.player || !G.track || !r || !(r.s >= 0) || !design || design.originId !== r.id) return false;
    if (G.state !== "count" && G.state !== "race") return false;
    const L = G.track.total || 0;
    if (G.state === "race" && L > 0) {
      const ds = Math.abs(G.player.s - r.s);
      if (Math.min(ds, L - ds) <= 20) return false;   // already on the point (second afterStart)
    }
    placeAt(G.player, G.track, r.s);
    if (G.snapGameCam) G.snapGameCam();
    if (G.refreshHud) G.refreshHud(true);
    if (G.state === "count") return !!G.goRolling();
    return true;
  }
  /** TEST HERE: save, then a TIME TRIAL (startRaceBody clears practiceMode, so
   *  a time trial is the unscored session that survives it) with the car at
   *  rest on point i — the selected one by default — and green at once.
   *  CustomTracks holds the way back; quitToMenu's consumeTrackHash() takes it. */
  async function testHere(i) {
    const at = Number.isInteger(i) ? i : sel;
    if (!design || !(at >= 0 && at < design.pts.length)) { message("Select a point to test drive from", true); return false; }
    const r = save(true, () => testHere(at));   // after a SAME CIRCUIT answer, drive from the same point
    if (!r.ok) return false;
    const idx = custom.select(r.id);
    if (idx < 0) { message("That circuit is not in the list any more", true); return false; }
    if (at !== sel) span = -1;                         // a drive from another point leaves the range behind (#5743 D3)
    sel = at;
    const s = builtS(at), back = { id: r.id, sel: at, span, s };
    if (custom.armReturn) custom.armReturn(back);
    G.seasonMode = false; G.timeTrial = true;   // openTimeTrial's flow + session
    if (G.daily && G.daily.isActive()) G.daily.stop();   // a Daily left selected must not record this drive
    G.resetRaceDraft(true);                     // …and its seat, laps and conditions, not the last session's (#14741)
    G.trackIdx = idx;                           // after the staging, which re-reads the stored circuit
    close(true);
    Log.info("track", "designer test drive on " + r.id + " from point " + (at + 1) + " (s " + Math.round(s) + " m)");
    try { await startViaIntro(); } catch (e) { Log.warn("track", "test drive start failed: " + (e && e.message || e)); }
    // afterStart usually placed during "count"; if the lights already rolled to
    // "race", placeTest still relocates onto the point (see placeTest above).
    if (G.state === "count" || G.state === "race") placeTest(back);
    if (G.state === "race") return true;
    // Never a frozen race: out through the pause menu's own quit (quitToMenu),
    // whose consumeTrackHash() hands the screen back with the reason. A start
    // that already failed back to the menu (startRace's onFail quits) is
    // reopened directly; a second open() is harmless and says why.
    if (custom.armReturn) custom.armReturn(Object.assign({}, back, { msg: "The test drive could not start — try TIME TRIAL" }));
    if (G.state === "menu") { if (custom.consumeTrackHash) custom.consumeTrackHash(); } else if (G.quitToMenu) G.quitToMenu();
    return false;
  }
  /** Back from TEST HERE (open({resume})): the same design reselects the point
   *  the drive left from and brings it into view. */
  function resume(r) {
    if (!r || !design || design.originId !== r.id) return false;
    const N = design.pts.length;
    sel = Number.isInteger(r.sel) && r.sel < N ? r.sel : -1;
    span = Number.isInteger(r.span) && r.span < N ? r.span : -1;
    if (cv) cv.setSelection(sel, span);
    refreshControls();
    // After open()'s own resize + fit: animation frames run in request order.
    if (Number.isFinite(r.s) && r.s >= 0) requestAnimationFrame(() => { if (openFlag && cv) cv.focusAt(r.s); });
    message(r.msg || "Back from the test drive", !!r.msg);
    return true;
  }

  return { init, open, close, isOpen, state, preview: runPreview, randomise, freehand, applyStamp, reverse, setStart, deletePoint, cyclePoint, armSpanEnd, undo: doUndo, redo: doRedo, setTheme, setLook, setPropKind, placeProp, removeProp, copyPropAt, setWidth, setName, setTool, setMode, applyElevPreset, setNodeHeight, setHeights, selectRange, setSelectionMode, adjustElevation, save, race, load, shareCode, share, exportEnvelope, exportFile, importFile, loadFrom, showPane, TOOLS, HOWTO, cardCanvas, shareCard, testHere, placeTest,
    toggleHeat, trackOfTheDay, startFrom, toggleStartFrom,
    designed, useCandidate, moreLikeThis,
    setSpanWidth, setCornerBank, setKerbStyle, setBerms,
    exportLibraryFile, importLibraryFile, loadCollection, commitLibraryImport, cancelLibraryImport };
})();
Object.freeze(TrackDesigner);
