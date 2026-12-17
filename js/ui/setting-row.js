"use strict";
// SettingRow — the ONE control for an enumerated preference on a settings
// sheet:  LABEL                     ‹ VALUE ›
//
// One line at every UI SIZE and orientation. The value is a native <select>
// that NEVER OPENS its picker (Bryce, iPhone 15, 2026-11-24: "I don't want the
// drop down at all"): ‹ and › step, a tap or click on the value cycles to the
// next option (wrapping), Left/Right step it from a keyboard or pad, Space and
// Enter cycle it. The <select> stays the model — its options, value and change
// event. A runtime row can expose a native cycle button and keep that model
// hidden when it needs button semantics. Console racing
// games settle on this shape for the same reasons: a setting costs one row
// however many options it has, Left/Right on a pad changes it, and the label
// and the value truncate independently instead of fighting for the line.
//
// WHY NOT CHIPS HERE. A labelled chip row lights every option and needs one
// tap, but each setting costs a label, one to three chip lines and a help line:
// measured (2026-09-05) with
// tools/ui/layout-audit.mjs the CONTROLS page ran 3.8 screens deep at landscape
// 150% for THREE settings, and LAYOUT's five chips wrapped to three lines at
// 200%. Chips stay where comparing options IS the task (the garage, team and
// track pickers) and for multi-select toggles (engine layers); a preference in
// a list is a row — pause > SETTINGS and RACE SETTINGS alike.
//
// CONTRACT. The row is static DOM in index.html:
//   <div id="X" class="set-row" role="group" aria-labelledby="X-label">
//     <span class="tune-label" id="X-label">LABEL</span>
//     <div><button data-step="-1">‹</button><select id="X-sel"></select><button data-step="1">›</button></div>
//   </div>
// The OPTIONS are data and come from the caller's own list (`values`), the same
// list its store validates against, so the two cannot drift. `build()` makes
// the same row for the settings JS creates at runtime (cockpit, metrics,
// graphics). Everything walks `children` rather than a selector so the unit
// tests' mini DOM can drive it. A disabled option (a CUSTOM state the sliders
// produced, SPOTIFY before it is connected) is shown but skipped by the steps.
window.SettingRow = (function () {
  const doc = () => (typeof document !== "undefined" ? document : null);
  const byId = (id) => (doc() ? doc().getElementById(id) : null);
  const host = (h) => (typeof h === "string" ? byId(h) : h);
  const S = (v) => String(v);

  function parts(h) {
    const el = host(h);
    if (!el) return null;
    const p = { el, sel: null, cycle: null, prev: null, next: null };
    const walk = (n) => {
      for (const c of n.children || []) {
        if (c.tagName === "SELECT") p.sel = c;
        else if (c.tagName === "INPUT" && c.hasAttribute?.("data-setting-cycle")) p.cycle = c;
        else if (c.tagName === "BUTTON" && c.getAttribute) {
          const step = c.getAttribute("data-step");
          if (step === "-1") p.prev = c;
          else if (step === "1") p.next = c;
        }
        if (c.tagName !== "SELECT" && c.children && c.children.length) walk(c);
      }
    };
    walk(el);
    return p;
  }

  /* Rebuild the options only when the list actually changed (labels included —
     GRAPHICS appends "— RELOADING…" to one). */
  function fill(sel, values) {
    if (!sel || !values) return;
    const key = values.map((p) => `${S(p[0])}=${S(p[1])}${p[2] ? "!" : ""}`).join("|");
    if (sel._srKey === key) return;
    sel._srKey = key;
    if (typeof sel.replaceChildren === "function") sel.replaceChildren();
    else sel.innerHTML = "";
    for (const [v, label, disabled] of values) {
      const o = doc().createElement("option");
      o.value = S(v);
      o.textContent = S(label);
      if (disabled) o.disabled = true;
      sel.appendChild(o);
    }
  }

  function options(sel) {
    const out = [];
    for (const o of (sel && sel.children) || []) if (o.tagName === "OPTION") out.push(o);
    return out;
  }

  /* Show `value`. `values` (optional) refreshes the option list first. */
  function paint(h, value, values) {
    const p = parts(h);
    if (!p || !p.sel) return;
    if (values) fill(p.sel, values);
    p.sel.value = S(value);
    if (p.cycle) {
      const label = byId(`${p.el.id}-label`).textContent;
      p.cycle.value = options(p.sel).find((o) => o.value === p.sel.value)?.textContent || "";
      p.cycle.setAttribute("aria-label", p.cycle.value ? `${label}: ${p.cycle.value}` : label);
    }
    paintEnds(p);
  }

  /* Disable — never hide — the whole row: hiding reflowed the settings grid
     mid-tap and the next tap landed on whatever slid under the finger. */
  function disable(h, off) {
    const p = parts(h);
    if (!p) return;
    for (const x of [p.sel, p.cycle, p.prev, p.next]) if (x) x.disabled = !!off;
    if (!off) paintEnds(p);
  }

  function optionDisabled(h, value, off) {
    const p = parts(h);
    if (!p || !p.sel) return;
    let enabled = false;
    for (const o of options(p.sel)) if (o.value === S(value)) { if (o.disabled && !off) enabled = true; o.disabled = !!off; }
    // An option fill() marked "!" is enabled now: drop the key so the caller's
    // list repaints it (#7497 row 13). Disabling is an overlay callers re-apply.
    if (enabled) p.sel._srKey = null;
  }

  function wraps(p) {
    return !(p && p.sel && p.sel._srLive && p.sel._srLive.wrap === false);
  }

  /* LAPS (and any wrap:false row): dim the chevron that would leave the list
     instead of jumping 3 → FULL. paint() and disable() both land here so a
     later option-list rebuild keeps the ends honest. */
  function paintEnds(p) {
    if (!p || wraps(p) || !p.sel || p.sel.disabled) return;
    const live = options(p.sel).filter((o) => !o.disabled).map((o) => o.value);
    const i = live.indexOf(S(p.sel.value));
    if (p.prev) p.prev.disabled = i <= 0;
    if (p.next) p.next.disabled = i < 0 || i >= live.length - 1;
  }

  /* Walk the FULL list from the current option, skipping disabled ones. The
     old walk indexed the enabled-only list, where a disabled current value
     (the trailing CUSTOM sentinel of STEERING FEEL / DRIVING LINE / SOUND
     PROFILE) is -1, coerced to 0 — so › from CUSTOM skipped OFF and landed on
     the second option.
     wrap:false (LAPS) stops at the ends instead of 3 ↔ FULL. */
  function step(p, dir, read, write) {
    const all = options(p.sel);
    if (!all.some((o) => !o.disabled)) return;
    const cur = S(read());
    let i = all.findIndex((o) => o.value === cur);
    if (i < 0) i = dir > 0 ? -1 : 0;   // an unlisted value: › the first, ‹ the last
    const next = Dom.nextEnabledIndex(all, i, dir, wraps(p));
    if (next >= 0 && all[next].value !== cur) write(all[next].value);
    paint(p.el, read());
  }

  /* opts: { values: [[v, label, disabled?], …], read(): v, write(v) } */
  function wire(h, opts) {
    const p = parts(h);
    if (!p || !p.sel) return null;
    if (opts.values) fill(p.sel, opts.values);
    /* Re-wiring (AppearanceStudio re-runs owners' wireRows on every snapshot)
       must not stack listeners: one "change" listener per select, which reads
       the LATEST read/write so a later wire with new callbacks still wins. */
    const read = opts.read;
    const write = opts.write;
    const control = p.cycle || p.sel;
    const fresh = !p.sel._srLive;
    p.sel._srLive = { read, write, wrap: opts.wrap !== false };
    if (fresh) {
      p.sel.addEventListener("change", (e) => {
        if (e && e.stopPropagation) e.stopPropagation();
        const cur = p.sel._srLive;
        const v = p.sel.value;
        if (v !== S(cur.read())) cur.write(v);
        paint(p.el, cur.read());
      });
      control.addEventListener("keydown", (e) => {
        if (p.sel.disabled || e.defaultPrevented || e.isComposing || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
        const dir = e.key === "ArrowLeft" ? -1 : e.key === "ArrowRight" ? 1 : 0;
        if (!dir) return;
        e.preventDefault();
        const cur = p.sel._srLive;
        step(p, dir, cur.read, cur.write);
      });
      const advance = () => { const cur = p.sel._srLive; step(p, 1, cur.read, cur.write); };
      if (p.cycle) p.cycle.addEventListener("click", (e) => { e.stopPropagation(); if (!control.disabled) advance(); });
      else if (p.prev && p.next) noPicker(p.sel, advance);   // a chevron-less row keeps its native list
    }
    function stepFromPointer(event, button, dir) {
      event?.stopPropagation?.();
      // Some browsers focus the chevron on click (Safari does for any
      // tabindex, -1 included). Hand that focus to the select so the next
      // keyboard or controller input stays on this row — but NEVER after a
      // finger: on iOS a scripted select.focus() inside a tap OPENS ITS
      // PICKER, which was why a ‹ › tap stepped AND dropped the list down
      // (Bryce, iPhone 15 Photo Studio, 2026-11-24).
      if (button._srTouch !== true && doc()?.activeElement === button && !control.disabled) control.focus({ preventScroll: true });
      step(p, dir, read, write);
    }
    for (const [b, dir] of [[p.prev, -1], [p.next, 1]]) {
      if (!b) continue;
      if (!b._srPointer && b.addEventListener) {
        b._srPointer = true;
        b.addEventListener("pointerdown", (e) => { b._srTouch = !!e && e.pointerType !== "mouse"; });
        b.addEventListener("touchstart", () => { b._srTouch = true; }, { passive: true });
      }
      b.onclick = (e) => stepFromPointer(e, b, dir);
    }
    pointerOnly(p);
    paint(p.el, read());
    return p.el;
  }

  /* THE VALUE IS A CYCLE BUTTON, NOT A DROPDOWN (Bryce, 2026-11-24: "I
     don't want the drop down at all"). The select stays hit-testable (layout
     audits and specs check it receives input); its own listeners keep the
     list shut: a mouse press is cancelled before the UA opens it, a finger's
     touchend is cancelled before iOS focuses it (focus IS what opens the iOS
     picker), and the tap or click cycles. The keys that OPEN a native list
     (Space, Enter, F4, Alt+Up/Down) never reach the UA: Space/Enter cycle
     like a tap, the rest do nothing.
     `next()` steps the value forward; RendererPicker's own row uses it too. */
  function noPicker(sel, next) {
    if (!sel || !sel.addEventListener || sel._srNoPicker) return;
    sel._srNoPicker = true;
    const cycle = () => { if (!sel.disabled) next(); };
    sel.addEventListener("keydown", (e) => {
      if (sel.disabled || e.defaultPrevented || e.isComposing) return;
      if (e.key === "F4" || (e.altKey && (e.key === "ArrowDown" || e.key === "ArrowUp"))) { e.preventDefault(); return; }
      if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
      if (e.key !== " " && e.key !== "Enter") return;
      e.preventDefault();
      cycle();
    });
    const quiet = (e) => !!(e && (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey || (e.button != null && e.button !== 0)));
    let touchAt = -1e9, sx = 0, sy = 0, moved = false;
    sel.addEventListener("mousedown", (e) => {
      if (quiet(e)) return;
      e.preventDefault();
      if (!sel.disabled && typeof sel.focus === "function") sel.focus({ preventScroll: true });
    });
    sel.addEventListener("touchstart", (e) => {
      const t = e && e.touches && e.touches[0];
      moved = false; sx = t ? t.clientX : 0; sy = t ? t.clientY : 0;
    }, { passive: true });
    sel.addEventListener("touchmove", (e) => {
      const t = e && e.touches && e.touches[0];
      if (t && (t.clientX - sx) ** 2 + (t.clientY - sy) ** 2 > 100) moved = true;
    }, { passive: true });
    sel.addEventListener("touchend", (e) => {
      if (e && e.cancelable) e.preventDefault();
      if (moved || (e && e.touches && e.touches.length)) return;
      touchAt = Date.now();
      cycle();
    }, { passive: false });
    sel.addEventListener("click", (e) => {
      e?.stopPropagation?.();
      if (Date.now() - touchAt < 700) return;   // the tap already cycled
      if (quiet(e)) return;
      cycle();
    });
  }

  /* The chevrons are pointer affordances for the native <select>, not a second
     pair of controls. The select already exposes the setting's accessible name
     and owns keyboard/pad Left/Right; duplicate focus targets made the spatial
     walker promise controls it could never reach. */
  function pointerOnly(p) {
    for (const x of [p.prev, p.next]) {
      if (!x) continue;
      x.tabIndex = -1;
      x.setAttribute("aria-hidden", "true");
    }
  }

  /* Build the same row for a setting the JS creates at runtime. A row with
     cycleButton uses a native button for input and keeps the select as its model. */
  function build(id, labelText, values, { cycleButton = false } = {}) {
    const d = doc();
    const row = d.createElement("div");
    row.id = id;
    row.className = "set-row";
    row.setAttribute("role", "group");
    const labelId = `${id}-label`;
    row.setAttribute("aria-labelledby", labelId);
    const label = d.createElement("span");
    label.className = "tune-label";
    label.id = labelId;
    label.textContent = labelText;
    const ctl = d.createElement("div");
    const prev = d.createElement("button");
    prev.id = `${id}-prev`;
    prev.type = "button";
    prev.setAttribute("data-step", "-1");
    prev.setAttribute("aria-label", `Previous ${labelText.toLowerCase()}`);
    prev.textContent = "‹";
    const sel = d.createElement("select");
    sel.id = `${id}-${cycleButton ? "model" : "sel"}`;
    sel.setAttribute("aria-labelledby", labelId);
    const next = d.createElement("button");
    next.id = `${id}-next`;
    next.type = "button";
    next.setAttribute("data-step", "1");
    next.setAttribute("aria-label", `Next ${labelText.toLowerCase()}`);
    next.textContent = "›";
    ctl.appendChild(prev);
    ctl.appendChild(sel);
    let control = sel;
    if (cycleButton) {
      sel.hidden = true;
      control = d.createElement("input");
      control.type = "button";
      control.id = `${id}-sel`;
      control.setAttribute("data-setting-cycle", "");
      control.setAttribute("aria-label", labelText);
      ctl.appendChild(control);
    }
    ctl.appendChild(next);
    row.appendChild(label);
    row.appendChild(ctl);
    if (values) fill(sel, values);
    return { row, label, sel, control, prev, next };
  }

  /* THE TILE ROW — the one picker for a choice where comparing the options IS
     the task (the car class: F1 / F2 / F3 / GT; Bryce, iPhone 15, 2026-12-17:
     "doesn't match grid and style"). Each option is a title-menu door in
     miniature (css/settings-controls.css [data-tiles]): a skewed dark plate,
     the red leading edge when picked, the name in italic display caps over a
     dim sub line. Semantics are a WAI-ARIA radio group: one tab stop (the
     checked tile), arrows move AND pick (selection follows focus), Home/End
     the ends, Space/Enter or a tap pick. A disabled option is shown, skipped.
     values: [[value, name, sub?, disabled?], …]; opts.write(v) commits, and
     the caller repaints with paint(v) (a refused write keeps the old tile).
     opts.label false keeps the label for screen readers only (aria-label). */
  function tiles(id, labelText, values, { write = (_v) => {}, label: showLabel = true } = {}) {
    const d = doc();
    const row = d.createElement("div");
    row.id = id;
    row.dataset.tiles = "";
    const group = d.createElement("div");
    group.id = `${id}-group`;
    group.setAttribute("role", "radiogroup");
    let label = null;
    if (showLabel) {
      label = d.createElement("span");
      label.className = "tune-label";
      label.id = `${id}-label`;
      label.textContent = labelText;
      group.setAttribute("aria-labelledby", label.id);
      row.appendChild(label);
    } else group.setAttribute("aria-label", labelText);
    const radios = values.map(([v, name, sub, disabled]) => {
      const b = d.createElement("button");
      b.type = "button";
      b.setAttribute("role", "radio");
      b.setAttribute("aria-checked", "false");
      b.dataset.value = S(v);
      b.tabIndex = -1;
      const n = d.createElement("b");
      n.textContent = S(name);
      b.appendChild(n);
      if (sub) { const s = d.createElement("small"); s.textContent = S(sub); b.appendChild(s); }
      b._ctOff = !!disabled;
      b.disabled = b._ctOff;
      b.addEventListener("click", (e) => { e?.stopPropagation?.(); pick(b); });
      // The menus' spatial walker may move focus on an arrow before the keydown
      // below sees it: focus moving between two tiles of this group picks too.
      b.addEventListener("focus", (e) => { if (e && e.relatedTarget && radios.includes(e.relatedTarget)) pick(b); });
      group.appendChild(b);
      return b;
    });
    row.appendChild(group);
    let current = null;
    function pick(b, focus) {
      if (!b || b.disabled) return;
      if (focus && typeof b.focus === "function") b.focus({ preventScroll: true });
      if (b.dataset.value !== current) write(b.dataset.value);
    }
    function paint(v) {
      current = S(v);
      const live = radios.filter((b) => !b.disabled);
      const on = radios.find((b) => b.dataset.value === current && !b.disabled);
      for (const b of radios) {
        b.setAttribute("aria-checked", b === on ? "true" : "false");
        b.tabIndex = b === (on || live[0]) ? 0 : -1;
      }
    }
    group.addEventListener("keydown", (e) => {
      if (e.defaultPrevented || e.isComposing || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
      const live = radios.filter((b) => !b.disabled);
      const at = live.indexOf(d.activeElement);
      const k = e.key;
      let to = null;
      if (k === "ArrowRight" || k === "ArrowDown") to = live[(at + 1) % live.length];
      else if (k === "ArrowLeft" || k === "ArrowUp") to = live[(at - 1 + live.length) % live.length];
      else if (k === "Home") to = live[0];
      else if (k === "End") to = live[live.length - 1];
      else if ((k === " " || k === "Enter") && at >= 0) to = live[at];
      if (!to) return;
      e.preventDefault();
      e.stopPropagation();
      pick(to, true);
    });
    function disable(off) { for (const b of radios) b.disabled = !!off || b._ctOff; if (!off) paint(current); }
    return { row, label, group, radios, paint, disable };
  }

  // Type a complete value before committing. Number inputs parse local decimal
  // separators and validate steps against min; signed knobs need a minus key on iOS.
  function numberInput(range, read, write) {
    const field = doc().createElement("input");
    field.type = "number";
    field.min = range.min; field.max = range.max; field.step = range.step;
    field.inputMode = Number(range.min) < 0 ? "text" : Number.isInteger(Number(range.step)) ? "numeric" : "decimal";
    field.disabled = range.disabled;
    field.required = true;
    field.dataset.padStep = range.step;
    field.dataset.editEscape = "cancel";
    field.setAttribute("aria-label", range.getAttribute("aria-label") + " exact value");
    const restore = () => { field.value = String(read()); };
    const commit = () => {
      const n = field.valueAsNumber;
      if (!field.disabled && field.validity.valid && Number.isFinite(n) && n !== read()) write(n);
      restore();
    };
    field.onchange = commit;
    field.onblur = restore;
    field.onkeydown = (event) => {
      if (event.isComposing || (event.key !== "Enter" && event.key !== "Escape")) return;
      event.preventDefault(); event.stopPropagation();
      if (event.key === "Enter") {
        if (!field.reportValidity()) return;
        commit();
      } else restore();
      range.focus({ preventScroll: true });
    };
    restore();
    return field;
  }

  /* [["auto", "AUTO"], …] from a plain value list. */
  const labels = (list) => list.map((v) => [v, S(v).toUpperCase()]);

  // At its default a value saves as null, so a later default change reaches the player (#7923 m19).
  function saveDelta(store, key, value, atDefault) { store.set(key, atDefault ? null : value); }

  /* THE OPTIONS FROM THE SCHEMA (#7923 m19, #6545 P6). A SettingsExport.SPEC
     row's `oneOf` is the list its store validates against; a row whose labels
     are just the values upper-cased takes them from there, so the menu and the
     validator cannot drift. `names` relabels a value ({ reduce: "ON" }). Read at
     call time: settings-export.js loads after this file. null = no such row. */
  function schemaValues(k, names) {
    const spec = typeof SettingsExport !== "undefined" ? SettingsExport.SPEC : null;
    const row = spec?.find((r) => r.k === k);
    if (!row || !Array.isArray(row.oneOf)) return null;
    return row.oneOf.map((v) => [v, names && names[v] != null ? S(names[v]) : S(v).toUpperCase()]);
  }

  /* build() with the schema's options: { row, label, sel, prev, next, values }. */
  function fromSchema(k, id, labelText, names) {
    const values = schemaValues(k, names);
    if (!values) throw new Error(`SettingRow.fromSchema: no SPEC oneOf for ${k}`);
    return Object.assign(build(id, labelText, values), { values });
  }

  return { parts, paint, disable, optionDisabled, wire, build, tiles, labels, numberInput, noPicker, saveDelta, schemaValues, fromSchema };
})();
