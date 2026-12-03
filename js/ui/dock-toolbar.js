/* Live touch layout toolbar, loaded on the first edit. */
const DockToolbar = (() => {
  "use strict";
  function create(G, { previewControls, schemeOf, getScheme, commitLayout, setEditSide, resetEditSide, hasOwnNotch, hasOtherNotch, copyNotchLayout, docks, measurePad, inboard, boundedControlXY, boundedXY, repaintDock, getShape, setShape, record, refreshScale, readLayout, restoreLayout, close, switchToHud }) {
    const { $ } = G;
    const { sizeStep, SHAPES } = DockLayout;
    const labels = {
      "btn-steer-left": "Left arrow", "btn-steer-right": "Right arrow", "btn-throttle": "Gas", "btn-brake": "Brake",
      "btn-boost": "Boost", "btn-ot": "Overtake", "btn-aero": "Active aero",
      "shift-up": "Shift up", "shift-down": "Shift down",
    };
    const pedals = ["btn-throttle", "btn-brake"], actions = ["btn-boost", "btn-ot", "btn-aero"];
    const targets = { steer: ["btn-steer-left", "btn-steer-right"], drive: [...pedals, ...actions], pedals, actions };
    // The controls are static shell nodes. Reparenting a group for a new steering scheme retains them.
    const controls = [$("btn-steer-left"), $("btn-steer-right"), $("btn-throttle"), $("btn-brake"),
      $("btn-boost"), $("btn-ot"), $("btn-aero"), $("shift-up"), $("shift-down")];
    const byId = new Map(controls.filter(Boolean).map(node => [node.id, node]));
    let target = "all", reference = "", section = "size", shown = null, opener = null, preview = null;
    let focusGeneration = 0;
    let editBar = null, doneBtn = null, toolsButton = null, toolsPanel, notch, expanded = false, visible = false;
    let initial, current;
    const history = [];
    const scaleKeys = ["hudScale", "hudBtnScale", "hudBotKeep"];
    const snapshot = () => ({ side: notch.value, layout: readLayout(), shape: getShape(), scales: Object.fromEntries(scaleKeys.map(key => [key, G.store?.get(key, null)])) });
    const equal = (a, b) => JSON.stringify(a) === JSON.stringify(b);
    function remember() {
      const next = snapshot();
      if (equal(next, current)) return;
      history.push(current);
      if (history.length > 50) history.shift();
      current = next;
    }
    function restore(state) {
      selectPreset(state.side);
      restoreLayout(state.layout);
      if (state.shape !== getShape()) setShape(state.shape);
      const scale = state.scales;
      const changed = scaleKeys.filter(key => !equal(G.store?.get(key, null), scale[key]));
      if (changed.includes("hudScale")) G.store?.set("hudScale", scale.hudScale);
      if (changed.includes("hudBtnScale")) G.store?.set("hudBtnScale", scale.hudBtnScale);
      if (changed.includes("hudBotKeep")) G.store?.set("hudBotKeep", scale.hudBotKeep);
      if (changed.length) refreshScale();
      current = state;
      G.refreshHud?.(true);
      paintBar();
    }
    const inNotchPreset = () => notch && notch.value !== "off";
    const available = el => el && !el.hidden && !el.parentElement?.hidden;
    function selectPreset(side) {
      notch.value = side;
      notch.setAttribute("data-notch-guide", side);
      setEditSide(side);
    }
    function targetButtons() {
      if (target === "all" && inNotchPreset()) return controls.filter(available).map(el => el.id);
      return targets[target] || (labels[target] ? [target] : []);
    }
    const alignments = {
      left: ["left", "x"], right: ["right", "x"], top: ["top", "y"], bottom: ["bottom", "y"],
    };
    const alignmentTolerance = 0.5; // CSS px, to ignore subpixel differences in painted controls.
    function alignOrMatch(action) {
      const selected = byId.get(target), anchor = byId.get(reference);
      if (!available(selected) || !available(anchor) || selected === anchor) return;
      const a = selected.getBoundingClientRect(), b = anchor.getBoundingClientRect();
      if (!(a.width > 0 && a.height > 0 && b.width > 0 && b.height > 0)) return;
      const changes = {};
      if (action === "width" || action === "height" || action === "size") {
        const prefs = getScheme().controls?.[target];
        for (const axis of action === "size" ? ["width", "height"] : [action]) {
          const previous = prefs?.[axis] || 100;
          const next = Math.min(175, Math.max(50, previous * b[axis] / a[axis]));
          if (Math.abs(next - previous) * a[axis] / previous >= alignmentTolerance) changes[axis] = next;
        }
      } else {
        const edge = alignments[action];
        if (!edge) return;
        const [property, axis] = edge, delta = b[property] - a[property];
        if (Math.abs(delta) < alignmentTolerance) return;
        const d = docks(), side = d.L?.contains(selected) ? "L" : "R", pad = measurePad(d);
        const previous = boundedControlXY(null, side, pad, target, true);
        const pixelsPerUnit = axis === "x" ? inboard(side) * pad.w : -pad.h;
        const bounded = boundedControlXY({ ...previous, [axis]: previous[axis] + delta / pixelsPerUnit }, side, pad, target);
        if (Math.abs((bounded[axis] - previous[axis]) * pixelsPerUnit) >= alignmentTolerance) changes[axis] = bounded[axis];
      }
      if (!Object.keys(changes).length) return;
      Object.assign(record(target), changes);
      commitLayout();
    }
    function stepSize(dir) {
      if (target !== "all" || inNotchPreset()) {
        for (const id of targetButtons()) {
          const button = record(id);
          button.size = sizeStep(button.size || 100, dir, 50, 175);
        }
        commitLayout();
        return;
      }
      const el = $("pm-btnscale");
      if (!el) return;
      el.value = String(sizeStep(+el.value, dir, +el.min || 40, +el.max || 300));
      el.dispatchEvent(new Event("input", { bubbles: true }));
      // The editor runs over a PAUSED race, where the HUD tick returns before
      // the fit: force one so the dock caps (and repaints) at the new size now,
      // then re-run the slider's paint so its "fits N%" reads the fresh cap.
      if (G.refreshHud) G.refreshHud(true);
      el.dispatchEvent(new Event("input", { bubbles: true }));
      remember();
      paintBar();
    }
    function paintBar() {
      if (!editBar) return;
      toolsButton.setAttribute("aria-expanded", String(expanded));
      toolsButton.textContent = expanded ? "Hide tools" : "Tools";
      toolsPanel.hidden = !expanded;
      const field = key => editBar.querySelector("[data-k=" + key + "]");
      const scheme = getScheme();
      const options = field("target").options || [];
      for (const option of options) {
        const node = byId.get(option.value);
        option.hidden = labels[option.value] ? !available(node)
          : option.value === "steer" && schemeOf() !== "buttons";
      }
      if (Array.from(options).some(option => option.value === target && option.hidden)) target = "all";
      const ids = targetButtons();
      const canAlign = !!labels[target];
      const own = inNotchPreset() && hasOwnNotch?.(), other = inNotchPreset() && hasOtherNotch?.();
      if ((section === "align" && !canAlign) || (section === "presets" && !own && !other)) section = "size";
      for (const [name, available] of [["size", true], ["align", canAlign], ["presets", own || other]]) {
        const tab = field(name + "Tools");
        tab.hidden = !expanded || !available;
        tab.setAttribute("aria-pressed", String(section === name));
      }
      const sizing = expanded && section === "size";
      const aligning = expanded && section === "align";
      const presets = expanded && section === "presets";
      for (const k of ["smaller", "size", "bigger", "shape"]) field(k).hidden = !sizing;
      field("undo").hidden = !expanded;
      field("undo").disabled = !history.length;
      field("gap").hidden = !sizing || target !== "steer";
      field("layout").hidden = !sizing || target !== "drive";
      field("reset").hidden = !sizing || target === "all";
      field("resetPreset").hidden = !presets || !own;
      const copy = field("copyPreset"), otherSide = notch.value === "left" ? "right" : "left";
      copy.textContent = "Copy Notch " + otherSide;
      copy.hidden = !presets || !other;
      field("target").value = target;
      const referenceSelect = field("reference"), alignTool = field("alignTool");
      referenceSelect.hidden = alignTool.hidden = field("applyAlignment").hidden = !aligning;
      for (const option of referenceSelect.options || []) {
        option.hidden = !!option.value && (option.value === target || !available(byId.get(option.value)));
      }
      if (reference === target || !available(byId.get(reference))) reference = "";
      referenceSelect.value = reference;
      if (!reference) alignTool.value = "";
      alignTool.disabled = !reference;
      field("applyAlignment").disabled = !reference || !alignTool.value;
      const gap = field("gap"), value = scheme.gap == null ? "" : String(scheme.gap);
      if (gap.options && !Array.from(gap.options).some(option => option.value === value)) {
        const option = document.createElement("option");
        option.value = value; option.textContent = "Arrow gap: " + value + " px"; gap.appendChild(option);
      }
      gap.value = value;
      field("layout").value = scheme.layout || "";
      const same = (key, fallback) => {
        const values = ids.map(id => scheme.controls?.[id]?.[key] || fallback);
        return values.every(value => value === values[0]) ? values[0] : null;
      };
      for (const axis of ["width", "height"]) {
        const selector = field(axis);
        selector.hidden = !sizing || !ids.length;
        const pct = same(axis, 100);
        const value = pct == null ? "" : String(pct);
        if (selector.options && !Array.from(selector.options).some(option => option.value === value)) {
          const option = document.createElement("option");
          option.value = value; option.textContent = axis + " " + pct + "%"; selector.appendChild(option);
        }
        selector.value = value;
      }
      const size = same("size", 100), buttonShape = same("shape", "auto");
      const out = $("pm-btnscale-v");
      const useGlobal = target === "all" && !inNotchPreset();
      field("size").textContent = useGlobal ? "SIZE " + (out?.textContent || "") : size == null ? "Mixed sizes" : size + "%";
      field("shape").value = useGlobal ? getShape() : buttonShape || "";
      for (const id of Object.keys(labels)) {
        const el = byId.get(id);
        if (visible && available(el) && (target === "all" || ids.includes(id))) el.setAttribute("data-dock-selected", "");
        else el?.removeAttribute("data-dock-selected");
      }
    }
    // The editor's floating toolbar: SIZE − / + and SHAPE change the controls
    // in place, on the race HUD, while the player can see them (the SETTINGS
    // rows are hidden during the edit). DONE keeps its id and label.
    function ensureDone() {
      if (doneBtn || typeof document === "undefined" || !document.createElement || !document.body || !document.body.appendChild) return;
      editBar = document.createElement("div");
      editBar.id = "dock-edit-bar";
      editBar.setAttribute("role", "toolbar");
      editBar.setAttribute("aria-label", "Arrange touch controls");
      editBar.setAttribute("data-esc-close", "dock-edit-cancel");
      const header = document.createElement("div");
      header.id = "dock-edit-header";
      editBar.appendChild(header);
      let row = header;
      const mk = (k, label, aria, onclick) => {
        const b = document.createElement("button");
        b.type = "button";
        b.dataset.k = k;
        b.textContent = label;
        if (aria) b.setAttribute("aria-label", aria);
        b.onclick = onclick;
        row.appendChild(b);
        return b;
      };
      toolsButton = mk("tools", "Tools", "", () => { expanded = !expanded; paintBar(); });
      toolsButton.setAttribute("aria-controls", "dock-edit-tools");
      if (switchToHud) mk("switch", "Apply → HUD", "Apply → HUD. Save touch control edits and arrange HUD panels", async () => {
        const button = editBar.querySelector("[data-k=switch]"), generation = focusGeneration;
        const active = () => visible && generation === focusGeneration;
        button.disabled = true;
        const switched = await switchToHud(() => ({ side: notch.value, opener }), active);
        button.disabled = false;
        if (!switched && active()) G.announce?.("Could not open HUD tools. Tap Apply → HUD to retry.", 3, "coach");
      });
      function select(key, aria, choices, change) {
        const sel = document.createElement("select");
        sel.dataset.k = key;
        sel.setAttribute("aria-label", aria);
        sel.setAttribute("data-arrows", "own");
        for (const [value, text, disabled = false] of choices) {
          const option = document.createElement("option");
          option.value = value; option.textContent = text; option.disabled = disabled; sel.appendChild(option);
        }
        sel.onchange = () => change(sel.value);
        row.appendChild(sel);
        return sel;
      }
      notch = select("notch", "Layout and cutout side",
        [["off", "Shared"], ["left", "Notch left"], ["right", "Notch right"]], side => {
          cancelDrag();
          selectPreset(side);
          current = snapshot();
          paintBar();
        });
      select("target", "Edit control or group", [["all", "All buttons"], ["steer", "Steering buttons"], ["drive", "Driving buttons"], ["pedals", "Gas + Brake"], ["actions", "Race actions"], ...Object.entries(labels)], value => {
        target = value; paintBar();
      });
      mk("cancel", "Cancel", "Discard touch layout edits", () => close(false)).id = "dock-edit-cancel";
      doneBtn = mk("done", "Apply", "Apply touch control edits", () => close());
      doneBtn.id = "dock-edit-done";
      toolsPanel = document.createElement("div");
      toolsPanel.id = "dock-edit-tools";
      toolsPanel.className = "scroll-y";
      editBar.appendChild(toolsPanel);
      row = toolsPanel;
      for (const [name, label] of [["size", "Size & shape"], ["align", "Align"], ["presets", "Presets"]]) {
        mk(name + "Tools", label, "", () => { section = name; paintBar(); });
      }
      select("reference", "Reference button", [["", "Reference button"], ...Object.entries(labels)], value => {
        reference = value; paintBar();
      });
      const alignTool = select("alignTool", "Align or match the selected button", [
        ["", "Align or match"], ["left", "Align left edges"], ["right", "Align right edges"],
        ["top", "Align top edges"], ["bottom", "Align bottom edges"], ["width", "Match width"],
        ["height", "Match height"], ["size", "Match size"],
      ], paintBar);
      mk("applyAlignment", "Apply alignment", "", () => alignOrMatch(alignTool.value));
      select("gap", "Distance between steering arrows", [["", "Arrow gap: Auto"], ...[0, 4, 8, 12, 16, 24, 32, 40, 48, 64, 80].map(px => [String(px), "Arrow gap: " + px + " px"])], value => {
        const scheme = getScheme(true);
        if (value === "") delete scheme.gap; else scheme.gap = Number(value);
        commitLayout();
      });
      select("layout", "Driving button layout", DockLayout.DRIVE_LAYOUTS, value => {
        const scheme = getScheme(true);
        if (value) scheme.layout = value; else delete scheme.layout;
        commitLayout();
      });
      for (const axis of ["width", "height"]) {
        const label = axis === "width" ? "Width" : "Height";
        const choices = [50, 60, 70, 75, 80, 90, 100, 110, 120, 125, 130, 140, 150, 160, 175];
        select(axis, label + " of selected buttons", [["", label + " mixed"], ...choices.map(v => [String(v), label + " " + v + "%"])], value => {
          if (!value) { paintBar(); return; }
          for (const id of targetButtons()) record(id)[axis] = Number(value);
          commitLayout();
        });
      }
      mk("undo", "Undo", "Undo last touch layout edit", () => { if (history.length) restore(history.pop()); });
      mk("smaller", "−", "Smaller buttons", () => stepSize(-1));
      // The readout is text, not a control: a disabled button paints see-through
      // over the timing tower (measured 844x390), so it is an opaque span.
      const size = document.createElement("span");
      size.dataset.k = "size";
      size.setAttribute("aria-live", "polite");
      toolsPanel.appendChild(size);
      mk("bigger", "+", "Bigger buttons", () => stepSize(1));
      const shapes = [["", "Mixed shapes", true], ...SHAPES.map(([value, label]) => [value, "Shape · " + label.toLowerCase()])];
      select("shape", "Button shape", shapes, value => {
        if (target === "all" && !inNotchPreset()) { setShape(value); remember(); paintBar(); return; }
        for (const id of targetButtons()) record(id).shape = value;
        commitLayout();
      });
      mk("copyPreset", "Copy Notch left", "", copyNotchLayout);
      mk("resetPreset", "Use Shared buttons", "Use Shared buttons for this notch layout", resetEditSide);
      mk("reset", "Reset selection", "", () => {
        const scheme = getScheme(true);
        for (const id of targetButtons()) if (scheme.controls) delete scheme.controls[id];
        if (target === "steer" || target === "drive") {
          const selected = targetButtons();
          for (const [side, dock] of Object.entries(docks())) {
            const offset = scheme[side];
            if (!offset.x && !offset.y) continue;
            const members = controls.filter(el => el && !el.hidden && dock?.contains(el));
            if (!members.some(el => selected.includes(el.id))) continue;
            // A manual-shift cluster may share a dock with race actions.
            // Preserve those other buttons when restoring the selected group.
            for (const el of members.filter(el => !selected.includes(el.id))) {
              const own = record(el.id);
              own.x = (own.x || 0) + offset.x;
              own.y = (own.y || 0) + offset.y;
            }
            scheme[side] = { x: 0, y: 0 };
          }
        }
        if (target === "steer") delete scheme.gap;
        if (target === "drive") delete scheme.layout;
        commitLayout();
      });
      editBar.hidden = true;
      document.body.appendChild(editBar);
    }
    function hideDialogs() {
      const settings = $("pmsettings"), pause = $("pausemenu");
      shown = { settings: !!settings && !settings.hidden, pause: !!pause && !pause.hidden };
      if (settings) settings.hidden = true;
      if (pause) pause.hidden = true;
      const hud = $("hud"), title = $("overlay");
      if (hud?.hidden) {
        preview = { hud, title, titleHidden: title?.hidden };
        if (title) title.hidden = true;
        hud.hidden = false;
        previewControls?.(true);
      }
    }
    function restoreDialogs() {
      const settings = $("pmsettings"), pause = $("pausemenu"), was = shown;
      shown = null;
      if (!was) return;
      if (was.settings && settings) settings.hidden = false;
      if (was.pause && pause) pause.hidden = false;
    }
    // During a drag: pad cached at pointerdown, fit invalidated once per frame.
    let fitRaf = 0;
    function clearFitFrame() {
      if (fitRaf && typeof cancelAnimationFrame === "function") cancelAnimationFrame(fitRaf);
      fitRaf = 0;
    }
    function fitNow() {
      clearFitFrame();
      if (typeof GameHud !== "undefined" && GameHud && GameHud.invalidateFit) GameHud.invalidateFit();
    }
    function paintDrag(pad) {
      repaintDock({ pad, fit: false });
      if (fitRaf) return;
      if (typeof requestAnimationFrame === "function") fitRaf = requestAnimationFrame(fitNow);
      else fitNow();
    }
    let drag = null;
    function onPointerDown(e) {
      if (!visible) return;
      const t = e.target;
      if (!t || !t.closest) return;
      const left = $("dock-left"), right = $("dock-right");
      const side = (left && left.contains(t)) ? "L" : (right && right.contains(t)) ? "R" : null;
      if (!side) return;
      // The press is the drag's, not the button's: preventDefault alone let
      // GAS's own pointerdown run, which flips THROTTLE = LATCH (and fires
      // BOOST/OT/AERO taps), so RESUME launched the car. Document capture runs
      // before the target, so stopping here means the button never sees it.
      e.preventDefault();
      if (e.stopImmediatePropagation) e.stopImmediatePropagation();
      if (drag || e.isPrimary === false) return;
      const scheme = getScheme();
      const hit = t.closest(".touchbtn")?.id;
      const pad = measurePad(docks()), before = scheme[side];
      drag = {
        side, hit, buttons: buttonDrag(hit, side, pad), before, moved: false,
        layoutBefore: inNotchPreset() ? readLayout() : null,
        startX: e.clientX, startY: e.clientY, orig: boundedXY(before, side, pad, scheme),
        scheme, pid: e.pointerId, pad,
      };
      try { t.setPointerCapture && t.setPointerCapture(e.pointerId); } catch (_) { /* */ }
    }
    function onPointerMove(e) {
      if (!drag || e.pointerId !== drag.pid) return;
      if (drag.lastX === e.clientX && drag.lastY === e.clientY) return;
      drag.lastX = e.clientX; drag.lastY = e.clientY;
      const pad = drag.pad;
      const sx = inboard(drag.side);
      const dx = ((e.clientX - drag.startX) / pad.w) * sx;
      const dy = -((e.clientY - drag.startY) / pad.h);
      if (!drag.moved && Math.hypot(e.clientX - drag.startX, e.clientY - drag.startY) < 3) return;
      if (!drag.moved && !drag.buttons) drag.scheme = getScheme(true);
      drag.moved = true;
      if (drag.buttons) drag.buttons.move(dx, dy);
      else drag.scheme[drag.side] = boundedXY({ x: drag.orig.x + dx, y: drag.orig.y + dy }, drag.side, pad, drag.scheme);
      paintDrag(pad);
    }
    function onPointerUp(e) {
      if (!drag || e.pointerId !== drag.pid) return;
      if (Number.isFinite(e.clientX) && Number.isFinite(e.clientY)) onPointerMove(e);
      const finished = drag;
      drag = null;
      if (finished.moved) { remember(); paintBar(); }
      else pick(finished.hit, true);
      fitNow();
    }
    function cancelDrag(e) {
      if (!drag || (e?.pointerId != null && drag.pid !== e.pointerId)) return;
      const saved = drag.layoutBefore;
      if (drag.buttons) drag.buttons.cancel();
      else drag.scheme[drag.side] = drag.before;
      drag = null;
      clearFitFrame();
      if (saved) restoreLayout(saved);
      repaintDock();
    }
    function show(on, restore, entry) {
      const generation = ++focusGeneration;
      if (!on) {
        drag = null;
        if (preview) {
          previewControls?.(false);
          preview.hud.hidden = true;
          if (preview.title) preview.title.hidden = preview.titleHidden;
          preview = null;
        }
      }
      visible = on;
      if (on) {
        opener = entry?.opener || document.activeElement; history.length = 0; target = "all"; reference = ""; section = "size"; expanded = false;
        ensureDone();
        const side = entry?.side ?? document.documentElement?.getAttribute?.("data-hud-island");
        selectPreset(side === "left" || side === "right" ? side : "off");
        initial = current = snapshot();
        hideDialogs();
      }
      else if (restore === false) shown = null;
      else restoreDialogs();
      if (editBar) { editBar.hidden = !on; paintBar(); }
      if (on) toolsButton?.focus?.({ preventScroll: true });
      const btn = $("pm-dock-reposition");
      if (btn) {
        btn.setAttribute("aria-pressed", on ? "true" : "false");
        btn.textContent = on ? "DONE REPOSITIONING" : "REPOSITION TOUCH CONTROLS";
        if (!on && restore !== false) {
          const target = opener?.isConnected && opener !== document.body ? opener : btn;
          const restoreFocus = () => {
            if (generation !== focusGeneration || !target.isConnected || target.closest?.("[hidden], [inert]")) return;
            const layer = window.UiLayers?.top?.();
            if (!layer || layer.contains(target)) target.focus?.({ preventScroll: true });
          };
          // The hidden change queues showModal(), which picks its own focus first.
          if (typeof queueMicrotask === "function") queueMicrotask(restoreFocus);
          else restoreFocus();
        }
      }
      if (!on) clearFitFrame();
    }
    function pick(id, expand) {
      if (!labels[id]) return;
      if (target === id && !expand) return;
      target = id;
      if (expand && !expanded) { expanded = true; section = "size"; }
      paintBar();
    }
    // A subset uses the ordinary per-button records. Constrain one shared movement
    // by every member's available travel, so the pair/column keeps its spacing at an edge.
    function buttonDrag(hit, side, pad) {
      if (!labels[hit]) return null;
      const subset = target === "pedals" || target === "actions";
      if (!subset && !labels[target]) return null;
      const ids = subset && targets[target].includes(hit) ? targets[target] : [hit];
      if (ids.length === 1) pick(hit, false);
      const scheme = getScheme(), name = schemeOf();
      const members = ids.map(id => {
        const old = scheme.controls?.[id];
        return { id, old: old && { ...old }, origin: boundedControlXY(old, side, pad, id, true) };
      });
      return {
        move(dx, dy) {
          for (const { id, origin } of members) {
            const p = boundedControlXY({ x: origin.x + dx, y: origin.y + dy }, side, pad, id);
            dx = p.x - origin.x; dy = p.y - origin.y;
          }
          for (const { id, origin } of members) Object.assign(record(id, name), { x: origin.x + dx, y: origin.y + dy });
        },
        cancel() {
          const edited = getScheme(false, name);
          for (const { id, old } of members) {
            if (old) edited.controls[id] = old;
            else if (edited.controls) delete edited.controls[id];
          }
        },
      };
    }
    if (typeof window !== "undefined") window.addEventListener?.("blur", cancelDrag);
    if (typeof document !== "undefined" && document.addEventListener) {
      document.addEventListener("pointerdown", onPointerDown, true);
      document.addEventListener("pointermove", onPointerMove, true);
      document.addEventListener("pointerup", onPointerUp, true);
      document.addEventListener("pointercancel", cancelDrag, true);
      document.addEventListener("lostpointercapture", cancelDrag, true);
      document.addEventListener("click", e => {
        if (!visible) return;
        const id = e.target.closest?.(".touchbtn")?.id;
        if (!labels[id]) return;
        e.preventDefault(); e.stopImmediatePropagation();
        // Keyboard / assistive activation selects; a pointer's tap or drag was handled on release.
        if (e.detail === 0) pick(id, true);
      }, true);
      // Edit mode hides SETTINGS and PAUSED itself and ends on DONE or Escape.
      // What still ends it: ANY of them being opened by someone else (the pause
      // button, a key, QUIT), because a capture-phase drag left live would slide
      // the dock under the thumb on every throttle/steer press in the race.
      const watched = [$("pmsettings"), $("pausemenu")].filter(Boolean);
      if (watched.length && typeof MutationObserver !== "undefined") {
        const mo = new MutationObserver(() => {
          // Async: by the time this runs our own hide has settled (both hidden), so
          // "something is visible" can only mean someone else opened it.
          if (visible && watched.some((e) => !e.hidden)) close(false, false);
        });
        for (const e of watched) mo.observe(e, { attributes: true, attributeFilter: ["hidden"] });
      }

      document.addEventListener("keydown", (e) => {
        if (!visible || e.defaultPrevented) return;
        if (e.key === "Escape") {
          e.preventDefault(); e.stopPropagation(); close(false);
          return;
        }
        const el = e.target?.closest?.(".touchbtn");
        if (!labels[el?.id]) return;
        const directions = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1] };
        const dir = directions[e.key];
        if (!dir && e.key !== " " && e.key !== "Enter") return;
        e.preventDefault(); e.stopImmediatePropagation();
        pick(el.id, true);
        if (!dir) return;
        const d = docks(), side = d.L?.contains(el) ? "L" : "R";
        const pad = measurePad(d), current = record(el.id);
        const position = boundedControlXY(current, side, pad, el.id, true), step = e.shiftKey ? 16 : 2;
        position.x += dir[0] * inboard(side) * step / pad.w;
        position.y += dir[1] * step / pad.h;
        Object.assign(current, boundedControlXY(position, side, pad, el.id));
        commitLayout();
      }, true);
    }
    return { show, paint: paintBar, cancelDrag, dragging: () => !!drag, remember, cancel: () => restore(initial),
      shapeChanged: () => getShape() !== initial.shape, layoutChanged: () => !equal(readLayout(), initial.layout) };
  }
  return Object.freeze({ create });
})();
Object.freeze(DockToolbar);
