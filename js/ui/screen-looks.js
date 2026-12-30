/* Per-screen appearance settings and preview. Storage and CSS contract:
   docs/notes/SCREEN-LOOKS-STORAGE.md. */
const ScreenLooks = (function () {
  "use strict";

  const store = GameStore.store;
  const doc = typeof document !== "undefined" ? document : null;
  const root = doc ? doc.documentElement : null;
  const byId = (id) => (doc ? doc.getElementById(id) : null);

  // ── the shared core knobs ───────────────────────────────────────────────
  const CORE = {
    w: { k: "w", label: "WIDTH", kind: "range", min: 60, max: 140, step: 5, def: 100 },
    density: { k: "density", label: "DENSITY", kind: "cycle", reflow: true,
      values: [["auto", "AUTO"], ["roomy", "ROOMY"], ["tight", "TIGHT"]], def: "auto" },
    btn: { k: "btn", label: "BUTTON HEIGHT", kind: "range", min: 80, max: 150, step: 5, def: 100 },
    corners: { k: "corners", label: "CORNERS", kind: "cycle",
      values: [["sharp", "SHARP"], ["round", "ROUND"], ["pill", "PILL"]], def: "round" },
    dim: { k: "dim", label: "BACKGROUND", kind: "cycle",
      values: [["solid", "SOLID"], ["full", "FULL"], ["soft", "SOFT"], ["off", "OFF"]], def: "full" },
    head: { k: "head", label: "HEADINGS", kind: "cycle",
      values: [["left", "LEFT"], ["centre", "CENTRE"]], def: "left" },
  };
  function core(list, over) {
    return list.map((k) => Object.freeze(Object.assign({}, CORE[k], (over && over[k]) || {})));
  }
  const cyc = (k, label, values, def, extra) => Object.freeze(Object.assign({ k, label, kind: "cycle", values, def }, extra || {}));
  const rng = (k, label, min, max, step, def, extra) => Object.freeze(Object.assign({ k, label, kind: "range", min, max, step, def }, extra || {}));
  const SHOWHIDE = [["show", "SHOW"], ["hide", "HIDE"]];
  const ROWS3 = [["tight", "TIGHT"], ["shipped", "SHIPPED"], ["roomy", "ROOMY"]];
  const VPOS = [["top", "TOP"], ["middle", "MIDDLE"], ["bottom", "BOTTOM"]];

  // Stand-ins (what an EMPTY screen shows while it is peeked) and the
  // availability lines live in js/ui/look-avail.js (LAZY_UI_PRESETS).

  // ── the registry ────────────────────────────────────────────────────────
  const SCREENS = Object.freeze([
    Object.freeze({
      id: "pause", key: "lookPause", title: "PAUSE MENU", host: "pm-pausemenu-body",
      help: "BUTTON HEIGHT, CARD WIDTH and BUTTON GAP size the pause card's buttons. CORNERS, BUTTON STYLE and TEXT ALIGN change how they look; VERTICAL POSITION moves the card up or down; MUSIC CARD and BUILD TAG hide those two lines.",
      target: () => byId("pausemenu"),
      knobs: Object.freeze([
        rng("btn", "BUTTON HEIGHT", 80, 150, 5, 100, { phone: 125 }),
        rng("w", "CARD WIDTH", 70, 200, 5, 100, { phone: 135 }),
        rng("gap", "BUTTON GAP", 0, 200, 10, 100),
        ...core(["corners"]),
        cyc("style", "BUTTON STYLE", [["filled", "FILLED"], ["outline", "OUTLINE"]], "filled"),
        cyc("align", "TEXT ALIGN", [["centre", "CENTRE"], ["left", "LEFT"]], "centre"),
        cyc("vpos", "VERTICAL POSITION", VPOS, "middle"),
        cyc("music", "MUSIC CARD", SHOWHIDE, "show"),
        cyc("build", "BUILD TAG", SHOWHIDE, "show"),
      ]),
    }),
    Object.freeze({
      id: "datahub", key: "lookDatahub", title: "DATA HUB",
      help: "The F1 DATA HUB card: its width, row height and tab style. ROW STRIPES shades every other row of a table.",
      target: () => byId("datahub"),
      knobs: Object.freeze([
        ...core(["w", "btn", "corners", "dim", "head"]),
        cyc("rows", "ROW HEIGHT", ROWS3, "shipped"),
        cyc("tabs", "TAB STYLE", [["filled", "FILLED"], ["underline", "UNDERLINE"], ["pill", "PILL"]], "filled", { phone: "underline" }),
        cyc("stripes", "ROW STRIPES", [["off", "OFF"], ["on", "ON"]], "off", { phone: "on" }),
      ]),
    }),
    Object.freeze({
      id: "select", key: "lookSelect", title: "TRACK SELECTOR",
      help: "The circuit picker: card width and density, the size of the circuit tiles, how many rows the strip uses, and whether it sits above or below the circuit.",
      target: () => byId("select"),
      knobs: Object.freeze([
        ...core(["w", "density", "btn", "corners", "dim", "head"], { w: { phone: 125 } }),
        rng("tile", "TILE SIZE", 70, 160, 5, 100, { phone: 95 }),
        cyc("rows", "STRIP ROWS", [["1", "1"], ["2", "2"], ["3", "3"]], "1"),
        cyc("names", "TILE NAMES", [["auto", "SHARED FLAGS"], ["all", "ALL"], ["none", "NONE"]], "auto",
          { legacy: { show: "auto", hide: "none" }, aliases: "show the circuit names" }),
        cyc("strip", "STRIP POSITION", [["top", "TOP"], ["bottom", "BOTTOM"]], "top"),
      ]),
    }),
    Object.freeze({
      id: "race", key: "lookRace", title: "RACE SETTINGS",
      help: "The pre-race settings sheet: width, density, columns, and how the preset buttons show.",
      target: () => byId("race-settings"),
      knobs: Object.freeze([
        ...core(["w", "density", "btn", "corners", "dim", "head"], { w: { phone: 120 }, btn: { phone: 90 } }),
        cyc("cols", "COLUMNS", [["auto", "AUTO"], ["one", "ONE"], ["two", "TWO"]], "auto", { reflow: true }),
        cyc("presets", "PRESETS", [["cards", "CARDS"], ["compact", "COMPACT"], ["hide", "HIDE"]], "cards"),
      ]),
    }),
    Object.freeze({
      id: "career", key: "lookCareer", title: "CAREER",
      help: "DRIVER CAREER and MY TEAM: width, density, whether the two columns sit side by side or stacked, how wide the left one is, and which side the calendar and championship sit on.",
      target: () => byId("career"),
      knobs: Object.freeze([
        ...core(["w", "density", "btn", "corners", "dim", "head"], { density: { phone: "roomy" } }),
        cyc("layout", "COLUMNS", [["auto", "AUTO"], ["split", "SPLIT"], ["stacked", "STACKED"]], "auto", { reflow: true }),
        rng("split", "LEFT COLUMN", 30, 70, 1, 49, { token: "pct" }),
        // SIDE knobs read LEFT / CENTRE / RIGHT everywhere (G8); the stored ids stay shipped / swapped.
        cyc("side", "CALENDAR SIDE", [["swapped", "LEFT"], ["shipped", "RIGHT"]], "shipped"),
      ]),
    }),
    Object.freeze({
      id: "garage", key: "lookGarage", title: "GARAGE",
      help: "The garage panel: which side it docks on (the car moves over to the other side), its width and height (shrink either to see more of the car, in portrait too), how see-through it is, and the stat bars.",
      target: () => byId("carsetup"),
      knobs: Object.freeze([
        ...core(["density", "btn", "corners", "head"]),
        cyc("side", "PANEL SIDE", [["left", "LEFT"], ["right", "RIGHT"]], "right"),
        // #4529: below 100 % PANEL WIDTH shrinks past the 410 px rail floor (landscape) and the full-width
        // portrait sheet; PANEL HEIGHT caps the sheet so the car band shows (portrait) or the panel docks short.
        rng("pw", "PANEL WIDTH", 60, 150, 5, 100, { phone: 115 }),
        rng("ph", "PANEL HEIGHT", 40, 100, 5, 100),
        cyc("glass", "PANEL", [["solid", "SOLID"], ["shipped", "SHIPPED"], ["glass", "GLASS"]], "shipped"),
        cyc("stats", "STAT BARS", SHOWHIDE, "show", { phone: "hide" }),
      ]),
    }),
    Object.freeze({
      id: "designer", key: "lookDesigner", title: "TRACK DESIGNER",
      help: "The in-game circuit designer. DESIGNER SIZE scales the whole screen; MAP WIDTH is how much of the width the map gets against the controls panel (side-by-side layouts); TEXT SIZE and PROFILE HEIGHT (the elevation strip) tune the rest. Tap targets never drop below their floor.",
      target: () => byId("trackdesigner"),
      knobs: Object.freeze([
        rng("size", "DESIGNER SIZE", 70, 200, 5, 100, { phone: 75 }),
        rng("split", "MAP WIDTH", 40, 70, 1, 55, { token: "pct" }),
        cyc("text", "TEXT SIZE", [["small", "SMALL"], ["medium", "MEDIUM"], ["large", "LARGE"]], "medium"),
        cyc("profile", "PROFILE HEIGHT", [["short", "SHORT"], ["normal", "NORMAL"], ["tall", "TALL"]], "normal"),
      ]),
    }),
    Object.freeze({
      id: "popups", key: "lookPopups", title: "POPUPS",
      help: "Every pop-up sheet — standings, results, qualifying, the team and duel pickers, season setup, RACE A FRIEND, customise, HOW TO PLAY, music, the career offers / guide / history and circuit details. WIDTH scales each one's own size.",
      target: () => byId("standings"),
      knobs: Object.freeze([
        ...core(["w", "density", "btn", "corners", "dim", "head"]),
        cyc("vpos", "POSITION", VPOS, "middle"),
        cyc("rows", "ROW HEIGHT", ROWS3, "shipped"),   // G8: the same words as DATA HUB; SELECT keeps STRIP ROWS (a count)
      ]),
    }),
  ]);
  /** Peek-only entries: a fold of their own already exists (TITLE SCREEN). */
  const PEEK_ONLY = Object.freeze({
    title: Object.freeze({ id: "title", title: "TITLE SCREEN", fold: "pm-titlescreen",
      peekable: () => { const o = byId("overlay"); return !!o && !o.hidden; } }),
    // DISPLAY › HUD › MOVE & SIZE (js/ui/hud-layout.js): only a race has a HUD.
    hud: Object.freeze({ id: "hud", title: "RACE HUD", fold: "pm-hudlayout",
      peekable: () => !!doc && !!doc.body && doc.body.classList.contains("in-race") }),
  });
  const BY_ID = {};
  for (const s of SCREENS) BY_ID[s.id] = s;
  const screen = (id) => BY_ID[id] || null;
  const knobOf = (s, k) => { for (const n of s.knobs) if (n.k === k) return n; return null; };

  // ── store ───────────────────────────────────────────────────────────────
  // UiShape.phone() (js/ui/ui-shape.js): the one phone test.
  const phone = () => typeof UiShape !== "undefined" && UiShape.phone();
  /** What an UNSET knob reads on this device: `phone` on a phone, else `def`. */
  const shipDef = (n) => (n.phone !== undefined && phone() ? n.phone : n.def);
  function clampKnob(n, v) {
    if (n.kind === "cycle") {
      if (n.legacy && Object.hasOwn(n.legacy, v)) v = n.legacy[v];
      for (const [id] of n.values) if (id === v) return v;
      return shipDef(n);
    }
    const x = typeof v === "number" && isFinite(v) ? v : shipDef(n);
    const snapped = n.min + Math.round((x - n.min) / n.step) * n.step;
    return Math.max(n.min, Math.min(n.max, Math.round(snapped * 100) / 100));
  }
  /** Any stored value → a complete look for screen `id` (every knob, valid). */
  function normalize(id, o) {
    const s = screen(id);
    if (!s) return {};
    const src = o && typeof o === "object" ? o : {};
    const out = {};
    for (const n of s.knobs) out[n.k] = clampKnob(n, src[n.k] === undefined ? shipDef(n) : src[n.k]);
    return out;
  }
  const read = (id) => normalize(id, store.get(screen(id) ? screen(id).key : "", null));
  function save(id, look) {
    const s = screen(id);
    const diff = {};
    let any = false;
    for (const n of s.knobs) if (look[n.k] !== shipDef(n)) { diff[n.k] = look[n.k]; any = true; }
    SettingRow.saveDelta(store, s.key, diff, !any);
  }
  function isShipped(id) {
    const s = screen(id);
    if (!s) return true;
    const l = read(id);
    for (const n of s.knobs) if (l[n.k] !== shipDef(n)) return false;
    return true;
  }

  // ── stamping ────────────────────────────────────────────────────────────
  const cap = (t) => t.charAt(0).toUpperCase() + t.slice(1);
  const dataKey = (s, n) => "look" + cap(s.id) + cap(n.k);
  const tokenOf = (s, n) => "--look-" + s.id + "-" + n.k;
  function tokenValue(n, v) { return n.token === "pct" ? v + "%" : String(v / 100); }
  function apply(only, preview) {
    if (!root || !root.dataset) return;
    for (const s of SCREENS) {
      if (only && s.id !== only) continue;
      const l = preview || read(s.id);
      for (const n of s.knobs) {
        const v = l[n.k], dk = dataKey(s, n);
        if (v === n.def) {
          delete root.dataset[dk];
          if (n.kind === "range" && root.style) root.style.removeProperty(tokenOf(s, n));
        } else {
          root.dataset[dk] = String(v);
          if (n.kind === "range" && root.style) root.style.setProperty(tokenOf(s, n), tokenValue(n, v));
        }
      }
    }
  }

  const listeners = {};
  function onChange(id, fn) { (listeners[id] = listeners[id] || []).push(fn); }
  function changed(id, reflow) {
    if (reflow && typeof SheetShape !== "undefined" && SheetShape.reclassify) {
      try { SheetShape.reclassify(); } catch (_) { /* a stale tier is survivable */ }
    }
    for (const fn of listeners[id] || []) { try { fn(); } catch (e) { Log.warn("ui", "ScreenLooks listener", e); } }
  }
  /** Set knob `k` of screen `id`; returns the stored (validated) value. */
  function set(id, k, v) {
    const s = screen(id), n = s && knobOf(s, k);
    if (!n) return undefined;
    const l = read(id);
    // Number(null|""|false) is 0, which clamps to min: a non-number keeps the stored value (#11000 G269).
    const num = typeof v === "number" || (typeof v === "string" && v.trim() !== "") ? Number(v) : NaN;
    if (n.kind === "range" && !Number.isFinite(num)) return l[k];
    l[k] = clampKnob(n, n.kind === "range" ? num : v);
    save(id, l);
    apply(id);
    changed(id, !!n.reflow);
    return l[k];
  }
  // Geometry preview is paint-only. Re-read the latest stored look on Apply
  // so any cosmetic or accessibility changes made meanwhile survive.
  function resetGeometry(id, keys, mode) {
    const s = screen(id);
    if (!s) return false;
    const raw = { ...store.get(s.key, null) };
    for (const key of keys) delete raw[key];
    const durable = mode !== "save" || store.set(s.key, Object.keys(raw).length ? raw : null);
    apply(id, mode === "preview" ? normalize(id, raw) : null);
    if (mode === "save") changed(id, true);
    else if (typeof SheetShape !== "undefined") SheetShape.reclassify?.();
    return durable;
  }
  function reset(id) {
    const s = screen(id);
    if (!s) return;
    store.set(s.key, null);
    apply(id);
    changed(id, s.knobs.some((n) => n.reflow));
  }

  // ── PEEK ────────────────────────────────────────────────────────────────
  const PEEK_MS = 1800;
  const pk = { id: null, t: 0, button: false, cleanups: [], swallowClick: false, swallowGen: 0 };
  const peekUi = {};   // id -> { btn, status, fold }
  const settingsOpen = () => { const p = byId("pmsettings"); return !!p && !p.hidden; };
  function foldOf(id) {
    if (peekUi[id] && peekUi[id].fold) return peekUi[id].fold;
    const po = PEEK_ONLY[id];
    if (po) return byId(po.fold);
    return id === "pause" ? byId("pm-pausemenu") : null;
  }
  function paintPeekUi() {
    for (const id in peekUi) {
      const u = peekUi[id];
      const on = pk.id === id && pk.button;
      if (u.btn) { Dom.paintPressed(u.btn, on); u.btn.textContent = on ? "BACK TO SETTINGS" : "PEEK"; }
      if (u.status) u.status.textContent = on
        ? "Previewing " + (screen(id) || PEEK_ONLY[id]).title + ". Click anywhere or press Esc to return." : "";
    }
  }
  /** Show screen `id` behind a ghosted settings page for `ms` (0 = hold). */
  function peek(id, ms) {
    if (!root || !root.dataset) return false;
    const s = screen(id) || PEEK_ONLY[id];
    if (!s || !settingsOpen()) return false;
    if (s.peekable && !s.peekable()) return false;
    clearTimeout(pk.t);
    if (pk.id !== id) {
      endPeek();
      pk.id = id;
      root.dataset.appearancePeek = id;
      const standIn = typeof LookAvail !== "undefined" ? LookAvail.STAND_INS[id] : null;
      if (standIn) {
        try { const undo = standIn(s.target ? s.target() : null); if (undo) pk.cleanups.push(undo); }
        catch (e) { Log.warn("ui", "ScreenLooks stand-in", e); }
      }
    }
    pk.button = false;
    if (ms) pk.t = setTimeout(endPeek, ms);
    paintPeekUi();
    return true;
  }
  function endPeek() {
    clearTimeout(pk.t);
    if (!pk.id) return;
    const s = screen(pk.id);
    pk.id = null;
    pk.button = false;
    if (root && root.dataset) delete root.dataset.appearancePeek;
    // A revealed CLOSED dialog had layout; flush it back to display:none now,
    // so a showModal() later in this same task can never inherit those boxes
    // (the closed-dialog box drop, css/components.css dialog.screen:not([open])).
    const t = s && s.target ? s.target() : null;
    if (t && t.tagName === "DIALOG") void t.offsetWidth;
    const c = pk.cleanups;
    pk.cleanups = [];
    for (const f of c) { try { f(); } catch (e) { Log.warn("ui", "ScreenLooks stand-in cleanup", e); } }
    paintPeekUi();
  }
  function holdPeek(id) {
    if (pk.id === id && pk.button) { endPeek(); return false; }
    if (!peek(id, 0)) return false;
    pk.button = true;
    paintPeekUi();
    return true;
  }

  // Escape: a claim on TopModal's window-capture registry (#7924 m8), ahead
  // of every door, so a peek always ends before a screen changes. Immediate:
  // no later window listener hears the key that ended it.
  function onPeekEscape(e) {
    if (!pk.id) return false;
    e.stopImmediatePropagation();
    endPeek();
    return true;
  }
  // Window CAPTURE: any other key.
  function onKey(e) {
    if (!pk.id || !e || e.key === "Escape") return;
    // Any other key aimed OUTSIDE the fold (Enter on BACK, a pad's synthetic
    // activate) ends the peek first and then does its job.
    const f = foldOf(pk.id), a = doc && doc.activeElement;
    if (!(f && a && f.contains && f.contains(a))) endPeek();
  }
  function onCancel(e) {
    if (!pk.id) return;
    if (e.preventDefault) e.preventDefault();
    e.stopImmediatePropagation();
    endPeek();
  }
  function onPointer(e) {
    if (!pk.id) return;
    const f = foldOf(pk.id);
    const t = e && e.target;
    if (f && t && f.contains && f.contains(t)) return;   // stepping the same fold keeps peeking
    const swallow = pk.button;
    endPeek();
    if (swallow) {
      e.preventDefault();
      e.stopImmediatePropagation();
      pk.swallowClick = true;
      // preventDefault often suppresses the click that onClick would clear,
      // and a long hold then ate the NEXT click. The click event is
      // dispatched before a 0-timer, so clear on the following turn if this
      // generation is still the one that armed the swallow.
      const gen = ++pk.swallowGen;
      const up = () => {
        window.removeEventListener("pointerup", up, true);
        window.removeEventListener("pointercancel", up, true);
        setTimeout(() => { if (pk.swallowGen === gen) pk.swallowClick = false; }, 0);
      };
      window.addEventListener("pointerup", up, true);
      window.addEventListener("pointercancel", up, true);
    }
  }
  function onClick(e) {
    if (!pk.swallowClick) return;
    pk.swallowClick = false;
    e.preventDefault();
    e.stopImmediatePropagation();
  }
  let endsWired = false;
  function wirePeekEnds() {
    if (endsWired || typeof window === "undefined" || typeof window.addEventListener !== "function") return;
    endsWired = true;
    window.TopModal?.claimEscape(onPeekEscape);
    window.addEventListener("keydown", onKey, true);
    window.addEventListener("cancel", onCancel, true);
    window.addEventListener("pointerdown", onPointer, true);
    window.addEventListener("click", onClick, true);
    if (doc) doc.addEventListener("visibilitychange", () => { if (doc.hidden) endPeek(); });
    const p = byId("pmsettings");
    if (p && typeof MutationObserver !== "undefined")
      new MutationObserver(() => { if (p.hidden) endPeek(); }).observe(p, { attributes: true, attributeFilter: ["hidden"] });
  }

  // ── fold building ───────────────────────────────────────────────────────
  const el = (tag, props, kids) => Dom.h(tag, props, kids);   // js/ui/dom.js, read at call time
  // Column splits are a share of the panel. Scale knobs are relative to their device default.
  const rangeTxt = (n, v) => (n.token === "pct" ? v : Math.round(v * 10000 / shipDef(n)) / 100) + "%";
  /** A PEEK toggle and its polite status line, mounted into `host` for screen `id`. */
  function mountPeekButton(host, id, before) {
    if (!host || !doc) return null;
    const btn = el("button", { type: "button", textContent: "PEEK", attrs: { "aria-pressed": "false", "data-peek": id } });
    btn.addEventListener("click", () => holdPeek(id));
    const status = el("p", { className: "adv-help", attrs: { "aria-live": "polite", "data-help": "keep" } });
    peekUi[id] = Object.assign(peekUi[id] || {}, { btn, status });
    if (before && before.parentNode === host) { host.insertBefore(btn, before); host.insertBefore(status, before); }
    else { host.appendChild(btn); host.appendChild(status); }
    const s = PEEK_ONLY[id];
    if (s && s.peekable) {
      const paint = () => { btn.disabled = !s.peekable(); };
      paint();
      const o = byId("overlay");
      if (o && typeof MutationObserver !== "undefined")
        new MutationObserver(paint).observe(o, { attributes: true, attributeFilter: ["hidden"] });
    }
    return btn;
  }

  /* The availability line under a knob, and the painter that keeps it (and
     the disabled options / row) in step with the look and the screen size. */
  function whyPainter(s, n, id, ctl, row, disableRow) {
    const note = el("p", { id: id + "-why", className: "adv-help", hidden: true, attrs: { "data-help": "keep", "data-look-why": n.k } });
    if (ctl && ctl.setAttribute) ctl.setAttribute("aria-describedby", note.id);
    const paint = () => {
      if (typeof LookAvail !== "undefined") LookAvail.paintWhy(s.id, n, row, note, disableRow, read(s.id));
    };
    return { note, paint };
  }

  function buildRows(s, body, paintSum) {
    const painters = [], avail = [];
    for (const n of s.knobs) {
      const id = "pm-look-" + s.id + "-" + n.k;
      if (n.kind === "cycle") {
        if (typeof SettingRow === "undefined" || !SettingRow.build) continue;
        const r = SettingRow.build(id, n.label, n.values);
        SettingRow.wire(r.row, {
          values: n.values,
          read: () => read(s.id)[n.k],
          write: (v) => { const out = set(s.id, n.k, v); paintSum(); peek(s.id, PEEK_MS); return out; },
        });
        body.appendChild(r.row);
        const w = whyPainter(s, n, id, r.sel, r.row, (off) => SettingRow.disable(r.row, off));
        body.appendChild(w.note);
        avail.push(w.paint);
        painters.push(() => SettingRow.paint(r.row, read(s.id)[n.k]));
      } else {
        const out = el("b");
        const inp = el("input", { id, type: "range", min: String(n.min), max: String(n.max), step: String(n.step),
          attrs: { "aria-label": s.title.toLowerCase() + " " + n.label.toLowerCase() } });
        const paintValue = (v) => {
          out.textContent = rangeTxt(n, v);
          inp.setAttribute("aria-valuetext", out.textContent);
        };
        const paint = () => {
          const v = read(s.id)[n.k];
          if (doc.activeElement !== inp) inp.value = String(v);
          paintValue(v);
        };
        inp.addEventListener("input", () => {
          const v = set(s.id, n.k, parseFloat(inp.value));
          paintValue(v);
          paintSum();
          peek(s.id, PEEK_MS);
        });
        inp.addEventListener("pointerdown", () => peek(s.id, 0));
        inp.addEventListener("pointerup", () => peek(s.id, 1500));
        inp.addEventListener("pointercancel", () => endPeek());
        body.appendChild(el("label", { className: "tune-row" }, [
          el("span", { className: "tune-label" }, [el("span", { textContent: n.label + " " }), out]), inp]));
        const w = whyPainter(s, n, id, inp, null, (off) => { inp.disabled = off; });
        body.appendChild(w.note);
        avail.push(w.paint);
        painters.push(paint);
      }
    }
    const paintAvail = () => { for (const p of avail) p(); };
    return { paintRows: () => { for (const p of painters) p(); paintAvail(); }, paintAvail };
  }

  const built = {};
  let done;
  const po = () => typeof PauseOpts !== "undefined" ? PauseOpts : null;
  function buildScreen(s, after) {
    const paintSumFns = [];
    const paintSum = () => { for (const f of paintSumFns) f(); };
    let body, fold, host;
    if (s.host) {
      host = byId(s.host);
      if (!host) return after;
      fold = host.closest ? host.closest("details") : null;
      po()?.wireRows?.();
      body = el("div");   // #11885: detached until built, so a throw leaves the host clean for the retry
      body.appendChild(el("h4", { className: "pm-look-h", textContent: "BUTTONS & CARD" }));
      body.appendChild(el("p", { className: "adv-help", textContent: s.help }));
      paintSumFns.push(() => po()?.apply?.());
    } else {
      const sum = el("summary", { className: "adv-more-btn" });
      sum.id = "pm-look-" + s.id + "-sum";
      body = el("div", { attrs: { role: "group", "aria-label": s.title.toLowerCase() + " appearance" } });
      body.id = "pm-look-" + s.id + "-body";
      fold = el("details", { className: "pm-renderer-sub" }, [sum, body]);
      fold.id = "pm-look-" + s.id;
      body.appendChild(el("p", { className: "adv-help", textContent: s.help + " Change anything to see the real screen behind this page." }));
      paintSumFns.push(() => { sum.textContent = s.title + " · " + (isShipped(s.id) ? "SHIPPED" : "CUSTOM"); });
    }
    const { paintRows, paintAvail } = buildRows(s, body, paintSum);
    paintSumFns.push(paintAvail);   // every write and onChange: a knob can moot another (CAREER COLUMNS)
    const resetBtn = el("button", { type: "button", textContent: "RESET " + s.title });
    resetBtn.addEventListener("click", () => {
      reset(s.id);
      if (s.id === "pause" && typeof PauseOpts !== "undefined") {
        PauseOpts.setLayout("grid"); PauseOpts.setSide("centre"); PauseOpts.setDim("full"); PauseOpts.setConfirm("on");
      }
      paintRows(); paintSum(); peek(s.id, PEEK_MS);
    });
    const row = el("div", { className: "balanced-row" }, [resetBtn]);
    body.appendChild(row);
    peekUi[s.id] = { fold };
    mountPeekButton(row, s.id);
    // The status line belongs under the buttons, not inside the balanced row.
    if (peekUi[s.id].status) body.appendChild(peekUi[s.id].status);
    paintRows();
    paintSum();
    if (host) host.append(...body.children);
    onChange(s.id, () => { paintRows(); paintSum(); });
    built[s.id] = { fold, paintRows, paintSum, paintAvail };
    if (!s.host && fold) {
      if (after && after.parentNode) after.parentNode.insertBefore(fold, after.nextSibling);
      else { const panel = byId("pm-panel-appearance"); if (panel) panel.appendChild(fold); }
      return fold;
    }
    return after;
  }

  function build() {
    if (!doc || done || !byId("pm-panel-appearance")) return;
    Log.info("ui", "ScreenLooks.build");
    let after = byId("pm-titlescreen");
    // #11885: done last, so a throw retries; a built fold is kept
    for (const s of SCREENS) after = built[s.id] ? s.host ? after : built[s.id].fold : buildScreen(s, after);
    done = true;
    // TITLE SCREEN keeps its own fold; it gains the PEEK button, last (after REPLAY INTRO).
    const tsBody = byId("pm-titlescreen-body");
    if (tsBody) {
      peekUi.title = { fold: byId("pm-titlescreen") };
      mountPeekButton(tsBody, "title");
    }
    wirePeekEnds();
  }

  /* The screen size moved: re-read every availability line (LookAvail wires
     the resize / SheetShape / UI SIZE hooks when it loads). */
  let lastEnv = "";
  function refreshAvail(force) {
    // The <html> style observer also sees every token write (apply(), the HUD's
    // fitHud), so repaint only when the answer's inputs actually moved; `force`
    // is LookAvail arriving (js/ui/settings-tabs.js).
    const e = typeof LookAvail !== "undefined" ? LookAvail.liveEnv() : null;
    const key = e ? Math.round(e.w) + "x" + Math.round(e.h) + (e.shortLandscape ? "s" : "") : "";
    if (!force && key === lastEnv) return;
    lastEnv = key;
    for (const id in built) built[id].paintAvail();
  }
  function refresh() { for (const id in built) { built[id].paintRows(); built[id].paintSum(); } }

  /* Search finds every knob before its row exists: descriptors are data, and a
     search jump shows "appearance" first, whose enter (below) builds the row
     before SettingsSearch reveals it (SettingsNav.show runs fireEnter, then
     the jump's callback). */
  function registerSearch() {
    if (typeof SettingsSearch === "undefined") return;
    const descriptors = [];
    for (const s of SCREENS) for (const n of s.knobs) descriptors.push({
      id: "look-" + s.id + "-" + n.k,
      label: s.title + " " + n.label.toLowerCase(),
      page: "appearance",
      target: "pm-look-" + s.id + "-" + n.k,
      aliases: "layout screen appearance " + s.id + (n.aliases ? " " + n.aliases : ""),
    });
    SettingsSearch.register("screen-looks", descriptors);
  }

  /* #5054: the rows (8 folds, 65 knobs: ~450 nodes, ~260 listeners) are built
     on the first APPEARANCE enter, never in the title intro. With the settings
     router present that enter is the only trigger (or now, when the page is
     already showing); a host with no router (a unit harness, a tool page) has
     no enter to wait for, so it builds once the document is parsed. */
  function arm() {
    // #4798: Settings search only.
    if (typeof SettingsNav !== "undefined" && SettingsNav.lazy) SettingsNav.lazy(registerSearch); else registerSearch();
    const panel = byId("pm-panel-appearance");
    if (typeof SettingsNav !== "undefined" && SettingsNav.onEnter) {
      SettingsNav.onEnter((id) => { if (id === "appearance") build(); });
      const sheet = byId("pmsettings");
      if (panel && !panel.hidden && !(sheet && sheet.hidden)) build();
    } else build();
  }

  apply();

  // Deferred scripts run while readyState is "interactive"; only a document
  // that is already COMPLETE arms now (same rule as js/ui/pause-opts.js).
  if (doc) {
    if (doc.readyState === "complete") arm();
    else doc.addEventListener("DOMContentLoaded", arm, { once: true });
  }

  return {
    SCREENS, PEEK_ONLY, CORE, PEEK_MS, refreshAvail,
    read, set, reset, resetGeometry, apply, normalize, isShipped, onChange,
    peek, endPeek, holdPeek, build, refresh, mountPeekButton,
    shipDef: (id, k) => { const s = screen(id); const n = s && knobOf(s, k); return n ? shipDef(n) : undefined; },
    dataKey: (id, k) => { const s = screen(id); const n = s && knobOf(s, k); return n ? dataKey(s, n) : null; },
    token: (id, k) => { const s = screen(id); const n = s && knobOf(s, k); return n ? tokenOf(s, n) : null; },
    get peeking() { return pk.id; },
  };
})();
Object.freeze(ScreenLooks);
