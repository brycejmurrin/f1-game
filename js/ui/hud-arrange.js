"use strict";
/* Live race HUD arrangement. See docs/notes/SCREEN-LOOKS-STORAGE.md. */
const HudArrange = (() => {
  const STEP = 10;     // toolbar − / + size step, %
  const MIN_SIZE = 5;  // the − step never takes a piece below this %: below it a piece can vanish and only RESET recovers
  const TOUCH_CARRIED = ["ot", "aero", "bb"];
  const MIN_CLASH = 3; // px of overlap on BOTH axes before a pair is a clash (touching is not)
  const FIT_GAP = 6;
  const PEDALS = ["#btn-brake", "#btn-throttle"];   // the toolbar never parks on these while a slot clears them
  const CONTROL_REFERENCES = [
    ["#pedals", "Brake / Gas edge", ["#btn-brake", "#btn-throttle"]],
    ["#steering", "Steering edge", ["#btn-steer-left", "#btn-steer-right"]],
    ["#race-menu", "Pause / Camera edge", ["#pausebtn", "#btn-cam"]],
  ];
  const SAMPLES = [["all", "All together"], ["timing", "Long timings"], ["service", "Pit and damage"], ["alerts", "Limits and flags"],
    ["mirror-open", "Mirror open"], ["mirror-chip", "Mirror collapsed"]];
  const FIT_GROUPS = [["left", ["flag", "announce", "rel"]], ["top", ["gaps"]],
    ["right", ["sectors", "limits"]], ["right", ["tyre", "damage"]]];
  const T = 44;        // every toolbar control's touch target, CSS px — fixed chrome, never scaled (#5198)
  const BAR_H = T + 2 * 2 + 2 * 2;   // the one-row strip: 44 px controls + 2 px padding + 2 px border, each side = 52
  const finite = (value, fallback) => Number.isFinite(value) ? value : fallback;
  const REFERENCE_ACTIONS = [
    ["left", "Align left"], ["right", "Align right"], ["top", "Align top"], ["bottom", "Align bottom"],
    ["above", "Place above"], ["below", "Place below"], ["left-of", "Place left of"], ["right-of", "Place right of"],
    ["center-x", "Center horizontally"], ["center-y", "Center vertically"], ["width", "Match width"], ["height", "Match height"],
  ];

  /** Pure: offsets {x, y} (share of the screen, %) after a drag of (dx, dy) screen px on a W x H screen. */
  function dragTo(orig, dx, dy, W, H) {
    const x = finite(orig && orig.x, 0), y = finite(orig && orig.y, 0);
    return { x: finite(x + (dx / Math.max(1, W)) * 100, x), y: finite(y + (dy / Math.max(1, H)) * 100, y) };
  }
  // Same viewport HudLayout.fit uses: CSS spends the percent as 1vw / 1svh, not inner*.
  function layoutWH() {
    const r = typeof document !== "undefined" && document.documentElement, w = r && r.clientWidth, h = r && r.clientHeight;
    return [w > 0 ? w : window.innerWidth, h > 0 ? h : window.innerHeight];
  }
  /** Pure: a positive finite size after a pinch, without visual bounds. */
  function pinchTo(s0, d0, d1) {
    if (!(d0 > 0) || !(d1 > 0)) return s0;
    const next = s0 * (d1 / d0);
    return Number.isFinite(next) && next > 0 ? next : s0;
  }
  function referenceEdit(action, orig, from, to, W, H) {
    switch (action) {
      case "left": return dragTo(orig, to.left - from.left, 0, W, H);
      case "right": return dragTo(orig, to.right - from.right, 0, W, H);
      case "top": return dragTo(orig, 0, to.top - from.top, W, H);
      case "bottom": return dragTo(orig, 0, to.bottom - from.bottom, W, H);
      case "above": return dragTo(orig, 0, to.top - from.bottom - FIT_GAP, W, H);
      case "below": return dragTo(orig, 0, to.bottom - from.top + FIT_GAP, W, H);
      case "left-of": return dragTo(orig, to.left - from.right - FIT_GAP, 0, W, H);
      case "right-of": return dragTo(orig, to.right - from.left + FIT_GAP, 0, W, H);
      case "center-x": return dragTo(orig, (to.left + to.right - from.left - from.right) / 2, 0, W, H);
      case "center-y": return dragTo(orig, 0, (to.top + to.bottom - from.top - from.bottom) / 2, W, H);
      case "width": return { s: pinchTo(orig.s, from.width, to.width) };
      case "height": return { s: pinchTo(orig.s, from.height, to.height) };
      default: return {};
    }
  }
  // Layout pieces and individual toggles share HudLayout's mapping. The
  // tower remains a group, while race messages and flags are event-driven.
  /** Pure: s (%) stepped by `dir` (±1) on the toolbar's step. */
  const stepSize = (s, dir) => {
    const next = dir < 0 ? Math.max(Math.min(s, MIN_SIZE), s <= STEP ? s / 2 : s - STEP) : s + dir * STEP;
    return Number.isFinite(next) && next > 0 ? next : s;
  };
  /** Pure: the painted size (%) of a widget stored at `s` under CSS zoom `z` (#5256): `--hl-s` is a `scale`, the band
   *  zoom (fit-capped, or raw HUD SIZE once adopted) multiplies it, so the stored 63.76 at HUD 155 % reads 98.99 %. */
  const paintedSize = (s, z) => Number((s * (z > 0 && Number.isFinite(z) ? z : 1)).toPrecision(4));   // 4 digits, as the stored readout had; a tiny size stays > 0
  /** Pure: every pair of rects [{id, l, t, r, b}] that overlap by more than `min` px on both axes.
   *  Pairs are [a.id, b.id] in input order; a pair where neither id starts with "#" is two HUD pieces. */
  function clashes(rects, min) {
    const m = min == null ? MIN_CLASH : min, out = [];
    for (let i = 0; i < rects.length; i++) {
      const a = rects[i];
      if (!a || !(a.r > a.l) || !(a.b > a.t)) continue;
      for (let j = i + 1; j < rects.length; j++) {
        const b = rects[j];
        if (!b || !(b.r > b.l) || !(b.b > b.t)) continue;
        const ox = Dom.overlapLength(a.l, a.r, b.l, b.r), oy = Dom.overlapLength(a.t, a.b, b.t, b.b);
        if (ox > m && oy > m) out.push([a.id, b.id]);
      }
    }
    return out;
  }
  /** #14014: ids of rects {id,l,t,r,b} with a painted area but none of it inside bounds b (the safe rect).
   *  A partly visible piece is never listed: placement stays unrestricted, this only offers a recovery. */
  const offScreen = (rects, b) => rects.filter(x => x.r > x.l && x.b > x.t
    && !(Math.min(x.r, b.right) > Math.max(x.l, b.left) && Math.min(x.b, b.bottom) > Math.max(x.t, b.top))).map(x => x.id);
  /** Pure: the Issues audit — clashes among rects whose piece shows in the race. `valueOf(id)` is its visibility
   *  value; an "off" piece is only an Arrange preview (shipped phone SPEED / GEAR / STRATEGY / INPUTS, #11129). */
  const auditPairs = (rects, valueOf, min) => clashes(rects.filter(r => valueOf(r.id) !== "off"), min);

  function fits(rect, zone, obstacles, gap = FIT_GAP) {
    return rect.l >= zone.l && rect.r <= zone.r && rect.t >= zone.t && rect.b <= zone.b && obstacles.every(o =>
      rect.r + gap <= o.l || rect.l >= o.r + gap || rect.b + gap <= o.t || rect.t >= o.b + gap);
  }

  // Transforms round to subpixels. Allow 1 px of rounding and keep a 5 px gutter.
  function fitsPainted(rect, zone, obstacles) {
    return fits(rect, { l: zone.l - 1, t: zone.t - 1, r: zone.r + 1, b: zone.b + 1 }, obstacles, FIT_GAP - 1);
  }

  function envelope(rects) {
    return { l: Math.min(...rects.map(r => r.l)), t: Math.min(...rects.map(r => r.t)),
      r: Math.max(...rects.map(r => r.r)), b: Math.max(...rects.map(r => r.b)) };
  }

  /** Fit a measured footprint along the requested edge, with extra columns inward on the right. */
  function fitBox(width, height, zone, obstacles, alignRight) {
    if (!(width > 0 && height > 0)) return null;
    const rows = [...new Set([zone.t, ...obstacles.map(o => o.b + FIT_GAP)])].sort((a, b) => a - b);
    const cols = alignRight
      ? [...new Set([zone.r, ...obstacles.map(o => o.l - FIT_GAP)])].sort((a, b) => b - a).map(r => r - width)
      : [zone.l];
    for (const l of cols) for (const t of rows) {
      const rect = { l, t, r: l + width, b: t + height };
      if (fits(rect, zone, obstacles)) return rect;
    }
    return null;
  }

  /** Pure: where the w x h toolbar docks inside `bounds` ({left, top, right, bottom}, the safe box) given the
   *  painted rects [{id, l, t, r, b}] and the selected id. Six EDGE slots only (top / bottom x centre / left /
   *  right): the old middle slot sat over the car and, for one rectangle, can never cover less of it than an edge.
   *  Ranked, in order: the least BRAKE / GAS covered (the pedals the layout is judged against, #11129); the least
   *  area of the SELECTED widget covered (the player is judging it, #5198); the least other HUD covered; the far
   *  side from the selected widget. Returns {l, t}. */
  function barSlot(bounds, w, h, rects, sel) {
    const W = bounds.right - bounds.left;
    const cx = bounds.left + (W - w) / 2, top = bounds.top, bottom = bounds.bottom - h;
    const slots = [
      { l: cx, t: top }, { l: cx, t: bottom },
      { l: bounds.left, t: top }, { l: bounds.right - w, t: top },
      { l: bounds.left, t: bottom }, { l: bounds.right - w, t: bottom },
    ];
    const list = Array.isArray(rects) ? rects : [];
    const own = list.find((r) => r && r.id === sel) || null;
    const area = (q, r) => Math.max(0, Math.min(q.l + w, r.r) - Math.max(q.l, r.l)) * Math.max(0, Math.min(q.t + h, r.b) - Math.max(q.t, r.t));
    let best = slots[0], bestKey = null;
    for (const q of slots) {
      let other = 0, pedal = 0;
      for (const r of list) if (r && r !== own) { const a = area(q, r); other += a; if (PEDALS.includes(r.id)) pedal += a; }
      const near = own ? -Math.hypot(q.l + w / 2 - (own.l + own.r) / 2, q.t + h / 2 - (own.t + own.b) / 2) : 0;
      const key = [pedal, own ? area(q, own) : 0, other, near];
      let better = !bestKey;
      for (let i = 0; !better && i < key.length; i++) { if (key[i] !== bestKey[i]) { better = key[i] < bestKey[i]; break; } }
      if (better) { best = q; bestKey = key; }
    }
    return { l: best.l, t: best.t };
  }

  function create(G, { previewControls, switchToButtons, close } = {}) {
    if (typeof document === "undefined" || typeof HudLayout === "undefined" || !HudLayout.ELEMENTS) return null;
    Log.info("ui", "HudArrange.create");
    const { $ } = G;   // game.js's literal-id lookup (no dynamic getElementById here: tree ratchet)
    const ELEMENTS = HudLayout.ELEMENTS;   // [id, label, selector, origin]
    let editing = false, draftOpen = false;
    const requestClose = (accept, restore = true) => close ? close(accept, restore) : setEditing(false, restore, accept);
    let drag = null;       // { id, pid, startX, startY, orig }
    let pinch = null;      // { id, pid, d0, s0 } — the second pointer
    const pointers = new Map();   // pointerId -> {x, y}
    let selected = null;   // the id last touched; the toolbar's − / + / RESET act on it
    let raf = 0, reflow = 0, pending = null, context = null, opener = null;
    let shown = null;      // dialogs WE hid: { settings, pause }
    let preview = null;    // title-screen HUD shell visibility, never saved as a preference
    let revealed = [];     // [{ el, hidden, text:[{el, text}] }] pieces we unhid with sample content
    let move, bar = null, nameEl = null, hintEl = null, scope, picker = null, visibilityRow = null, showInPick = null, notch, switchButton;
    let focusGeneration = 0;
    let expanded = false, coarse = false, metricPicker, metric = "s", valueField, stepPick, typeSize, typing = false;
    const metricUnits = {width: "vw", minHeight: "vh", textSize: "%"};
    /* The metric a non-card panel reads is always Scale; the card choice itself survives a non-card round trip. */
    const activeMetric = () => HudLayout.cardSizing?.(selected) ? metric : "s";
    const history = [], sections = {};
    let editSide = "off", initial = {}, bankMirrors = {}, visibilityDraft = {}, panelDraft = {}, undo, edgeToggle;
    let toolPanel, sectionPicker, toolSection = "place", referencePick, referenceAction, applyAlignment, referenceChoices = [];
    let locks = {}, lockButton, previewButton, endPreview, sampleUndo = [], sample = "", samplePicker;
    let guide = "idle", issues = [], issuePicker, issueButton, issueKey = "", issueFit;
    let comparedEdges = {};
    let offer = null, offering = false;   // #14014: "N HUD items are off screen", offered on open only
    let phonePreset, useShared, copyNotch, copyFormat, resetHud, parked = {}, parkButton, restoreParked, drivingView, reserveSpace;
    const oppositeSide = () => editSide === "left" ? "right" : "left";
    const sideLabel = side => side === "off" ? "Shared" : "Notch " + side;
    const geometryButtons = [];
    function visibility(id) {
      const state = HudLayout.visibility(id);
      return state && visibilityDraft[id] ? { ...state, value: visibilityDraft[id] } : state;
    }
    // Show in rides the visibility draft under "mode:<id>" so undo, DONE and CANCEL treat it the same way.
    const showInOf = id => visibilityDraft["mode:" + id] || (hasEls() && HudElements.showIn?.(id)) || null;
    const layoutSnapshot = (side = undefined) => HudLayout.arrangeSnapshot(context.set, context.profile, side);
    const locked = id => !!locks[editSide]?.includes(id);
    const snapshot = () => ({ layout: layoutSnapshot(), side: editSide, choices: {...visibilityDraft}, panels: panelDraft,
      locks: { ...locks }, parked, bankMirrors, colors: HudLayout.colors?.snapshot() });
    function selectIsland(side) {
      editSide = notch.value = side;
      notch.setAttribute("data-notch-guide", side);
      document.body.setAttribute("data-hud-edit-island", side);
      if (!Object.hasOwn(initial, side)) initial[side] = layoutSnapshot();
    }
    function changedOnAnotherSide() {
      return Object.entries(initial).some(([side, before]) => side !== editSide
        && JSON.stringify(before) !== JSON.stringify(layoutSnapshot(side === "off" ? "" : side)));
    }
    function remember() {
      const snap = snapshot(), last = history[history.length - 1];
      if (last && JSON.stringify(last) === JSON.stringify(snap)) return false;
      if (history.length >= 64) history.shift();
      history.push(snap);
      return true;
    }
    /* An edit that changed nothing (a − at the size floor, a nudge into the same place) leaves no undo entry. */
    function dropIfUnchanged() {
      const last = history[history.length - 1];
      if (last && JSON.stringify(last) === JSON.stringify(snapshot())) history.pop();
    }
    function undoEdit() {
      if (!history.length) return;
      pending = null; paint(); drag = null; pinch = null; pointers.clear();
      const previous = history.pop();
      selectIsland(previous.side);
      HudLayout.restoreSnapshot(context.set, context.profile, previous.layout);
      visibilityDraft = previous.choices;
      setPanelDraft(previous.panels);
      locks = previous.locks;
      parked = previous.parked;
      bankMirrors = previous.bankMirrors;
      HudLayout.colors?.preview(previous.colors);
      if (colorPart) paintColor();
      ghosts(); after();
    }
    let lookTarget, colorElement, colorPart, colorInput, colorReset, colorGroup, colorToggle, pickingRef = false, pickReferenceButton;
    const lookId = () => lookTarget?.value || selected;
    const raceButtonSelectors = { camera: "#btn-cam", pause: "#pausebtn" };
    const lookLabel = id => id === "camera" ? "Camera button" : id === "pause" ? "Pause button" : labelOf(id);
    function paintColor() {
      const value = HudLayout.colors.read()[colorPart.value];
      colorInput.value = value || "#ffffff";
      colorInput.title = value ? "Custom colour " + value : "Using the default colour";
      colorInput.setAttribute("aria-label", value ? "Custom colour for the selected part" : "Choose colour. The selected part uses its default colour.");
      colorReset.disabled = !value;
    }
    function selectColors() {
      const target = lookId();
      if (!colorPart || target === colorElement) return;
      colorElement = target;
      colorPart.textContent = "";
      for (const part of HudLayout.colors.options(target)) appendOption(colorPart, part.id, part.label);
      paintColor();
    }
    function panelContrast(fix) {
      const target = lookId(), button = raceButtonSelectors[target];
      const panel = button ? document.querySelector(button) : elOf(target);
      const colors = HudLayout.colors, options = colors.options(target);
      const ink = options.find(part => part.id === target + "-text");
      const fill = options.find(part => part.id === target + "-fill");
      if (!panel || !ink || !fill) return after("This element uses its own text or frame colours.");
      const query = selector => button ? panel : [...document.querySelectorAll(selector)].find(node => node.getClientRects().length) || panel;
      function rgba(value, fallback) {
        if (!value) return fallback;
        if (value.startsWith("color(srgb ")) {
          const [r, g, b, a = 1] = value.match(/[\d.]+/g).map(Number);
          return [r * 255, g * 255, b * 255, a];
        }
        if (!/^rgba?\(/.test(value)) return fallback;
        const [r, g, b, a = 1] = value.match(/[\d.]+/g).map(Number);
        return [r, g, b, a];
      }
      const plate = rgba(getComputedStyle(query(fill.selector)).backgroundColor, [0, 0, 0, 0]);
      const text = rgba(getComputedStyle(query(ink.selector)).color, [255, 255, 255, 1]);
      const blend = ([r, g, b, a], backing) => [r, g, b].map((v, i) => v * a + backing[i] * (1 - a));
      const luminance = rgb => rgb.reduce((sum, value, i) => {
        const srgb = value / 255;
        return sum + [.2126, .7152, .0722][i] * (srgb <= .04045 ? srgb / 12.92 : ((srgb + .055) / 1.055) ** 2.4);
      }, 0);
      const ratios = [20, 135, 235].map(bg => {
        const background = blend(plate, [bg, bg, bg]), y = luminance(background), contrast = luminance(blend(text, background));
        return (Math.max(y, contrast) + .05) / (Math.min(y, contrast) + .05);
      });
      if (fix && Math.min(...ratios) < 4.5) {
        remember(); colors.save(fill.id, "#16181c"); colors.save(ink.id, "#f8fafc"); paintColor();
        after("A high-contrast background and text are staged for " + lookLabel(target) + ".");
      } else after("Contrast on dark, middle and bright backgrounds " + ratios.map(value => value.toFixed(1)).join(" / ") + " · Text target 4.5");
    }
    let panelPicker, panelElement, panelView;
    function setPanelDraft(draft) {
      panelDraft = draft;
      HudLayout.colors?.panels?.preview(draft);
    }
    function paintPanelPicker() {
      if (!panelPicker) return;
      const target = lookId(), panels = HudLayout.colors.panels, view = panels.view();
      if (target !== panelElement || view !== panelView) {
        panelElement = target;
        panelView = view;
        const options = panels.choices(target);
        panelPicker.hidden = !options.length;
        panelPicker.textContent = "";
        if (options.length) {
          appendOption(panelPicker, "auto", "Format: Auto");
          if (panels.followsView(target)) appendOption(panelPicker, "view-default", "Format: Follow driving view");
          for (const [id, label] of options) appendOption(panelPicker, id, "Format: " + label);
        }
      }
      if (!panelPicker.hidden) panelPicker.value = panels.value(target);
    }

    const hasEls = () => typeof HudElements !== "undefined" && HudElements && typeof HudElements.isOn === "function";

    const elOf = (id) => { const row = ELEMENTS.find((e) => e[0] === id); return row ? document.querySelector(row[2]) : null; };
    const labelOf = (id) => { const row = ELEMENTS.find((e) => e[0] === id); return row ? row[1] : id; };
    function controlReference(id, rects) {
      const entry = CONTROL_REFERENCES.find(row => row[0] === id);
      const boxes = entry && rects.filter(r => entry[2].includes(r.id));
      if (!boxes?.length) return null;
      const { l, t, r, b } = envelope(boxes);
      return { left: l, top: t, right: r, bottom: b, width: r - l, height: b - t };
    }
    const visible = (el) => { if (!el || el.hidden) return false; const r = el.getBoundingClientRect(); return !!(r.width && r.height); };
    const idAt = (t) => {
      if (!t || !t.closest) return null;
      for (const [id, , sel] of ELEMENTS) { const el = t.closest(sel); if (el) return id; }
      return null;
    };

    // Fixed chrome stays at 44px even when the HUD is zoomed.
    const ctl = "box-sizing:border-box;flex:none;height:" + T + "px;min-height:" + T + "px;max-height:" + T + "px;margin:0;" +
      "font:inherit;font-weight:700;";
    const selectCss = ctl + "-webkit-appearance:none;appearance:none;padding:0 20px 0 8px;line-height:normal;font-size:16px;" +
      "overflow:hidden;text-overflow:ellipsis;white-space:nowrap;background-color:var(--bg,#111);" +
      "background-image:linear-gradient(45deg,transparent 50%,currentColor 50%),linear-gradient(135deg,currentColor 50%,transparent 50%);" +
      "background-position:right 11px center,right 6px center;background-size:5px 5px;background-repeat:no-repeat;";
    function ensureBar() {
      if (bar || !document.body || !document.body.appendChild) return;
      bar = document.createElement("div");
      bar.id = "hud-arrange-bar";
      bar.setAttribute("role", "toolbar");
      bar.setAttribute("aria-label", "Arrange HUD");
      bar.setAttribute("data-esc-close", "hud-arrange-cancel");
      const mk = (txt, aria, fn, id) => {
        const b = document.createElement("button");
        b.type = "button"; b.textContent = txt; b.id = id;
        b.setAttribute("aria-label", aria);
        b.style.cssText = ctl + "min-width:" + T + "px;padding:0 8px;white-space:nowrap;";
        b.onclick = fn;
        return b;
      };
      const row = (parent, id, label) => {
        const el = document.createElement("div");
        el.id = id;
        if (label) {
          el.setAttribute("role", "group");
          el.setAttribute("aria-label", label);
        }
        el.style.cssText = "display:flex;flex-wrap:wrap;align-items:center;gap:4px;";
        parent.appendChild(el);
        return el;
      };
      scope = document.createElement("span");
      scope.className = "arrange-scope";
      bar.appendChild(scope);
      const header = row(bar, "hud-arrange-header");
      nameEl = document.createElement("output");
      nameEl.id = "hud-arrange-name";
      nameEl.setAttribute("aria-label", "Selected element size");
      nameEl.setAttribute("aria-live", "off");   // <output> is an implicit live region; it is rewritten every gesture frame
      nameEl.style.cssText = "flex:none;font-weight:800;flex-basis:64px;text-align:center;line-height:1;overflow-wrap:anywhere;";
      hintEl = document.createElement("span");
      hintEl.id = "hud-arrange-hint";
      hintEl.setAttribute("aria-live", "polite");
      // Give context its own line so a long status cannot squeeze the controls.
      hintEl.style.cssText = "color:var(--dim,#bbb);font-size:12px;line-height:1.25;padding:1px 4px;" +
        "white-space:normal;overflow-wrap:anywhere;";   // no inline display: [hidden] must still win
      picker = document.createElement("select");
      picker.id = "hud-arrange-element";
      picker.setAttribute("aria-label", "HUD element; use arrow keys on Tools to position");
      picker.setAttribute("data-arrows", "own");
      picker.style.cssText = selectCss + "width:152px;max-width:100%;";
      picker.onchange = () => { flush(); selected = picker.value; after(); };
      header.appendChild(picker);
      move = mk("Tools", "Layout tools", () => {
        expanded = !expanded;
        after();
      }, "hud-arrange-move");
      move.setAttribute("data-arrows", "own");
      move.setAttribute("aria-controls", "hud-arrange-tools");
      notch = document.createElement("select");
      notch.id = "hud-arrange-notch-guide";
      notch.setAttribute("aria-label", "Layout to edit");
      notch.setAttribute("data-arrows", "own");
      notch.style.cssText = selectCss;
      for (const side of ["off", "left", "right"]) {
        const option = document.createElement("option");
        option.value = side; option.textContent = sideLabel(side);
        notch.appendChild(option);
      }
      notch.onchange = () => {
        flush(); drag = null; pinch = null; pointers.clear();
        selectIsland(notch.value);
        HudLayout.apply?.();
        ghosts();
        after();
      };
      header.appendChild(notch);
      header.appendChild(move);
      issueButton = mk("Issues", "Review HUD overlaps", () => {
        expanded = true; toolSection = "fit"; after(); issuePicker.focus?.();
      }, "hud-arrange-issues");
      header.appendChild(issueButton);
      previewButton = mk("Preview", "Preview race samples for expanded HUD panels", () => {
        setExpandedPreview(true);
        expanded = false;
        after();
        endPreview.focus();
      }, "hud-arrange-expanded-preview");
      header.appendChild(previewButton);
      endPreview = mk("End preview", "End preview of sample HUD panels", () => {
        setExpandedPreview(false);
        after();
        move.focus();
      }, "hud-arrange-end-preview");
      header.appendChild(endPreview);
      if (switchToButtons) {
        switchButton = mk("Controls", "Arrange touch controls", async () => {
          const generation = focusGeneration;
          const active = () => editing && generation === focusGeneration;
          switchButton.disabled = true;
          const switched = await switchToButtons(() => ({ side: notch.value, opener }), active);
          switchButton.disabled = false;
          if (!switched && active()) {
            after("Could not open touch controls. Tap Controls to retry.");
            switchButton.focus?.();
          }
        }, "hud-arrange-switch");
        Dom.paintPressed(switchButton, false);
        header.appendChild(switchButton);
      }
      // #14014: a short chip in the header row, before Cancel/Apply, so it adds no row (closed bar < 80 px, open Tools
      // ≤ 140 px) and Apply stays the last Tab stop; the full sentence is its accessible name.
      offer = mk("", "", () => bringAllIntoView(offScreenIds()), "hud-arrange-offscreen");
      offer.hidden = true;
      header.appendChild(offer);
      header.appendChild(mk("Cancel", "Cancel arrangement edits", () => requestClose(false), "hud-arrange-cancel"));
      const apply = mk("Apply", "Apply arrangement edits", () => requestClose(true), "hud-arrange-done");
      header.appendChild(apply);

      toolPanel = document.createElement("div");
      toolPanel.id = "hud-arrange-tools";
      toolPanel.className = "pane";

      bar.appendChild(toolPanel);
      sectionPicker = document.createElement("select");
      sectionPicker.id = "hud-arrange-section";
      sectionPicker.setAttribute("aria-label", "HUD arrange tool");
      sectionPicker.setAttribute("data-arrows", "own");
      sectionPicker.style.cssText = selectCss;
      toolPanel.appendChild(sectionPicker);
      for (const [key, label, id] of [
        ["place", "Move & size", "place"], ["align", "Align", "reference"], ["look", "Appearance", "look"],
        ["fit", "Fit & recover", "fit"], ["presets", "Layouts", "preset"],
      ]) {
        const option = document.createElement("option");
        option.value = key; option.textContent = label;
        sectionPicker.appendChild(option);
        const panel = document.createElement("div");
        panel.id = "hud-arrange-" + id + "-tools-panel";
        panel.setAttribute("role", "group");
        panel.setAttribute("aria-label", label);
        toolPanel.appendChild(panel);
        sections[key] = { option, panel };
      }
      sectionPicker.onchange = () => { toolSection = sectionPicker.value; after(); };
      undo = mk("Undo", "Undo last HUD edit", undoEdit, "hud-arrange-undo");
      toolPanel.appendChild(undo);

      const position = row(sections.place.panel, "hud-arrange-position", "Move selected HUD element");
      for (const [label, arrow, x, y] of [["Left", "←", -1, 0], ["Right", "→", 1, 0], ["Up", "↑", 0, -1], ["Down", "↓", 0, 1]]) {
        const button = mk(arrow, "Move " + label.toLowerCase() + " " + arrow, () => nudge(x, y, coarse ? 5 : 1), "hud-arrange-" + label.toLowerCase());
        geometryButtons.push(button);
        position.appendChild(button);
      }
      const step = mk("Fine", "Toggle fine or coarse movement", () => {
        coarse = !coarse;
        step.textContent = coarse ? "Coarse" : "Fine";
        Dom.paintPressed(step, coarse);
      }, "hud-arrange-step");
      Dom.paintPressed(step, false);
      position.appendChild(step);
      const measure = row(sections.place.panel, "hud-arrange-measure", "Resize selected HUD element");

      const smaller = mk("−", "Smaller", () => size(-1), "hud-arrange-smaller"), larger = mk("+", "Larger", () => size(1), "hud-arrange-larger");
      metricPicker = document.createElement("select");
      metricPicker.id = "hud-arrange-metric";
      metricPicker.setAttribute("aria-label", "HUD panel adjustment");
      metricPicker.setAttribute("data-arrows", "own");
      metricPicker.style.cssText = selectCss;
      for (const [value, label] of [["s", "Scale"], ["width", "Width"], ["minHeight", "Min height"], ["textSize", "Text size"]]) {
        const option = document.createElement("option");
        option.value = value;
        option.textContent = label;
        metricPicker.appendChild(option);
      }
      metricPicker.onchange = () => { metric = metricPicker.value; after(); };
      measure.appendChild(metricPicker);
      measure.appendChild(smaller);
      measure.appendChild(nameEl);
      measure.appendChild(larger);
      valueField = ArrangeNumber.field({ label: "Selected element size", units: ["%", "px"], placeholder: "",
        get: unit => selected ? metricValue(selected, activeMetric(), unit) : null, set: writeMetric });
      valueField.input.id = "hud-arrange-value"; valueField.unitEl.id = "hud-arrange-value-unit";
      valueField.input.style.cssText = ctl + "width:84px;padding:0 6px;font-size:16px;";
      valueField.unitEl.style.cssText = selectCss + "width:60px;";
      stepPick = document.createElement("select");
      stepPick.id = "hud-arrange-size-step";
      stepPick.setAttribute("aria-label", "Size step");
      stepPick.setAttribute("data-arrows", "own");
      stepPick.style.cssText = selectCss + "width:112px;";
      for (const [value, label] of ArrangeNumber.STEPS) appendOption(stepPick, value, label);
      // The typed size sits behind TYPE (#12178): open, the three fields wrapped the Tools row onto a third line, so the
      // toolbar covered the map on a landscape phone (852×393: 178 px tall, 8..186).
      typeSize = mk("Type", "Type a size", () => { typing = !typing; after(); if (typing) valueField.input.focus?.(); }, "hud-arrange-type-size");
      typeSize.setAttribute("aria-controls", "hud-arrange-value");
      measure.appendChild(typeSize);
      for (const control of [valueField.input, valueField.unitEl, stepPick]) measure.appendChild(control);
      const recover = mk("Bring into view", "Bring into view: move the selected element on screen without changing its size", bringIntoView, "hud-arrange-recover");
      recover.setAttribute("aria-describedby", "hud-arrange-hint");
      sections.fit.panel.appendChild(recover);
      const reset = mk("Reset", "Reset panel to the shipped layout", () => { if (selected && !locked(selected)) { flush(); remember(); HudLayout.resetEl(selected, context.set, context.profile, true); dropIfUnchanged(); after(); } }, "hud-arrange-reset");
      measure.appendChild(reset);
      geometryButtons.push(smaller, larger, recover, reset, valueField.input, typeSize);
      resetHud = mk("Reset HUD", "Reset HUD: restore this HUD profile and camera group", () => {
        flush();
        remember();
        const before = layoutSnapshot(), keep = locks[editSide] || [];
        HudLayout.resetSet(context.set, context.profile, true);
        if (keep.length) {
          const reset = { ...layoutSnapshot() };
          for (const id of keep) { if (before?.[id]) reset[id] = before[id]; else delete reset[id]; }
          HudLayout.restoreSnapshot(context.set, context.profile, reset);
        }
        dropIfUnchanged();
        after("Restored " + context.profile + " · " + context.set);
      }, "hud-arrange-reset-screen");
      sections.fit.panel.appendChild(resetHud);
      edgeToggle = mk("Edge space", "Edge space for the selected panel", () => {
        if (!selected || locked(selected)) return;
        flush(); remember();
        const edge = !current(selected).edge;
        HudLayout.set(selected, { edge }, context.set, context.profile, true);
        after(edge ? "Side insets allowed for this panel." : "This panel stays inside the side insets.");
      }, "hud-arrange-edge");
      sections.fit.panel.appendChild(edgeToggle);
      const appearance = row(sections.look.panel, "hud-arrange-appearance");
      if (HudLayout.colors?.panels) {
        lookTarget = document.createElement("select");
        lookTarget.id = "hud-arrange-look-target";
        lookTarget.setAttribute("aria-label", "Style target");
        lookTarget.setAttribute("data-arrows", "own");
        lookTarget.style.cssText = selectCss + "width:190px;max-width:100%;";
        appendOption(lookTarget, "", "Selected panel");
        const elements = document.createElement("optgroup");
        elements.label = "HUD elements";
        for (const [id, label] of ELEMENTS) appendOption(elements, id, label);
        lookTarget.appendChild(elements);
        const buttons = document.createElement("optgroup");
        buttons.label = "Race buttons";
        for (const id of Object.keys(raceButtonSelectors)) appendOption(buttons, id, lookLabel(id));
        lookTarget.appendChild(buttons);
        lookTarget.onchange = () => after();
        appearance.appendChild(lookTarget);
      }
      visibilityRow = document.createElement("label");
      // No visible "VISIBILITY" caption: the select names itself (aria-label) and paints SHOW / HIDE / AUTO.
      visibilityRow.style.cssText = "display:flex;flex:none;align-items:center;";
      const visibilityPick = document.createElement("select");
      visibilityPick.id = "hud-arrange-vis";
      visibilityPick.setAttribute("aria-label", "Selected element visibility");
      visibilityPick.setAttribute("data-arrows", "own");
      // Its hint line carries the reason the row is greyed (UI audit 2026-10-18).
      visibilityPick.setAttribute("aria-describedby", "hud-arrange-hint");
      visibilityPick.style.cssText = selectCss + "width:76px;";
      visibilityRow.appendChild(visibilityPick);
      SettingRow.wire(visibilityRow, { values: [], read: () => visibility(selected)?.value || "", write: (value) => {
        flush(); remember();
        if (value === HudLayout.visibility(selected)?.value) delete visibilityDraft[selected];
        else visibilityDraft[selected] = value;
        dropIfUnchanged(); ghosts(); after();
      } });
      appearance.appendChild(visibilityRow);
      if (hasEls() && HudElements.SHOW_IN) {
        showInPick = document.createElement("select");
        showInPick.id = "hud-arrange-show-in";
        showInPick.setAttribute("aria-label", "Show the selected element in these game modes");
        showInPick.setAttribute("data-arrows", "own");
        showInPick.style.cssText = selectCss + "width:150px;";
        for (const [key, label] of HudElements.SHOW_IN) appendOption(showInPick, key, label);
        showInPick.onchange = () => {
          flush(); remember();
          if (showInPick.value === HudElements.showIn(selected)) delete visibilityDraft["mode:" + selected];
          else visibilityDraft["mode:" + selected] = showInPick.value;
          dropIfUnchanged(); after();
        };
        appearance.appendChild(showInPick);
      }
      if (HudLayout.colors?.panels) {
        panelPicker = document.createElement("select");
        panelPicker.id = "hud-arrange-panel-layout";
        panelPicker.setAttribute("aria-label", "Panel layout");
        panelPicker.setAttribute("data-arrows", "own");
        panelPicker.style.cssText = selectCss + "width:200px;max-width:100%;";
        panelPicker.onchange = () => {
          remember();
          setPanelDraft({ ...panelDraft, [lookId()]: panelPicker.value });
          dropIfUnchanged(); after();
        };
        appearance.appendChild(panelPicker);
      }
      if (HudLayout.colors) {
        colorGroup = row(appearance, "hud-arrange-colors");
        colorGroup.style.display = "";
        colorGroup.hidden = true;
        colorToggle = mk("Colours", "Colours and contrast controls", () => {
          colorGroup.hidden = !colorGroup.hidden;
          colorToggle.setAttribute("aria-expanded", String(!colorGroup.hidden));
          after();
        }, "hud-arrange-color-tools");
        colorToggle.setAttribute("aria-controls", colorGroup.id);
        colorToggle.setAttribute("aria-expanded", "false");
        appearance.insertBefore(colorToggle, colorGroup);
        colorPart = document.createElement("select");
        colorPart.setAttribute("aria-label", "Part colour for the style target");
        colorPart.setAttribute("data-arrows", "own");
        colorPart.style.cssText = selectCss + "width:190px;max-width:100%;";
        colorPart.onchange = paintColor;
        colorInput = document.createElement("input");
        colorInput.type = "color";
        colorInput.setAttribute("aria-label", "Selected HUD colour");
        colorInput.style.cssText = ctl + "width:44px;background:none;";
        colorInput.onchange = () => { remember(); HudLayout.colors.save(colorPart.value, colorInput.value); dropIfUnchanged(); paintColor(); };
        colorReset = mk("Default colour", "Default colour: restore this colour", () => {
          remember();
          HudLayout.colors.save(colorPart.value, null);
          dropIfUnchanged(); paintColor();
        }, "hud-arrange-color-reset");
        for (const control of [colorPart, colorInput, colorReset,
          mk("Check contrast", "Check contrast over dark and bright backdrops", () => panelContrast(false), "hud-arrange-contrast"),
          mk("Fix contrast", "Fix contrast for this panel", () => panelContrast(true), "hud-arrange-contrast-fix")]) colorGroup.appendChild(control);
      }
      const alignment = row(sections.align.panel, "hud-arrange-alignment");
      const referenceSelect = (id, aria) => {
        const el = document.createElement("select");
        el.id = id;
        el.setAttribute("aria-label", aria);
        el.setAttribute("data-arrows", "own");
        el.style.cssText = selectCss + "width:174px;max-width:100%;";
        alignment.appendChild(el);
        return el;
      };
      referencePick = referenceSelect("hud-arrange-reference", "Reference HUD element or control edge");
      appendOption(referencePick, "", "Reference");
      referencePick.onchange = paintReferenceActions;
      pickReferenceButton = mk("Pick reference", "Pick reference by tapping another HUD panel", () => {
        pickingRef = !pickingRef; after(pickingRef ? "Tap a reference panel." : "Reference picking ended.");
      }, "hud-arrange-pick-reference");
      alignment.appendChild(pickReferenceButton);
      referenceAction = referenceSelect("hud-arrange-reference-action", "Align or match to reference");
      for (const [value, label] of [["", "Choose action"], ...REFERENCE_ACTIONS]) {
        appendOption(referenceAction, value, label);
      }
      referenceAction.onchange = paintReferenceActions;
      applyAlignment = mk("Preview align", "Preview alignment to the selected HUD reference", () => {
        if (!applyAlignment.disabled) applyReference(referenceAction.value, referencePick.value);
      }, "hud-arrange-apply-alignment");
      alignment.appendChild(applyAlignment);
      const fitting = row(sections.fit.panel, "hud-arrange-fit-actions");
      lockButton = mk("Lock panel", "Lock panel position and size for this edit", toggleLock, "hud-arrange-lock");
      const fitButton = mk("Fit panels", "Fit panels around my controls", fitAroundControls, "hud-arrange-fit");
      for (const control of [lockButton, fitButton]) fitting.appendChild(control);
      reserveSpace = mk("Reserve height", "Reserve height for the selected panel's expanded readings", reservePanelHeight, "hud-arrange-reserve-height");
      fitting.appendChild(reserveSpace);
      const fitSelect = (id, label, choices, change) => {
        const field = document.createElement("select");
        field.id = id;
        field.setAttribute("aria-label", label);
        field.setAttribute("data-arrows", "own");
        field.style.cssText = selectCss + "width:174px;max-width:100%;";
        for (const [value, name] of choices) appendOption(field, value, name);
        field.onchange = () => change(field.value);
        fitting.appendChild(field);
        return field;
      };
      samplePicker = fitSelect("hud-arrange-sample", "Sample readings", [["", "Live readings"], ...SAMPLES], value => {
        setExpandedPreview(!!value, value); after();
      });
      fitSelect("hud-arrange-cutout", "Cutout clearance preview", [["idle", "Idle island"], ["expanded", "Expanded island"],
        ["safe", "Browser safe area"]], value => {
        guide = value;
        document.documentElement.setAttribute?.("data-arrange-cutout-preview", guide);
        after();
      });
      fitting.appendChild(mk("Compare edges", "Compare edges across inspected notch layouts", () => {
        const [width] = layoutWH(), boxes = new Map(rectsNow().map(rect => [rect.id, rect]));
        const steering = boxes.get("#btn-steer-left"), brake = boxes.get("#btn-brake"), gas = boxes.get("#btn-throttle");
        const distance = value => Math.round(value) + " px";
        const edges = [steering && "steer " + distance(steering.l), brake && "brake " + distance(width - brake.r), gas && "gas " + distance(width - gas.r)];
        comparedEdges[editSide] = edges.filter(Boolean).join(", ");
        after(Object.entries(comparedEdges).filter(([, detail]) => detail).map(([side, detail]) => sideLabel(side) + " · " + detail).join(" | ") || "Show touch controls to compare their edges.");
      }, "hud-arrange-compare-edges"));
      issuePicker = fitSelect("hud-arrange-issue", "Overlap to inspect", [], value => { issueKey = value; after(); });
      issueFit = mk("Preview fit", "Preview fit for the selected overlap. Undo restores its prior position.", previewIssue, "hud-arrange-issue-fit");
      fitting.appendChild(issueFit);
      parkButton = mk("Park panel", "Park panel temporarily while arranging", () => {
        if (!selected || locked(selected)) return;
        remember();
        const ids = parked[editSide] || [];
        parked = { ...parked, [editSide]: ids.includes(selected) ? ids.filter(id => id !== selected) : [...ids, selected] };
        after();
      }, "hud-arrange-park");
      restoreParked = mk("Restore parked", "Restore temporarily parked panels on this side", () => {
        remember(); parked = { ...parked, [editSide]: [] }; after();
      }, "hud-arrange-restore-parked");
      fitting.appendChild(parkButton); fitting.appendChild(restoreParked);
      const presets = row(sections.presets.panel, "hud-arrange-presets");
      if (HudLayout.colors?.panels) {
        drivingView = document.createElement("select");
        drivingView.id = "hud-arrange-driving-view";
        drivingView.setAttribute("aria-label", "Driving view");
        drivingView.setAttribute("data-arrows", "own");
        drivingView.style.cssText = selectCss + "max-width:100%;";
        for (const [value, label] of [["custom", "Custom content"], ["race", "Race content"], ["trial", "Time Trial content"]]) appendOption(drivingView, value, label);
        drivingView.onchange = () => {
          remember(); setPanelDraft({ ...panelDraft, view: drivingView.value });
          after("Driving view staged. Panel overrides and positions are preserved.");
        };
        presets.appendChild(drivingView);
      }
      phonePreset = mk("Stage iPhone HUD preset", "Stage iPhone HUD preset for this bank. The preset is sized for iPhone 15 landscape.", applyPhoneHud, "hud-arrange-phone-preset");
      useShared = mk("Use Shared HUD", "Use Shared HUD", () => stageNotchLayout(true), "hud-arrange-use-shared");
      copyNotch = mk("", "", () => stageNotchLayout(false), "hud-arrange-copy-notch");
      copyFormat = mk("Copy panel size", "Copy panel size from the other notch layout", () => {
        const other = layoutSnapshot(oppositeSide())?.[selected];
        if (!other || locked(selected)) return;
        const { s, width = null, minHeight = null, textSize = null } = other;   // null clears (#11316)
        remember();
        dragOrig(selected);
        HudLayout.set(selected, { s, width, minHeight, textSize }, context.set, context.profile, true);
        dropIfUnchanged(); after(labelOf(selected) + " dimensions copied from " + sideLabel(oppositeSide()) + ".");
      }, "hud-arrange-copy-format");
      for (const button of [phonePreset, useShared, copyNotch, copyFormat]) presets.appendChild(button);
      bar.appendChild(hintEl);
      bar.hidden = true;
      document.body.appendChild(bar);
      if (typeof TopModal !== "undefined" && TopModal.wireLayer) TopModal.wireLayer(bar);
    }
    function appendOption(select, value, label) {
      const option = document.createElement("option");
      option.value = value;
      option.textContent = label;
      select.appendChild(option);
    }
    function paintReferences(rects) {
      if (!expanded || toolSection !== "align") return;
      const choices = rects.filter(({ id }) => id !== selected && id[0] !== "#").map(({ id }) => id);
      for (const [id] of CONTROL_REFERENCES) if (controlReference(id, rects)) choices.push(id);
      if (choices.length !== referenceChoices.length || choices.some((id, i) => id !== referenceChoices[i])) {
        const previous = referencePick.value;
        referencePick.textContent = "";
        appendOption(referencePick, "", "Reference");
        for (const id of choices) appendOption(referencePick, id, CONTROL_REFERENCES.find(row => row[0] === id)?.[1] || labelOf(id));
        referencePick.value = choices.includes(previous) ? previous : "";
        referenceChoices = choices;
      }
      referencePick.disabled = locked(selected) || !choices.length || !rects.some(({ id }) => id === selected);
      paintReferenceActions();
    }
    function paintReferenceActions() {
      referenceAction.disabled = referencePick.disabled || !referencePick.value;
      let valid = false;
      for (const option of referenceAction.children) {
        option.disabled = referencePick.value.startsWith("#") && (option.value === "width" || option.value === "height");
        if (option.value && option.value === referenceAction.value) {
          if (option.disabled) referenceAction.value = "";
          else valid = true;
        }
      }
      applyAlignment.disabled = referenceAction.disabled || !valid;
    }
    /* Dock the strip to an edge away from the selected widget (#5198); see barSlot. */
    function placeBar(rects) {
      if (!bar) return;
      const bounds = HudLayout.screenBounds(...layoutWH(), 8);
      const W = Math.max(0, bounds.right - bounds.left), H = Math.max(0, bounds.bottom - bounds.top);
      bar.style.maxWidth = W + "px"; bar.style.maxHeight = H + "px";
      // Each group can wrap on a narrow viewport. Keep expanded width stable while switching tools.
      bar.style.width = expanded ? "min(100%, 780px)" : "max-content";
      const size = bar.getBoundingClientRect();
      const slot = barSlot(bounds, size.width, size.height, rects, selected);
      for (const k of ["top", "bottom", "left", "right"]) bar.style.removeProperty(k);
      bar.style.transform = "none";
      bar.style.left = slot.l + "px"; bar.style.top = slot.t + "px";
    }
    function sizeLabel(id, size) {
      const relative = HudLayout.relativeSize(size, id, context.set, context.profile);
      const painted = paintedSize(size, elOf(id)?.currentCSSZoom);
      return relative === painted ? relative + "%" : relative + "% · " + painted + "% painted";
    }
    function paintBar(clash, message, rects) {
      if (!bar) return;
      if (lookTarget) lookTarget.children[0].textContent = selected ? "Selected: " + labelOf(selected) : "Selected panel";
      selectColors();
      paintPanelPicker();
      const cur = selected ? current(selected) : null;
      if (picker && selected) picker.value = selected;
      const card = HudLayout.cardSizing?.(selected);
      const m = card ? metric : "s";
      metricPicker.value = m;
      metricPicker.hidden = !card;
      let reading = "";
      if (cur && m === "s") reading = sizeLabel(selected, cur.s);
      else if (cur && cur[m] != null) reading = cur[m] + metricUnits[m];
      else if (cur) reading = m === "textSize" ? "100%" : "Auto";
      nameEl.textContent = reading;
      nameEl.hidden = !cur;
      valueField.input.hidden = valueField.unitEl.hidden = stepPick.hidden = !cur || !typing;
      typeSize.hidden = !cur;
      typeSize.setAttribute("aria-expanded", String(typing));
      valueField.paint();
      undo.disabled = !history.length;
      undo.setAttribute("aria-label", history.length ? "Undo edit in " + sideLabel(history.at(-1).side) : "Undo last HUD edit");
      const vis = selected && visibility(selected);
      const off = vis && vis.value === "off";
      const overlaps = clash?.length ? "Overlap (" + clash.length + ") · " + clash.slice(0, 2).map(p => p.map(issueLabel).join(" × ")).join(", ") : "";
      const status = message || (!overlaps && (off ? "hidden in the race \u00b7 SHOW brings it back"
        : vis && vis.value === "mixed" ? "some tower readouts are hidden"
        : selected && !vis ? "shown automatically with race events"
        : ""));
      const camera = { helmet: "Helmet", cockpit: "Cockpit", other: "Other cameras" }[context.set];
      const style = context.profile[0].toUpperCase() + context.profile.slice(1);
      const inherits = editSide !== "off" && !!layoutSnapshot()?._inherit;
      const bank = sideLabel(editSide) + (inherits ? " (follows Shared)" : "");
      const scopeText = [sampleUndo.length ? "Sample preview" : "HUD draft", bank, camera, style, editSide === "off" ? "Both orientations" : "Landscape"].join(" · ");
      if (scope.textContent !== scopeText) scope.textContent = scopeText;
      hintEl.textContent = !expanded && message ? message : [SAMPLES.find(([key]) => key === sample)?.[1], status, overlaps].filter(Boolean).join(" · ");
      hintEl.hidden = !hintEl.textContent || (!expanded && !message);
      if (visibilityRow) {
        visibilityRow.hidden = lookId() !== selected;
        SettingRow.paint(visibilityRow, vis ? vis.value : "", vis ? vis.choices : []);
        SettingRow.disable(visibilityRow, !vis);
        visibilityRow.title = vis ? "" : "Shown automatically with race events";
      }
      if (showInPick) {
        const mode = selected && showInOf(selected);
        showInPick.hidden = !mode || lookId() !== selected;
        if (mode) { showInPick.value = mode; showInPick.setAttribute("aria-label", "Show " + labelOf(selected) + " in these game modes"); }
      }
      move.textContent = expanded ? "Close tools" : "Tools";
      move.setAttribute("aria-label", expanded ? "Close tools" : "Open layout tools. Arrow keys move the selected HUD element");
      move.setAttribute("aria-expanded", String(expanded));
      toolPanel.hidden = !expanded;
      phonePreset.hidden = !canApplyPhoneHud();
      useShared.hidden = !expanded || editSide === "off" || inherits;
      copyNotch.hidden = !expanded || editSide === "off" || !!layoutSnapshot(oppositeSide())?._inherit;
      useShared.textContent = "Use Shared for " + sideLabel(editSide);
      useShared.setAttribute("aria-label", useShared.textContent);
      copyNotch.textContent = "Copy " + sideLabel(oppositeSide()) + " to " + sideLabel(editSide);
      copyNotch.setAttribute("aria-label", copyNotch.textContent);
      copyFormat.hidden = copyNotch.hidden || !layoutSnapshot(oppositeSide())?.[selected];
      copyFormat.disabled = locked(selected);
      if (drivingView) drivingView.value = HudLayout.colors.panels.view();
      sections.presets.option.disabled = !drivingView && phonePreset.hidden && useShared.hidden && copyNotch.hidden;
      if (expanded && toolSection === "presets" && sections.presets.option.disabled) toolSection = "place";
      sectionPicker.value = toolSection;
      for (const [key, { panel }] of Object.entries(sections)) panel.hidden = toolSection !== key;
      Dom.paintPressed(pickReferenceButton, pickingRef && toolSection === "align");
      edgeToggle.disabled = !cur || locked(selected);
      Dom.paintPressed(edgeToggle, !!cur?.edge);
      for (const button of geometryButtons) button.disabled = edgeToggle.disabled;
      lockButton.disabled = !cur;
      Dom.paintPressed(lockButton, locked(selected));
      samplePicker.value = sample;
      resetHud.textContent = "Reset " + sideLabel(editSide) + " HUD";
      resetHud.setAttribute("aria-label", resetHud.textContent + " for " + context.set);
      const parkedOnSide = parked[editSide] || [];
      parkButton.disabled = !cur || locked(selected);
      reserveSpace.hidden = !card;
      reserveSpace.disabled = parkButton.disabled || parkedOnSide.includes(selected);
      parkButton.textContent = parkedOnSide.includes(selected) ? "Restore panel" : "Park panel";
      parkButton.setAttribute("aria-label", parkButton.textContent + " in Arrange");
      restoreParked.hidden = !parkedOnSide.length;
      restoreParked.textContent = "Restore parked (" + parkedOnSide.length + ")";
      restoreParked.setAttribute("aria-label", restoreParked.textContent + " panels on this side");
      paintIssues(clash || []);
      previewButton.hidden = !!sampleUndo.length;
      endPreview.hidden = !sampleUndo.length;
      if (switchButton) switchButton.hidden = Dom.isDesktop();
      const painted = rects || rectsNow();
      paintOffer();
      paintReferences(painted);
      placeBar(painted);
    }

    /* ---- clash marks: HUD pieces against each other and against the touch controls ---- */
    function readBox(id, el) {
      const r = HudLayout.maxRect ? HudLayout.maxRect(id, el) : el.getBoundingClientRect();
      return { id, l: r.left, t: r.top, r: r.right, b: r.bottom };
    }
    const issueLabel = id => id.startsWith("#cutout-") ? "Cutout " + id.slice(8)
      : id.startsWith("#") ? ({ "#pausebtn": "Pause", "#btn-cam": "Camera", "#btn-throttle": "Gas" }[id] || id.replace(/^#(?:btn-)?/, "").replaceAll("-", " ")) : labelOf(id);
    const issueId = pair => pair.join("|");
    function paintIssues(pairs) {
      issueButton.hidden = !pairs.length;
      issueButton.textContent = "Issues (" + pairs.length + ")";
      issueButton.setAttribute("aria-label", issueButton.textContent + " · Review HUD overlaps");
      if (issues.map(issueId).join(";") !== pairs.map(issueId).join(";")) {
        issues = pairs;
        issuePicker.textContent = "";
        for (const pair of issues) appendOption(issuePicker, issueId(pair), pair.map(issueLabel).join(" × "));
      }
      if (!issues.some(pair => issueId(pair) === issueKey)) issueKey = issues.length ? issueId(issues[0]) : "";
      issuePicker.value = issueKey;
      issueFit.hidden = issuePicker.hidden = !issues.length;
      const pair = expanded && toolSection === "fit" && issueKey ? issueKey.split("|") : [];
      issueFit.disabled = !pair.some(id => !id.startsWith("#") && !locked(id) && !["map", "tower"].includes(id));
      for (const el of document.querySelectorAll("[data-hl-issue]")) el.removeAttribute("data-hl-issue");
      for (const id of pair) {
        const el = id.startsWith("#") ? document.querySelector(id) : elOf(id);
        el?.setAttribute("data-hl-issue", "");
      }
    }
    function cutoutBox(side, pseudo) {
      const s = globalThis.getComputedStyle?.(document.documentElement, pseudo);
      if (!s) return null;
      const w = parseFloat(s.width), h = parseFloat(s.height), t = parseFloat(s.top) - h / 2;
      const l = side === "right" ? layoutWH()[0] - w - parseFloat(s.right) : parseFloat(s.left);
      if (s.content === "none" || !(w > 0 && h > 0) || !Number.isFinite(l + t)) return null;
      return { id: "#cutout-" + side, l, t, r: l + w, b: t + h };
    }
    function rectsNow() {
      const out = [];
      for (const [id, , sel] of ELEMENTS) {
        const el = document.querySelector(sel);
        if (!visible(el)) continue;
        out.push(readBox(id, el));
      }
      const ctl = document.querySelectorAll("#hud-dock .touchbtn:not([hidden]), #tear-off-btn:not([hidden]), #pausebtn, #btn-cam, #hud-pit, #hud-pit-actions > button");
      for (let i = 0; i < ctl.length; i++) {
        const el = ctl[i];
        if (!visible(el)) continue;
        const r = el.getBoundingClientRect();
        out.push({ id: "#" + (el.id || el.className), l: r.left, t: r.top, r: r.right, b: r.bottom });
      }
      const root = document.documentElement;
      if (guide !== "safe" && root.getAttribute?.("data-hud-cutout-guide") !== "safe") {
        const shared = root.getAttribute?.("data-hud-island") === "shared";
        const cutout = (shared || editSide !== "off") && cutoutBox(shared ? "left" : editSide, "::after");
        const other = shared && cutoutBox("right", "::before");
        if (cutout) out.push(cutout);
        if (other) out.push(other);
      }
      return out;
    }
    function markClashes(rects) {
      rects = rects || rectsNow();
      const pairs = auditPairs(rects, id => visibility(id)?.value);
      const hot = new Set();
      for (const [a, b] of pairs) { hot.add(a); hot.add(b); }
      for (const [id, , sel] of ELEMENTS) {
        const el = document.querySelector(sel);
        if (!el) continue;
        if (locked(id)) el.setAttribute("data-hl-arr-locked", "");
        else el.removeAttribute("data-hl-arr-locked");
        if (id === selected) el.setAttribute("data-hl-arr-selected", "");
        else el.removeAttribute("data-hl-arr-selected");
        if (hot.has(id)) el.setAttribute("data-hl-clash", "");
        else if (el.hasAttribute("data-hl-clash")) el.removeAttribute("data-hl-clash");
      }
      const priority = p => p.some(id => id.startsWith("#cutout-")) ? 0 : p.some(id => id.startsWith("#")) ? 1 : 2;
      return pairs.sort((a, b) => priority(a) - priority(b));
    }
    function after(message) {
      if (typeof RetiredCard !== "undefined") RetiredCard.preview(editing && selected === "finish");
      if (typeof GameHud !== "undefined" && GameHud && GameHud.invalidateFit) GameHud.invalidateFit();
      for (const [id, , selector] of ELEMENTS) {
        const el = document.querySelector(selector);
        if (parked[editSide]?.includes(id)) el?.setAttribute("data-hl-parked", "");
        else el?.removeAttribute("data-hl-parked");
      }
      const rects = rectsNow();
      paintBar(markClashes(rects), message, rects);
    }
    const current = (id) => HudLayout.get(id, context.set, context.profile);
    function dragOrig(id, wh) {
      const orig = current(id), el = elOf(id);
      if (!el || el.hasAttribute("data-hl-v4")) return orig;
      // Adopt the painted location when handing a widget from automatic to
      // manual anchors, before a drag or size change. The finger never jumps.
      const before = el.getBoundingClientRect();
      if (!(before.width > 0 && before.height > 0)) return orig;
      HudLayout.set(id, orig, context.set, context.profile, true);
      let after = el.getBoundingClientRect();
      const size = after.width > 0 ? orig.s * before.width / after.width : orig.s;
      const base = Object.assign({}, orig, { s: Number.isFinite(size) && size > 0 ? size : orig.s });
      HudLayout.set(id, base, context.set, context.profile, true);
      after = el.getBoundingClientRect();
      const [W, H] = wh || layoutWH();
      const adopted = Object.assign({}, base, {
        x: orig.x + (before.left - after.left) / W * 100,
        y: orig.y + (before.top - after.top) / H * 100,
      });
      HudLayout.set(id, adopted, context.set, context.profile, true);
      return adopted;
    }
    /* A gesture frame paints only (#5031, #7239): no storage write, no layout read; HudLayout's
       fit() (edge clamp, phone pack) is owed. Any other paint() runs it: the clash marks, the strip's
       slot and the one save wait for flush() / pointerup at the end. */
    let fitOwed = false;
    function paint(frame) {
      if (raf) {
        if (typeof cancelAnimationFrame === "function") cancelAnimationFrame(raf);
        else clearTimeout(raf);
      }
      raf = 0;
      const p = pending; pending = null;
      const live = frame === true;
      if (!p) {
        if (fitOwed && !live) { fitOwed = false; HudLayout.fit(); }
        return;
      }
      const e = HudLayout.set(p.id, p.v, p.set, p.profile, true, live);
      fitOwed = live;
      if (nameEl && e && p.id === selected && activeMetric() === "s") nameEl.textContent = sizeLabel(p.id, e.s);
    }
    const paintFrame = () => paint(true);
    function flush() { paint(); }
    /* Bind queued edits to the layout visible when the gesture started. */
    function queue(id, v) {
      if (id === "map" && v.s != null) { const orig = dragOrig(id); v = Object.assign({ x: orig.x, y: orig.y }, v); }
      if (pending && pending.id !== id) flush();
      pending = { id, set: context.set, profile: context.profile,
        v: Object.assign(pending ? pending.v : {}, v) };
      if (raf) return;
      raf = (typeof requestAnimationFrame === "function" ? requestAnimationFrame : (fn) => setTimeout(fn, 16))(paintFrame);
    }
    /* HIDDEN PIECES STAY REACHABLE WHILE ARRANGING. body[data-hud-hide] hides a
       piece with display:none, so a piece hidden here (or earlier in SETTINGS)
       could never be touched to bring it back. While the editor is on, the
       attribute comes off and each hidden piece is a dimmed ghost
       ([data-hl-off]); HudElements.apply() puts the real list back on exit. */
    function ghosts() {
      if (!hasEls()) return;
      if (document.body.dataset) delete document.body.dataset.hudHide;
      for (const [id, , sel] of ELEMENTS) {
        const el = document.querySelector(sel);
        if (!el) continue;
        if (visibility(id)?.value !== "off") { if (el.hasAttribute("data-hl-off")) el.removeAttribute("data-hl-off"); }
        else el.setAttribute("data-hl-off", "");
      }
    }
    function nudge(x, y, amount) {
      if (!selected || locked(selected)) return;
      flush();
      remember();
      const cur = dragOrig(selected);
      const next = { x: cur.x + x * amount, y: cur.y + y * amount };
      HudLayout.set(selected, next, context.set, context.profile, true);
      dropIfUnchanged();
      after("X " + next.x.toFixed(1) + "% · Y " + next.y.toFixed(1) + "%");
    }
    // The typed size: % is the readout's own number (factory-relative scale, a share of the screen, or type size),
    // px the painted extent (scale and width read the width, min height the height, text size the font).
    function metricPx(id, m) {
      const el = elOf(id);
      if (!el) return null;
      const r = el.getBoundingClientRect();
      const px = m === "textSize" ? parseFloat(getComputedStyle(el).fontSize) : m === "minHeight" ? r.height : r.width;
      return px > 0 ? px : null;
    }
    function metricPct(id, m) {
      const cur = current(id), el = elOf(id);
      if (m === "s") return HudLayout.relativeSize(cur.s, id, context.set, context.profile);
      if (cur[m] != null || m === "textSize") return cur[m] ?? 100;
      if (!el) return null;
      const horizontal = m === "width";
      return (horizontal ? el.offsetWidth : el.offsetHeight) * (el.currentCSSZoom || 1) * 100 / layoutWH()[horizontal ? 0 : 1];
    }
    const metricValue = (id, m, unit) => unit === "px" ? metricPx(id, m) : metricPct(id, m);
    function writeMetric(value, unit) {
      if (!selected || locked(selected)) return;
      const m = activeMetric(), pct = metricPct(selected, m), px = unit === "px" ? metricPx(selected, m) : 1;
      if (!(pct > 0) || !(px > 0) || !(value > 0)) return;
      flush();
      remember();
      const orig = dragOrig(selected), share = unit === "px" ? pct * value / px : value;
      const next = m === "s" ? Math.max(Math.min(orig.s, MIN_SIZE), orig.s * share / pct) : Math.round(share * 100) / 100;
      HudLayout.set(selected, { ...orig, [m]: next }, context.set, context.profile, true);
      dropIfUnchanged();
      after();
    }
    function size(dir) {
      if (!selected || locked(selected)) return;
      if (typing && stepPick?.value) {   // a chosen step (only while TYPE shows it), in the field's unit; Auto keeps the shipped steps below
        const unit = valueField.unit(), from = metricValue(selected, activeMetric(), unit);
        if (Number.isFinite(from)) writeMetric(from + dir * Number(stepPick.value), unit);
        return;
      }
      flush();
      const el = elOf(selected), metric = activeMetric();
      if (!el && metric !== "s" && metric !== "textSize" && current(selected)[metric] == null) return;   // nothing to measure (#11316)
      remember();
      const orig = dragOrig(selected);
      let value;
      if (metric === "s") value = stepSize(orig.s, dir);
      else {
        let base = orig[metric];
        if (base == null && metric === "textSize") base = 100;
        if (base == null) {
          const horizontal = metric === "width";
          const extent = horizontal ? el.offsetWidth : el.offsetHeight;
          const viewport = horizontal ? layoutWH()[0] : layoutWH()[1];
          base = Math.round(extent * (el.currentCSSZoom || 1) * 100 / viewport);
        }
        value = base + dir * (metric === "textSize" ? 5 : 1) * (coarse ? 5 : 1);
      }
      HudLayout.set(selected, { ...orig, [metric]: value }, context.set, context.profile, true);
      dropIfUnchanged();
      after();
    }
    function applyReference(action, reference) {
      if (!action || !selected || locked(selected) || !reference || reference === selected) return;
      flush();
      const element = elOf(selected), target = elOf(reference);
      const control = reference.startsWith("#") ? controlReference(reference, rectsNow()) : null;
      if (control && (action === "width" || action === "height")) return;
      if (!visible(element) || (!control && !visible(target))) {
        after("Choose a visible reference.");
        return;
      }
      const label = CONTROL_REFERENCES.find(row => row[0] === reference)?.[1] || labelOf(reference);
      const edit = orig => referenceEdit(action, orig, element.getBoundingClientRect(), control || target.getBoundingClientRect(), ...layoutWH());
      const currentValues = current(selected);
      if (Object.entries(edit(currentValues)).every(([key, value]) => currentValues[key] === value)) {
        after("Already matches " + label + ".");
        return;
      }
      remember();
      const orig = dragOrig(selected);
      HudLayout.set(selected, edit(orig), context.set, context.profile, true);
      dropIfUnchanged();
      after("Updated using " + label + ".");
    }

    function toggleLock() {
      if (!selected) return;
      flush(); drag = null; pinch = null; pointers.clear(); remember();
      const ids = locks[editSide] || [];
      locks[editSide] = locked(selected) ? ids.filter(id => id !== selected) : [...ids, selected];
      after(labelOf(selected) + (locked(selected) ? " locked for this edit." : " unlocked."));
    }

    function canApplyPhoneHud() {
      return context.set === "helmet" && context.profile === "standard" && !Dom.isDesktop() &&
        typeof HudLayoutEditor !== "undefined";
    }

    function stageNotchLayout(shared) {
      if (editSide === "off") return;
      if (locks[editSide]?.length) { after("Unlock panels on Notch " + editSide + " to replace its layout."); return; }
      flush(); drag = null; pinch = null; pointers.clear();
      const source = shared ? "Shared" : sideLabel(oppositeSide());
      const destination = sideLabel(editSide);
      const before = layoutSnapshot(), next = shared ? { _inherit: 1 } : layoutSnapshot(oppositeSide());
      if (!shared && next?._inherit) return;
      const current = !shared && before?._inherit ? layoutSnapshot("") : before;
      if (JSON.stringify(current) === JSON.stringify(next)) { after(destination + " already matches " + source + "."); return; }
      remember();
      HudLayout.restoreSnapshot(context.set, context.profile, next);
      // Transferring geometry must not switch on the global mirror. A later direct edit can.
      bankMirrors = { ...bankMirrors, [editSide]: HudLayout.get("mirror", context.set, context.profile) };
      ghosts();
      after(shared ? destination + " will follow Shared on Apply." : source + " staged for " + destination + ".");
      if (shared) undo.focus?.();
    }

    function applyPhoneHud() {
      if (!canApplyPhoneHud()) return;
      flush(); drag = null; pinch = null; pointers.clear();
      const placements = Object.fromEntries(Object.entries(HudLayoutEditor.phoneHelmetPreset(editSide)).filter(([id]) => !locked(id)));
      if (!Object.keys(placements).length) {
        after("Unlock a panel to use the iPhone HUD preset.");
        return;
      }
      remember();
      const changed = HudLayout.stagePlacements(placements, context.set, context.profile);
      dropIfUnchanged();
      after(changed ? "iPhone HUD staged for " + sideLabel(editSide) + "." : "This layout already matches the iPhone HUD preset.");
    }

    function placeForFit(id, rect, zone, obstacles, alignRight) {
      const width = rect.r - rect.l, height = rect.b - rect.t;
      const originalGoal = fitBox(width, height, zone, obstacles, alignRight);
      if (originalGoal && Math.abs(originalGoal.l - rect.l) < 1 && fitsPainted(rect, zone, obstacles)) return rect;
      const ratio = originalGoal ? 1 : [.9, .8].find(s => fitBox(width * s, height * s, zone, obstacles, alignRight));
      if (!ratio) return null;
      const el = elOf(id), before = layoutSnapshot();
      let origin = dragOrig(id);
      if (ratio !== 1) origin = HudLayout.set(id, { s: origin.s * ratio }, context.set, context.profile, true);
      const measured = readBox(id, el);
      const goal = fitBox(measured.r - measured.l, measured.b - measured.t, zone, obstacles, alignRight);
      if (goal) {
        HudLayout.set(id, dragTo(origin, goal.l - measured.l, goal.t - measured.t, ...layoutWH()), context.set, context.profile, true);
        const painted = readBox(id, el);
        if (fitsPainted(painted, zone, obstacles)) return painted;
      }
      HudLayout.restoreSnapshot(context.set, context.profile, before);
      return null;
    }

    function fitLane(axis, rect, { w, h, map, tower, pedalRight, island, above }) {
      const edge = current(rect.id).edge && island !== "safe" && guide !== "safe";
      const box = { left: rect.l, right: rect.r, top: rect.t, bottom: rect.b };
      const safe = HudLayout.screenBounds(w, h, 4, edge ? box : null);
      if (edge && island === "left") DockLayout.islandWidget(rect.id, box, safe, island, w, document, true, true);
      if (axis === "left") return { l: Math.max(safe.left, map.l), t: map.b + FIT_GAP,
        r: Math.min(safe.right, Math.max(map.r, w * .34)), b: Math.min(safe.bottom, h * .8) };
      if (axis === "top" || axis === "relative") return { l: Math.max(safe.left, map.r + FIT_GAP), t: Math.max(safe.top, tower.t),
        r: Math.min(safe.right, tower.l - FIT_GAP), b: Math.min(safe.bottom, h * (axis === "top" ? .28 : .76)) };
      if (axis === "gap-under") return { l: Math.max(safe.left, map.r + FIT_GAP), t: Math.max(safe.top, tower.b + FIT_GAP),
        r: Math.min(safe.right, Math.max(tower.l, w * .46)), b: Math.min(safe.bottom, map.b) };
      const band = edge && above && DockLayout.islandHudBand(w);
      return { l: Math.max(safe.left, w * .55), t: safe.top,
        r: band ? band.right : Math.min(safe.right, pedalRight), b: Math.min(safe.bottom, band ? band.bottom : h * .55) };
    }

    function placeStack(axis, stack, obstacles, geometry) {
      const old = envelope(stack);
      let top = old.t;
      const aligned = stack.every((rect, i) => Math.abs(axis === "right" ? old.r - rect.r : old.l - rect.l) < 1
        && (!i || stack[i - 1].b <= rect.t));
      const packed = aligned ? stack : stack.map(rect => {
        const width = rect.r - rect.l, height = rect.b - rect.t;
        const left = axis === "right" ? old.r - width : old.l;
        const packedRect = { ...rect, l: left, t: top, r: left + width, b: top + height };
        top = packedRect.b + FIT_GAP;
        return packedRect;
      });
      const hull = envelope(packed);
      // Intersect the translations allowed by the individual members' edge permissions.
      const ranges = packed.map(rect => {
        const lane = fitLane(axis, rect, geometry);
        return { l: lane.l + hull.l - rect.l, t: lane.t + hull.t - rect.t,
          r: lane.r + hull.r - rect.r, b: lane.b + hull.b - rect.b };
      });
      const zone = { l: Math.max(...ranges.map(r => r.l)), t: Math.max(...ranges.map(r => r.t)),
        r: Math.min(...ranges.map(r => r.r)), b: Math.min(...ranges.map(r => r.b)) };
      const goal = fitBox(hull.r - hull.l, hull.b - hull.t, zone, obstacles, axis === "right");
      if (!goal) return null;
      const dx = goal.l - hull.l, dy = goal.t - hull.t;
      if (aligned && Math.abs(dx) < 1 && fitsPainted(old, zone, obstacles)) return stack;
      if (packed.every((rect, i) => Math.abs(rect.l + dx - stack[i].l) < 1 && Math.abs(rect.t + dy - stack[i].t) < 1)) return stack;
      const before = layoutSnapshot();
      for (const rect of packed) {
        const origin = dragOrig(rect.id), currentRect = readBox(rect.id, elOf(rect.id));
        HudLayout.set(rect.id, dragTo(origin, rect.l + dx - currentRect.l, rect.t + dy - currentRect.t, geometry.w, geometry.h), context.set, context.profile, true);
      }
      const painted = stack.map(({ id }) => readBox(id, elOf(id)));
      if (fitsPainted(envelope(painted), zone, obstacles)) return painted;
      HudLayout.restoreSnapshot(context.set, context.profile, before);
      return null;
    }

    function previewIssue() {
      const pair = issueKey.split("|");
      const id = [selected, ...pair].find(id => pair.includes(id) && !id.startsWith("#") && !locked(id) && !["map", "tower"].includes(id));
      if (!id) return;
      flush(); drag = null; pinch = null; pointers.clear();
      const boxes = rectsNow(), rect = boxes.find(box => box.id === id);
      if (!rect) return;
      const [w, h] = layoutWH(), safe = HudLayout.screenBounds(w, h, 4, current(id).edge && guide !== "safe"
        ? { left: rect.l, right: rect.r } : null);
      const zone = { l: safe.left, t: safe.top, r: safe.right, b: safe.bottom };
      remember();
      const placed = placeForFit(id, rect, zone, boxes.filter(box => box.id !== id), rect.r > w * .65);
      dropIfUnchanged();
      selected = id;
      after(placed ? labelOf(id) + " fit staged. Apply keeps it, Undo restores it." : "No clear slot for " + labelOf(id) + ". Try resizing or unlocking nearby panels.");
    }

    function reservePanelHeight() {
      if (!HudLayout.cardSizing?.(selected) || locked(selected) || parked[editSide]?.includes(selected)) return;
      flush();
      const before = sample;
      const el = elOf(selected);
      setExpandedPreview(true, "all");
      const staged = visible(el);
      if (staged) {
        const box = readBox(selected, el), cur = current(selected);
        const height = (box.b - box.t) / layoutWH()[1] * 10000 / cur.s;
        remember();
        dragOrig(selected);
        HudLayout.set(selected, { minHeight: Math.max(cur.minHeight || 0, Math.round(height * 10) / 10) }, context.set, context.profile, true);
        dropIfUnchanged();
      }
      setExpandedPreview(!!before, before);
      after(staged ? labelOf(selected) + " expanded height staged for " + sideLabel(editSide) + "." : "No visible box to measure for " + labelOf(selected) + ".");
    }

    function fitAroundControls() {
      flush(); drag = null; pinch = null; pointers.clear();
      const previewWas = sample;
      setExpandedPreview(true, "all");
      const [w, h] = layoutWH();
      const boxes = new Map(rectsNow().filter(r => visibility(r.id)?.value !== "off").map(r => [r.id, r]));
      const map = boxes.get("map"), tower = boxes.get("tower");
      if (!map || !tower) {
        setExpandedPreview(!!previewWas, previewWas);
        after("Show the track map and timing tower before fitting.");
        return;
      }
      const pedals = [boxes.get("#btn-brake"), boxes.get("#btn-throttle")].filter(Boolean);
      const island = document.documentElement.getAttribute?.("data-hud-island");
      const geometry = { w, h, map, tower, island, pedalRight: pedals.length ? envelope(pedals).r : w };
      const above = { ...geometry, above: true };
      const stock = island && island !== "safe" && canApplyPhoneHud() ? HudLayoutEditor.phoneHelmetPreset(editSide) : {};
      const matchesStock = id => {
        const value = current(id);
        return stock[id] && Object.entries(stock[id]).every(([key, expected]) => value[key] === expected);
      };
      const stockMap = !stock.map || matchesStock("map"), stockTower = !stock.tower || matchesStock("tower");
      const stockPedals = island !== "left" || !pedals.length || Math.abs(geometry.pedalRight - DockLayout.islandHudBand(w).right) < 1;
      remember();
      let eligible = 0, count = 0, moved = 0;
      for (const [axis, ids] of FIT_GROUPS) {
        const stack = ids.filter(id => !locked(id)).map(id => boxes.get(id)).filter(Boolean);
        if (!stack.length) continue;
        eligible += stack.length;
        const others = [...boxes.values()].filter(o => !stack.includes(o));
        const overlaps = clashes([...stack, ...others]).some(([id]) => stack.some(r => r.id === id));
        const railsMatch = axis === "right" ? stockPedals : stockMap && (axis === "left" || stockTower);
        if (railsMatch && !overlaps && stack.every(({ id }) => matchesStock(id))) {
          count += stack.length;
          continue;
        }
        const fitAbove = axis === "right" && (island === "right" || island === "shared") && stack.every(({ id }) => current(id).edge);
        const placedStack = stack.length > 1 &&
          ((fitAbove && placeStack(axis, stack, others, above)) || placeStack(axis, stack, others, geometry));
        if (placedStack) {
          for (const rect of placedStack) boxes.set(rect.id, rect);
          count += stack.length;
          if (placedStack !== stack) moved += stack.length;
          continue;
        }
        for (const rect of stack) {
          const obstacles = [...boxes.values()].filter(o => o.id !== rect.id);
          const aboveRoom = axis === "right" && (island === "right" || island === "shared") && current(rect.id).edge;
          let placed = (aboveRoom && placeForFit(rect.id, rect, fitLane(axis, rect, above), obstacles, true))
            || placeForFit(rect.id, rect, fitLane(axis, rect, geometry), obstacles, axis === "right");
          if (!placed && rect.id === "rel") placed = placeForFit(rect.id, rect, fitLane("relative", rect, geometry), obstacles, false);
          if (!placed && rect.id === "gaps" && HudLayout.colors?.panels?.mode("gaps") === "inline") {
            const before = panelDraft;
            setPanelDraft({ ...before, gaps: "stacked" });
            const stacked = readBox(rect.id, elOf(rect.id));
            placed = placeForFit(rect.id, stacked, fitLane(axis, stacked, geometry), obstacles, false)
              || placeForFit(rect.id, stacked, fitLane("gap-under", stacked, geometry), obstacles, false);
            if (!placed) setPanelDraft(before);
          }
          if (!placed && rect.id === "gaps") placed = placeForFit(rect.id, rect, fitLane("gap-under", rect, geometry), obstacles, false);
          if (placed) {
            boxes.set(rect.id, placed); count++;
            if (placed !== rect) moved++;
          }
        }
      }
      dropIfUnchanged();
      const remaining = clashes(rectsNow().filter(rect => visibility(rect.id)?.value !== "off"));
      setExpandedPreview(!!previewWas, previewWas);
      const result = moved ? moved + (moved === 1 ? " panel adjusted." : " panels adjusted.")
        : count ? "Panels already fit." : eligible ? "No clear placement found." : "No visible, unlocked panels to fit.";
      const blocked = remaining.length ? remaining.length + (remaining.length === 1 ? " overlap remains in" : " overlaps remain in") + " the expanded sample." : "";
      after([result, blocked].filter(Boolean).join(" "));
    }

    // Recovery is an explicit move, never an automatic placement constraint.
    // Keep the current size; oversized axes expose their leading edge instead
    // of shrinking a widget the player deliberately enlarged.
    function bringIntoView() {
      if (!selected || locked(selected)) return;
      flush(); drag = null; pinch = null; pointers.clear();
      const el = elOf(selected);
      const cs = el && typeof getComputedStyle === "function" ? getComputedStyle(el) : null;
      if (!visible(el) || (cs && (cs.display === "none" || cs.visibility === "hidden"))) {
        after(labelOf(selected) + " has no visible box in this mode. Change visibility or camera first.");
        return;
      }
      const rect = el.getBoundingClientRect();
      const bounds = HudLayout.screenBounds(undefined, undefined, undefined, current(selected).edge ? rect : null);
      const oversized = rect.width > bounds.right - bounds.left || rect.height > bounds.bottom - bounds.top;
      const message = oversized ? "Oversized widget: leading edge in view. Size unchanged." : "Brought into view. Size unchanged.";
      // Where the race will keep it (#5678): at its widest content, inside the bounds and off the controls, so the
      // spot it is recovered to is the spot it paints after Done and Resume (HudLayout.keepUser moves it no further).
      const move = r => {
        const m = HudLayout.maxRect ? HudLayout.maxRect(selected, el) : r, w = m.right - m.left, h = m.bottom - m.top;
        const d = { x: Math.max(bounds.left, Math.min(m.left, bounds.right - w)) - m.left, y: Math.max(bounds.top, Math.min(m.top, bounds.bottom - h)) - m.top };
        if (!HudLayout.keepClear || !HudLayout.ctrlRects) return d;
        const k = HudLayout.keepClear({ left: m.left + d.x, right: m.right + d.x, top: m.top + d.y, bottom: m.bottom + d.y }, bounds, HudLayout.ctrlRects());
        return { x: d.x + k.dx, y: d.y + k.dy };
      };
      let delta = move(rect);
      if (!delta.x && !delta.y) { after(oversized ? message : "Already in view. Size unchanged."); return; }
      remember();
      const orig = dragOrig(selected);
      delta = move(el.getBoundingClientRect());
      HudLayout.set(selected, Object.assign({}, orig, dragTo(orig, delta.x, delta.y, ...layoutWH())), context.set, context.profile, true);
      after(message);
    }

    // #14014: unlocked pickable pieces with no pixel inside the safe rect (a saved PARKED piece stays put until tapped).
    function offScreenIds() {
      const rows = [];
      // Every piece, as DockLayout.raceStartOffer counts them: the picker leaves TOUCH_CARRIED out (#16318).
      for (const [id] of ELEMENTS) { const el = elOf(id); if (!locked(id) && visible(el)) rows.push(readBox(id, el)); }
      return offScreen(rows, HudLayout.screenBounds(...layoutWH(), 0));
    }
    function paintOffer() {
      if (!offer) return;
      const n = offering ? offScreenIds().length : 0;
      if (!n) offering = false;
      // Open Tools fills the header row to its width: the offer waits until Tools closes (it never adds a row).
      const show = n > 0 && !expanded;
      if (!show && offer === document.activeElement) picker?.focus?.({ preventScroll: true });
      offer.hidden = !show;
      if (!n) return;
      offer.textContent = "Bring into view (" + n + ")";
      offer.setAttribute("aria-label", "Bring into view: " + n + (n === 1 ? " HUD item is" : " HUD items are") + " off screen");
    }
    function bringAllIntoView(ids) {
      const keep = selected, base = history[history.length - 1];
      offering = false;
      let moved = 0, first = null;
      for (const id of ids) {
        const was = JSON.stringify(current(id));
        selected = id; bringIntoView();
        if (JSON.stringify(current(id)) !== was) moved++;
        if (!first && history[history.length - 1] !== base) first = history[history.length - 1];
      }
      // One tap, one Undo step: drop the later pieces' entries (an index would drift once the 64-entry cap shifts).
      while (first && history[history.length - 1] !== first) history.pop();
      selected = keep;
      const message = moved ? "Brought " + moved + (moved === 1 ? " item" : " items") + " into view. Size unchanged." : "Nothing could be moved into view.";
      after(message);
      return message;
    }
    // #14055: the race-start chip's tap (DockLayout.raceStartOffer). The arrange-open offer's own path in one
    // synchronous pass: open the draft, bring every fully off-screen piece in, apply. Nothing paints in between.
    function recoverOffScreen(only) {
      if (editing) return "";
      setEditing(true, undefined, true);
      const ids = offScreenIds().filter(id => !only || only.includes(id)), message = ids.length ? bringAllIntoView(ids) : "";
      setEditing(false, undefined, true);
      return message;
    }

    /* ---- pieces the race hides until something happens: show them with sample content ---- */
    const SAMPLE = [
      // A typical message, not the longest: the sample sizes the card the player arranges (phone report 2026-10-14).
      ["announce", [[document.getElementById("announce-num"), "3"], [document.getElementById("announce-who"), "RACE CONTROL"],
        [document.getElementById("announce-text"), "TRACK LIMITS 2/4"]]],
      ["flag", [[document.getElementById("hud-flag"), "YELLOW \u00b7 SECTOR 2"]]],
      ["limits", [[document.querySelector("#hud-limits .limits-dots"), "\u25cf\u25cf\u25cb\u25cb"]]],   // an empty chip paints no box (#5256)
      ["damage", []],
      ["rel", [], true],
      ["strat", [], true],
      ["inputs", []],
    ];
    function reveal() {
      revealed = [];
      for (const [id, texts, preview] of SAMPLE) {
        const el = elOf(id);
        const optional = id === "rel" || id === "strat" || id === "inputs";
        if (!el || (!el.hidden && !optional)) continue;
        const rec = { el, hidden: el.hidden, text: [], children: [], drop: el.getAttribute("data-col-drop") };
        if (optional) el.removeAttribute("data-col-drop");
        if (preview && el.hidden) {
          // Keep producer-owned nodes intact: its paint cache must still match on resume.
          for (const child of el.children) { rec.children.push({ el: child, hidden: child.hidden }); child.hidden = true; }
          rec.preview = document.createElement("div");
          // Match the bounded producer rows and their compact-column selectors.
          if (id === "rel") {
            rec.preview.setAttribute("data-col-row", "");
            for (const [k, text] of [["pos", "P2"], ["code", "YOU"], ["gap", "+0.8"], ["tyre", "M"], ["lap", ""]]) {
              const cell = document.createElement("span"); cell.setAttribute("data-k", k); cell.textContent = text;
              rec.preview.appendChild(cell);
            }
          } else {
            rec.preview.setAttribute("data-k", "next");
            const head = document.createElement("span"), value = document.createElement("b");
            head.textContent = "NEXT"; value.textContent = "LAP 12";
            rec.preview.appendChild(head); rec.preview.appendChild(value);
          }
          el.appendChild(rec.preview);
        }
        for (const [t, txt] of texts) {
          if (!t) continue;
          rec.text.push({ el: t, text: t.textContent });
          if (!t.textContent) t.textContent = txt;
        }
        el.hidden = false;
        revealed.push(rec);
      }
    }
    function conceal() {
      for (const rec of revealed) {
        for (const t of rec.text) t.el.textContent = t.text;
        if (rec.preview) rec.el.removeChild(rec.preview);
        for (const child of rec.children) child.el.hidden = child.hidden;
        rec.el.hidden = rec.hidden;
        if (rec.drop !== null) rec.el.setAttribute("data-col-drop", rec.drop);
      }
      revealed = [];
    }

    function setExpandedPreview(on, scenario = "all") {
      if (sample && (!on || sample !== scenario)) {
        for (const restore of sampleUndo.reverse()) restore();
        sampleUndo = [];
        sample = "";
        HudLayout.colors?.panels?.preview(panelDraft);
      }
      if (!on || sample === scenario) return;
      sample = scenario;
      const timings = scenario === "all" || scenario === "timing";
      const service = scenario === "all" || scenario === "service";
      const alerts = scenario === "all" || scenario === "alerts";
      const q = selector => document.querySelector(selector);
      const attr = (el, key, value) => {
        if (!el) return;
        const old = el.getAttribute(key);
        const write = v => { if (v === null) el.removeAttribute(key); else el.setAttribute(key, v); };
        sampleUndo.push(() => { if (el.getAttribute(key) === value) write(old); });
        write(value);
      };
      const show = el => {
        if (!el) return;
        const hidden = el.hidden;
        sampleUndo.push(() => { if (el.hidden === false) el.hidden = hidden; });
        el.hidden = false;
      };
      const text = (el, value) => {
        if (!el) return;
        const nodes = el.childNodes && [...el.childNodes];
        const old = el.textContent;
        sampleUndo.push(() => {
          if (el.textContent !== value) return;
          if (nodes) el.replaceChildren(...nodes); else el.textContent = old;
        });
        el.textContent = value;
      };
      const sampleRows = (el, rows) => {
        if (!el) return;
        show(el);
        attr(el, "data-col-compact", null);
        for (const child of [...el.children]) {
          const hidden = child.hidden;
          child.hidden = true;
          sampleUndo.push(() => { if (child.hidden) child.hidden = hidden; });
        }
        for (const [attributes, cells] of rows) {
          const row = document.createElement("div");
          for (const [key, value] of Object.entries(attributes)) row.setAttribute(key, value);
          for (const [tag, value, key] of cells) {
            const cell = document.createElement(tag);
            if (key) cell.setAttribute("data-k", key);
            if (tag === "b" && (attributes["data-k"] === "loss" || attributes["data-k"] === "next")) {
              cell.style.maxWidth = "24ch";
              cell.style.overflowWrap = "anywhere";
            }
            cell.textContent = value;
            row.appendChild(cell);
          }
          el.appendChild(row);
          sampleUndo.push(() => { if (row.parentNode === el) el.removeChild(row); });
        }
      };
      attr(document.body, "data-hud-expanded-preview", "");
      if (scenario.startsWith("mirror-")) {
        const [mirror, chip] = HudLayoutEditor.mirrorSample(document);
        const open = scenario === "mirror-open";
        const shown = open ? mirror : chip, hidden = open ? chip : mirror;
        show(shown);
        if (hidden && !hidden.hidden) {
          hidden.hidden = true;
          sampleUndo.push(() => { if (hidden.hidden) hidden.hidden = false; });
        }
        return;
      }
      const delta = q("#hud-delta"), gaps = elOf("gaps"), tyres = elOf("tyre"), damage = elOf("damage");
      const limits = elOf("limits"), flag = elOf("flag"), radio = elOf("announce");
      if (timings) {
        for (const el of [delta, gaps]) show(el);
        attr(delta, "data-pending", null);
        attr(delta, "data-sign", "slow");
        attr(delta, "data-ref", "best");
        attr(gaps, "data-empty", null);
        attr(q("#hud-gap-ahead"), "data-pit", "P12");
        attr(q("#hud-gap-behind"), "data-pit", "IN");
      }
      if (service) {
        for (const el of [tyres, damage]) show(el);
        attr(tyres, "data-plan", "soon");
        attr(damage, "data-damage-severe", "");
        attr(q('#hud-damage [data-part="fwL"]'), "data-lvl", "3");
      }
      if (alerts) {
        for (const el of [limits, flag, radio]) show(el);
        attr(flag, "data-flag-cue", "vsc");
        if (flag) {
          const style = (flag.getAttribute("class") || "").replace(/\bflag-(?:vsc|sc|red|blue)\b/g, "");
          attr(flag, "class", (style + " flag-vsc").trim());
        }
        attr(radio, "data-kind", "warning");
        attr(radio, "data-lane-collapsed", null);
      }
      for (const [selector, value] of [...(timings ? [
        ["#hud-pos", "22/22"], ["#hud-lap", "78/78"], ["#hud-time", "10:00.00"],
        ["#hud-best", "2:59.99"], ["#hud-delta-n", "+12.456"], ["#hud-gap-ahead", "▲ NOR 12.8s"],
        ["#hud-gap-behind", "▼ PIA 99.9s"],
      ] : []), ...(service ? [
        ["#hud-tyre-code", "S"], ["#hud-plan", "BOX NEXT LAP"], ["#hud-damage [data-dmg-text]", "FW L 100%\nSUSP"],
      ] : []), ...(alerts ? [
        ["#hud-limits .limits-dots", "●●●● +105s"],
        ["#hud-flag", "VIRTUAL SAFETY CAR"], ["#announce-num", "3"], ["#announce-who", "RACE CONTROL"],
        ["#announce-text", "VSC. SLOW DOWN.\nHOLD POSITION."],
      ] : [])]) text(q(selector), value);
      if (timings) sampleRows(elOf("rel"), [
        [{ "data-lap": "up", "data-rel-outer": "" }, ["P3", "LEC", "−1.843", "H", "+1L"]],
        [{}, ["P12", "NOR", "−0.824", "M", ""]],
        [{ "data-self": "", "data-col-row": "" }, ["P13", "YOU", "·", "S", ""]],
        [{}, ["P14", "PIA", "+1.296", "PIT", ""]],
        [{ "data-lap": "down", "data-rel-outer": "" }, ["P20", "GAS", "+4.687", "H", "−1L"]],
      ].map(([attributes, cells]) => [{ role: "listitem", ...attributes },
        cells.map((value, i) => ["span", value, ["pos", "code", "gap", "tyre", "lap"][i]])]));
      if (service) sampleRows(elOf("strat"), [
        ["tyre", "TYRES", "S 5 L"], ["loss", "PIT LOSS", "15 s · EST WINDOW +4 s · CAUTION"],
        ["next", "NEXT", "L12 H · EST TYRES SHORT OF L12"], ["uc", "▲ UNDERCUT", "NOR"], ["cov", "▼ COVER", "PIA"],
      ].map(([key, label, value]) => [{ "data-k": key }, [["span", label], ["b", value]]]));
      if (!timings) return;
      const sectorValues = document.querySelectorAll("#hud-sectors .sec-val");
      for (const el of sectorValues) text(el, "▲1:01.980");
      const sectors = elOf("sectors");
      if (sectors && !sectorValues.length) for (let i = 1; i <= 3; i++) {
        const row = document.createElement("div"), label = document.createElement("span"), value = document.createElement("span");
        row.className = "sec-row";
        label.className = "sec-lbl"; label.textContent = "S" + i;
        value.className = "sec-val"; value.textContent = "▲1:01.980";
        row.appendChild(label); row.appendChild(value); sectors.appendChild(row);
        sampleUndo.push(() => { if (row.parentNode === sectors) sectors.removeChild(row); });
      }
    }

    /* ---- dialogs (DockLayout's contract) ---- */
    function hideDialogs() {
      const settings = $("pmsettings"), pause = $("pausemenu");
      shown = { settings: !!settings && !settings.hidden, pause: !!pause && !pause.hidden };
      if (settings) settings.hidden = true;
      if (pause) pause.hidden = true;
      const hud = $("hud"), title = $("overlay");
      if (hud && hud.hidden) {
        preview = { hud, title, titleHidden: title ? title.hidden : true };
        if (title) title.hidden = true;
        hud.hidden = false;
        if (previewControls && !Dom.isDesktop()) {
          preview.controls = true;
          previewControls(true);
        }
      }
    }
    function restoreDialogs() {
      const settings = $("pmsettings"), pause = $("pausemenu"), was = shown;
      shown = null;
      if (!was) return;
      if (was.settings && settings) settings.hidden = false;
      if (was.pause && pause) pause.hidden = false;
    }

    function focusAfterMirror(target) {
      if (!target) return;
      const generation = focusGeneration;
      const focus = () => {
        if (generation !== focusGeneration || !target.isConnected || target.closest?.("[hidden], [inert]")) return;
        const layer = window.UiLayers?.top?.();
        if (!layer || layer.contains(target)) target.focus?.({ preventScroll: true });
      };
      // The hidden change queues the dialog's showModal()/close() first.
      if (typeof queueMicrotask === "function") queueMicrotask(focus);
      else focus();
    }

    let keptTimer = 0, keptHelpPrev = "";
    function clearKeptNotice() {
      if (keptTimer) { clearTimeout(keptTimer); keptTimer = 0; }
      const help = $("pm-hud-arrange-help");
      if (!help || !keptHelpPrev) return;
      help.textContent = keptHelpPrev;
      keptHelpPrev = "";
      help.removeAttribute?.("role");
      if (help.dataset) delete help.dataset.help;
      else help.removeAttribute?.("data-help");
    }
    function paintKeptNotice(text) {
      if (!text) return;
      const editor = $("pm-hl-kept");
      if (editor) editor.textContent = text;
      // The door help sits under ARRANGE HUD on SETTINGS, where Apply returns the player.
      const help = $("pm-hud-arrange-help");
      if (!help) return;
      if (!keptHelpPrev) keptHelpPrev = help.textContent || "";
      help.hidden = false;
      help.textContent = text;
      help.setAttribute?.("role", "status");
      if (help.dataset) help.dataset.help = "keep";
      else help.setAttribute?.("data-help", "keep");
      if (keptTimer) clearTimeout(keptTimer);
      keptTimer = typeof setTimeout === "function" ? setTimeout(() => { keptTimer = 0; clearKeptNotice(); }, 8000) : 0;
    }
    function finishDraft(accept) {
      if (!draftOpen) return;
      draftOpen = false;
      HudLayout.colors?.finish(accept);
      const kept = HudLayout.endArrangeDraft(accept, context.set, context.profile, initial[editSide],
        accept && changedOnAnotherSide(), bankMirrors[editSide], editSide === "off" ? "" : editSide);
      if (accept && kept === false) {
        const notice = HudLayout.keptLayoutNotice();
        after(notice);
        paintKeptNotice(notice);
        if (typeof LiveRegion !== "undefined") try { LiveRegion.say(notice, "save"); } catch (_) { /* announcing never blocks the keep */ }
      }
      if (accept) for (const [id, value] of Object.entries(visibilityDraft)) {
        if (id.startsWith("mode:")) HudElements.setShowIn(id.slice(5), value); else HudLayout.setVisibility(id, value);
      }
      if (accept && Object.keys(panelDraft).length) HudLayout.colors?.panels?.save(panelDraft);
      setPanelDraft({});
      history.length = 0; visibilityDraft = {};
      HudLayout.holdArrangePreview(false);
    }

    function setEditing(on, restore, accept = true, entry) {
      const was = editing;
      editing = !!on;
      if (editing !== was) focusGeneration++;
      if (editing && !was) {
        ensureBar();
        if (!draftOpen) {
          draftOpen = true;
          expanded = false; typing = false;
          toolSection = "place";
          referencePick.value = referenceAction.value = "";
          opener = entry?.opener || document.activeElement;
          context = { set: HudLayout.shown(), profile: HudLayout.profile() };
          history.length = 0; visibilityDraft = {};
          locks = {}; parked = {}; comparedEdges = {}; pickingRef = false;
          HudLayout.colors?.preview({});
          initial = {}; bankMirrors = {};
          HudLayout.holdArrangePreview(true);
        }
        clearKeptNotice();
        hideDialogs();
        reveal();
        for (const [, , sel] of ELEMENTS) { const el = document.querySelector(sel); if (el) el.setAttribute("data-hl-arr", ""); }
        document.body.setAttribute("data-hud-arrange", "1");
        document.documentElement.setAttribute?.("data-arrange-cutout-preview", guide);
        const side = entry?.side ?? document.documentElement.getAttribute?.("data-hud-island");
        selectIsland(side === "left" || side === "right" ? side : "off");
        HudLayout.apply?.();
        ghosts();
        // OVERTAKE / AERO / BRAKE BIAS are carried by the touch buttons: no box to arrange on touch (#5256).
        const touch = !!document.body.classList && !Dom.isDesktop();
        const rows = ELEMENTS.filter(([id]) => !(touch && TOUCH_CARRIED.includes(id)));
        if (!entry?.resume) selected = (rows.find(([id]) => visible(elOf(id))) || rows.find(([id]) => HudLayout.visibility(id)))?.[0] || null;
        colorElement = undefined;
        picker.textContent = "";
        for (const [id, label] of rows) {
          if (id !== "finish" && !visible(elOf(id)) && !HudLayout.visibility(id)) continue;
          const option = document.createElement("option"); option.value = id; option.textContent = label;
          picker.appendChild(option);
        }
        // Measure the visible toolbar after paintBar has filled its current text.
        bar.hidden = false;
        offering = true;   // checked on open only: a piece dragged off mid-edit is the player's choice
        after();
      }
      if (!editing && was) {
        if (typeof RetiredCard !== "undefined") RetiredCard.preview(false);
        flush();
        setExpandedPreview(false);
        if (reflow) { cancelAnimationFrame(reflow); reflow = 0; }
        document.body.removeAttribute("data-hud-arrange");
        document.body.removeAttribute("data-hud-edit-island");
        document.documentElement.removeAttribute?.("data-arrange-cutout-preview");
        for (const el of document.querySelectorAll("[data-hl-issue]")) el.removeAttribute("data-hl-issue");
        for (const [, , sel] of ELEMENTS) {
          const el = document.querySelector(sel);
          if (!el) continue;
          el.removeAttribute("data-hl-arr");
          el.removeAttribute("data-hl-arr-selected");
          el.removeAttribute("data-hl-arr-locked");
          el.removeAttribute("data-hl-parked");
          if (el.hasAttribute("data-hl-clash")) el.removeAttribute("data-hl-clash");
          if (el.hasAttribute("data-hl-off")) el.removeAttribute("data-hl-off");
        }
        if (hasEls() && HudElements.apply) HudElements.apply();   // the real hide list back
        conceal();
        if (preview) {
          if (preview.controls) previewControls(false);
          preview.hud.hidden = true;
          if (preview.title) preview.title.hidden = preview.titleHidden;
          preview = null;
        }
        if (restore === false) shown = null; else restoreDialogs();
        if (!entry?.suspend) finishDraft(accept);
        if (HudLayout.apply) HudLayout.apply();
        else HudLayout.fit();
        drag = null; pinch = null; pointers.clear();
        if (typeof GameHud !== "undefined" && GameHud && GameHud.invalidateFit) GameHud.invalidateFit();
      }
      if (bar) bar.hidden = !editing;
      if (editing && !was) focusAfterMirror(picker);
      const btn = $("pm-hud-arrange");
      if (btn) Dom.paintPressed(btn, editing);
      if (was && !editing && restore !== false) {
        const target = opener?.isConnected && opener !== document.body ? opener : btn;
        focusAfterMirror(target);
      }
    }

    /* The pause-card button is DockLayout.arrangeDoor's (eager): its first tap loads this file and calls
       create(G), so the toolbar (a UiLayers layer whose data-esc-close names hud-arrange-cancel) exists
       before the first edit. */
    ensureBar();

    /* ---- pointers ---- */
    const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
    /* Capture on the piece root, not the leaf under the finger: a leaf replaced mid-drag loses capture (#11315). */
    function capture(id, t, pid) {
      const el = elOf(id) || t;
      try { el.setPointerCapture && el.setPointerCapture(pid); } catch (_) { /* */ }
    }
    function onPointerDown(e) {
      if (!editing) return;
      const t = e.target;
      if (bar && bar.contains(t)) return;
      if (e.pointerType === "mouse" && e.button !== 0) {   // a right or middle press starts no drag (#11315)
        const dock = $("hud-dock");   // ...and still never drives the car through a touch control
        if (dock && dock.contains(t)) { e.preventDefault(); e.stopImmediatePropagation?.(); }
        return;
      }
      pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      // A small readout may only fit one fingertip. Keep the first finger's
      // selection when the second lands on the empty race surface.
      const background = t === document.body || t.id === "game" || t.id === "hud";
      const id = drag && !pinch && e.pointerType === "touch" && background ? drag.id : idAt(t);
      if (pickingRef && expanded && toolSection === "align" && id && id !== selected) {
        e.preventDefault(); e.stopImmediatePropagation?.();
        pickingRef = false; referencePick.value = id;
        after(labelOf(id) + " selected as the alignment reference.");
        return;
      }
      const dock = $("hud-dock");
      if (!id) {
        // A press on a touch control while arranging must not drive the car (THROTTLE = LATCH).
        if (dock && dock.contains(t)) { e.preventDefault(); if (e.stopImmediatePropagation) e.stopImmediatePropagation(); }
        return;
      }
      e.preventDefault();
      if (e.stopImmediatePropagation) e.stopImmediatePropagation();
      if (drag && drag.id === id && !pinch) {
        // Start from the current painted size, including any pending drag.
        paint();
        const p0 = pointers.get(drag.pid);
        pinch = { id, pid: e.pointerId, d0: p0 ? dist(p0, { x: e.clientX, y: e.clientY }) : 0, s0: drag.orig ? current(id).s : null };
        capture(id, t, e.pointerId);
        return;
      }
      if (drag) return;   // another finger must not switch the gesture to a different piece
      flush();
      selected = id;
      if (locked(id)) { after(labelOf(id) + " is locked for this edit."); return; }
      // The viewport is read once per gesture, never per pointermove; resize ends the drag (#10621).
      drag = { id, pid: e.pointerId, startX: e.clientX, startY: e.clientY, orig: null, wh: layoutWH() };
      pinch = null;
      capture(id, t, e.pointerId);
      const rects0 = rectsNow();
      paintBar(markClashes(rects0), undefined, rects0);
    }
    function onPointerMove(e) {
      if (!editing || !pointers.has(e.pointerId)) return;
      pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (pinch && (e.pointerId === pinch.pid || (drag && e.pointerId === drag.pid))) {
        const a = pointers.get(drag.pid), b = pointers.get(pinch.pid);
        if (!a || !b) return;
        const distance = dist(a, b);
        if (!pinch.d0) { pinch.d0 = distance; return; }
        if (!drag.orig && Math.abs(distance - pinch.d0) < 3) return;
        if (!drag.orig) { drag.pushed = remember(); drag.orig = dragOrig(drag.id, drag.wh); }
        pinch.s0 ??= drag.orig.s;
        queue(pinch.id, { s: pinchTo(pinch.s0, pinch.d0, distance) });
        return;
      }
      if (!drag || e.pointerId !== drag.pid) return;
      const dx = e.clientX - drag.startX, dy = e.clientY - drag.startY;
      if (!drag.orig) {
        if (Math.hypot(dx, dy) < 3) return;
        drag.pushed = remember(); drag.orig = dragOrig(drag.id, drag.wh);
      }
      queue(drag.id, dragTo(drag.orig, dx, dy, ...(drag.wh ||= layoutWH())));
    }
    function onPointerUp(e) {
      if (!editing) return;
      const last = pointers.get(e.pointerId);
      if (last && (last.x !== e.clientX || last.y !== e.clientY)) onPointerMove(e);
      paint();
      pointers.delete(e.pointerId);
      let ended = false;
      const pushed = !!(drag?.orig && drag.pushed);   // drop only an entry this drag pushed
      if (pinch && drag && (e.pointerId === pinch.pid || e.pointerId === drag.pid)) {
        const pid = e.pointerId === pinch.pid ? drag.pid : pinch.pid;
        const point = pointers.get(pid), id = drag.id;
        pinch = null;
        drag = point ? { id, pid, startX: point.x, startY: point.y, orig: drag.orig && current(id), pushed: drag.pushed } : null;
        ended = true;
      } else if (drag && e.pointerId === drag.pid) { drag = null; ended = true; }
      if (ended && !drag && pushed) dropIfUnchanged();   // a drag out and back leaves no undo entry
      if (ended) after();
    }
    document.addEventListener("pointerdown", onPointerDown, true);
    document.addEventListener("pointermove", onPointerMove, true);
    document.addEventListener("pointerup", onPointerUp, true);
    function cancelGesture(e) {
      if (!drag || (e.pointerId != null && e.pointerId !== drag.pid && e.pointerId !== pinch?.pid)) return;
      pending = null;
      paint();
      // Pop only an entry this drag pushed; otherwise the last entry already is the pre-drag layout (#11465).
      const previous = drag.orig && (drag.pushed ? history.pop() : history[history.length - 1]);
      if (previous) HudLayout.restoreSnapshot(context.set, context.profile, previous.layout);
      drag = null; pinch = null; pointers.clear(); after();
    }
    document.addEventListener("pointercancel", cancelGesture, true);
    // A capture lost because its element left the DOM is no cancel: the gesture goes on (#11315).
    document.addEventListener("lostpointercapture", (e) => { if (e.target?.isConnected !== false) cancelGesture(e); }, true);
    const watched = [$("pmsettings"), $("pausemenu")].filter(Boolean);
    if (watched.length && typeof MutationObserver !== "undefined") {
      const mo = new MutationObserver(() => { if (editing && watched.some((el) => !el.hidden)) requestClose(false, false); });
      for (const el of watched) mo.observe(el, { attributes: true, attributeFilter: ["hidden"] });
    }
    if (typeof MutationObserver !== "undefined") {
      const rotate = $("rotate-device");
      const mo = new MutationObserver(() => {
        if (!draftOpen) return;
        if (HudLayout.shown() !== context.set || HudLayout.profile() !== context.profile) requestClose(false);
        else if (rotate && rotate.getAttribute("aria-hidden") === "false") requestClose(false);
      });
      mo.observe(document.body, { attributes: true, attributeFilter: ["class", "data-hl-set"] });
      if (rotate) mo.observe(rotate, { attributes: true, attributeFilter: ["aria-hidden"] });
    }
    document.addEventListener("keydown", (e) => {
      if (!editing || e.defaultPrevented) return;
      const dirs = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
      if (dirs[e.key] && selected && e.target && e.target.id === "hud-arrange-move") {
        e.preventDefault(); e.stopPropagation();
        nudge(...dirs[e.key], e.shiftKey || coarse ? 5 : 1);
        return;
      }
      if (e.key !== "Escape") return;
      e.preventDefault();
      e.stopPropagation();
      requestClose(false);
    }, true);
    if (typeof window !== "undefined" && window.addEventListener) {
      const resize = () => {
        if (!editing) return;
        // Finish the old gesture before its coordinate system changes. Keep
        // the selection and saved camera/style; re-fit only the painted HUD.
        flush(); drag = null; pinch = null; pointers.clear();
        if (reflow) return;
        reflow = requestAnimationFrame(() => {
          reflow = 0;
          if (editing) { HudLayout.fit(); after(); }
        });
      };
      window.addEventListener("blur", cancelGesture);
      window.addEventListener("resize", resize, { passive: true });
      if (window.visualViewport) {
        window.visualViewport.addEventListener("resize", resize, { passive: true });
        window.visualViewport.addEventListener("scroll", resize, { passive: true });
      }
    }

    return Object.freeze({ setEditing, finishDraft, recoverOffScreen, isEditing: () => editing, selected: () => selected });
  }

  // Test seams: every member but create (tests/unit/hud-arrange.test.mjs;
  // TOUCH_CARRIED also tests/specs/hud-layout.spec.js). Runtime reads only create.
  return Object.freeze({ STEP, MIN_CLASH, BAR_H, TOUCH_CARRIED, dragTo, pinchTo, stepSize, paintedSize, clashes, auditPairs, offScreen, barSlot, fitBox, create });
})();
Object.freeze(HudArrange);
