/* Live touch layout toolbar, loaded on the first edit. */
const DockToolbar = (() => {
  "use strict";
  function create(G, { previewControls, schemeOf, getScheme, commitLayout, setEditSide, resetEditSide, hasOwnNotch, hasOtherNotch, copyNotchLayout, docks, measurePad, inboard, boundedControlXY, boundedXY, repaintDock, getShape, setShape, record, refreshScale, readLayout, restoreLayout, close, switchToHud, scalePrefs = G.store }) {
    const { $ } = G;
    const { sizeStep, SHAPES } = DockLayout;
    const labels = {
      "btn-steer-left": "Left arrow", "btn-steer-right": "Right arrow", "btn-throttle": "Gas", "btn-brake": "Brake",
      "btn-boost": "Boost", "btn-ot": "Overtake", "btn-aero": "Active aero",
      "shift-up": "Shift up", "shift-down": "Shift down", "tear-off-btn": "Tear-off",
    };
    const TEAR = "tear-off-btn", BUTTONS = ".touchbtn, #" + TEAR;   // TEAR sits on <body>, outside the docks and "All buttons"
    const pedals = ["btn-throttle", "btn-brake"], actions = ["btn-boost", "btn-ot", "btn-aero"];
    const targets = { steer: ["btn-steer-left", "btn-steer-right"], drive: [...pedals, ...actions], pedals, actions };
    // The controls are static shell nodes. Reparenting a group for a new steering scheme retains them.
    const controls = [$("btn-steer-left"), $("btn-steer-right"), $("btn-throttle"), $("btn-brake"),
      $("btn-boost"), $("btn-ot"), $("btn-aero"), $("shift-up"), $("shift-down")];
    const byId = new Map(controls.filter(Boolean).map(node => [node.id, node]));
    const bankName = side => side === "off" ? "Shared" : "Notch " + side;
    const steeringName = { tilt: "Tilt steering", buttons: "Button steering", touch: "Touch steering" };
    let target = "all", reference = "", section = "size", shown = null, opener = null, preview = null;
    let focusGeneration = 0;
    let editBar = null, doneBtn = null, toolsButton = null, toolsPanel, sectionPicker, actionRow, status, scope, notch, expanded = false, visible = false;
    let hideSeparate = () => {};
    let initial, current;
    let linked = false, testing = false, guide = "idle", lastHandoff = "";
    let sizeField = null;
    const numbers = {};   // key -> { nodes, field }: the − / value / unit / + groups
    const contacts = new Map();
    const pairOf = id => [targets.steer, pedals].find(pair => pair.includes(id));
    const history = [];
    const scaleKeys = ["hudScale", "hudBtnScale", "hudBotKeep"];
    const snapshot = () => ({ side: notch.value, layout: readLayout(), shape: getShape(), scales: Object.fromEntries(scaleKeys.map(key => [key, scalePrefs?.get(key, null)])) });
    const equal = (a, b) => JSON.stringify(a) === JSON.stringify(b);
    function remember() {
      const next = snapshot();
      if (equal(next, current)) return;
      history.push(current);
      if (history.length > 50) history.shift();
      current = next;
    }
    function restore(state, restoreSide = true) {
      if (restoreSide) selectPreset(state.side);
      restoreLayout(state.layout);
      if (state.shape !== getShape()) setShape(state.shape);
      const scale = state.scales;
      const changed = scaleKeys.filter(key => !equal(scalePrefs?.get(key, null), scale[key]));
      for (const key of changed) scalePrefs?.set(key, scale[key]);
      if (changed.length) refreshScale();
      current = state;
      G.refreshHud?.(true);
      paintBar();
    }
    // VisorGrime builds TEAR on the first helmet-view frame and hides it elsewhere: show it, or a stand-in it
    // adopts later, while the editor is open, then hand its real state back.
    function sampleTear(on) {
      if (typeof document === "undefined" || !document.body?.appendChild) return;
      let el = $("tear-off-btn");
      if (!el) {
        if (!on) return;
        el = document.createElement("button");
        el.id = TEAR; el.type = "button"; el.textContent = "TEAR 3";
        document.body.appendChild(el);
      }
      byId.set(TEAR, el);
      const live = typeof VisorGrime !== "undefined" ? VisorGrime.stats() : null;
      el.hidden = !on && !live?.shown;
      el.disabled = !on && !!live && live.layers <= 0;   // a spent button must still take the drag
    }
    const sideOf = (id, pads) => id === TEAR ? "T" : pads.L?.contains(byId.get(id)) ? "L" : "R";
    const inNotchPreset = () => notch && notch.value !== "off";
    const available = el => el && !el.hidden && !el.parentElement?.hidden;
    function selectPreset(side) {
      notch.value = side;
      notch.setAttribute("data-notch-guide", side);
      setEditSide(side);
    }
    function targetButtons() {
      if (target === "all" && inNotchPreset()) return controls.filter(available).map(el => el.id);
      if (linked && pairOf(target)) return pairOf(target);
      return targets[target] || (labels[target] ? [target] : []);
    }
    function moveButton(id, dx, dy) {
      const pads = docks(), side = pads.L?.contains(byId.get(id)) ? "L" : "R", pad = measurePad(pads);
      const from = boundedControlXY(null, side, pad, id, true);
      return boundedControlXY({ x: from.x + dx * inboard(side) / pad.w, y: from.y - dy / pad.h }, side, pad, id);
    }
    function pairGap(gap) {
      const [gas, brake] = pedals.map(id => byId.get(id));
      if (![gas, brake].every(available)) return;
      const lower = actionRect(gas), upper = actionRect(brake);
      if (upper.top >= lower.top || upper.left >= lower.right || lower.left >= upper.right) return;
      const before = readLayout();
      Object.assign(record(brake.id), moveButton(brake.id, lower.right - upper.right, lower.top - gap - upper.bottom));
      repaintDock();
      const next = actionRect(brake), bottom = actionRect(gas);
      const touchesAction = actionButtons().filter(available).some(el => {
        const r = actionRect(el);
        return r.left < next.right && next.left < r.right && r.top < next.bottom && next.top < r.bottom;
      });
      if (touchesAction || Math.abs(bottom.top - next.bottom - gap) > 1 || Math.abs(bottom.right - next.right) > 1) {
        restoreLayout(before);
        status.textContent = "The pedal gap would hit an action button or the safe edge.";
        status.hidden = false;
        return;
      }
      commitLayout();
    }
    function lineUpPair() {
      if (target === "pedals" || pedals.includes(target)) {
        if (!pedals.every(id => available(byId.get(id)))) return;
        const [gas, brake] = pedals.map(id => actionRect(byId.get(id)));
        pairGap(Math.max(4, gas.top - brake.bottom));
        return;
      }
      const [left, right] = targets.steer.map(id => byId.get(id));
      if (![left, right].every(available)) return;
      const offset = actionRect(left).bottom - actionRect(right).bottom;
      if (Math.abs(offset) < alignmentTolerance) return;
      Object.assign(record(right.id), moveButton(right.id, 0, offset));
      commitLayout();
    }
    // [selected edge, reference edge, axis, gap px]: an edge match, or a Place that leaves ARRANGE HUD's 6 px gap.
    const alignments = {
      left: ["left", "left", "x", 0], right: ["right", "right", "x", 0], top: ["top", "top", "y", 0], bottom: ["bottom", "bottom", "y", 0],
      above: ["bottom", "top", "y", -6], below: ["top", "bottom", "y", 6], "left-of": ["right", "left", "x", -6], "right-of": ["left", "right", "x", 6],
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
        const [from, to, axis, gap] = edge, delta = b[to] + gap - a[from];
        if (Math.abs(delta) < alignmentTolerance) return;
        const d = docks(), side = sideOf(target, d), pad = measurePad(d);
        const previous = boundedControlXY(null, side, pad, target, true);
        const pixelsPerUnit = axis === "x" ? inboard(side) * pad.w : -pad.h;
        const bounded = boundedControlXY({ ...previous, [axis]: previous[axis] + delta / pixelsPerUnit }, side, pad, target);
        if (Math.abs((bounded[axis] - previous[axis]) * pixelsPerUnit) >= alignmentTolerance) changes[axis] = bounded[axis];
      }
      if (!Object.keys(changes).length) return;
      Object.assign(record(target), changes);
      commitLayout();
    }
    const actionButtons = () => actions.map(id => byId.get(id));
    const actionRect = el => typeof CssZoom !== "undefined" ? CssZoom.viewportRect(el) : el.getBoundingClientRect();
    const hasArea = rect => rect.width > 0 && rect.height > 0;
    function arrowGap() {   // the painted px between the steering arrows, or null
      const [a, b] = targets.steer.map(id => byId.get(id));
      if (!available(a) || !available(b)) return null;
      const l = actionRect(a), r = actionRect(b);
      return Math.max(0, r.left - l.right, l.left - r.right);
    }
    function pedalGapNow() {   // the painted px from Brake's bottom to Gas's top when Brake sits above Gas, or null
      const [gas, brake] = pedals.map(id => byId.get(id));
      if (!available(gas) || !available(brake)) return null;
      const lower = actionRect(gas), upper = actionRect(brake);
      return upper.top < lower.top && upper.left < lower.right && lower.left < upper.right ? Math.max(0, lower.top - upper.bottom) : null;
    }
    function spaceActions() {
      const report = message => { status.textContent = message; status.hidden = !message; };
      const buttons = actionButtons();
      if (!buttons.every(available)) return report("Show all three race actions to space them.");
      const boxes = buttons.map(el => ({ el, rect: actionRect(el) }));
      if (!boxes.every(({ rect }) => hasArea(rect))) return report("Show all three race actions to space them.");
      let overlapping = false;
      for (const [axis, start, end, crossStart, crossEnd] of [
        ["x", "left", "right", "top", "bottom"], ["y", "top", "bottom", "left", "right"],
      ]) {
        // Rows and columns can share a center line or either outside edge.
        const linedUp = [rect => rect[crossStart], rect => rect[crossEnd],
          rect => (rect[crossStart] + rect[crossEnd]) / 2].some(project => {
          const edges = boxes.map(({ rect }) => project(rect));
          return Math.max(...edges) - Math.min(...edges) <= alignmentTolerance;
        });
        if (!linedUp) continue;
        const [first, middle, last] = boxes.slice().sort((a, b) => a.rect[start] - b.rect[start]);
        const before = middle.rect[start] - first.rect[end], after = last.rect[start] - middle.rect[end];
        if (before < 0 || after < 0) { overlapping = true; continue; }
        if (Math.abs(after - before) <= alignmentTolerance) return report("The gaps are already even.");
        const delta = (after - before) / 2;
        const d = docks(), side = d.L?.contains(middle.el) ? "L" : "R", pad = measurePad(d), id = middle.el.id;
        const from = boundedControlXY(null, side, pad, id, true);
        const pixelsPerUnit = axis === "x" ? inboard(side) * pad.w : -pad.h;
        const next = from[axis] + delta / pixelsPerUnit;
        const bounded = boundedControlXY({ ...from, [axis]: next }, side, pad, id);
        const blocked = "Even gaps would hit the safe edge.";
        if (Math.abs((bounded[axis] - next) * pixelsPerUnit) > 1e-6) return report(blocked);
        const saved = readLayout();
        record(id)[axis] = bounded[axis];
        repaintDock();
        // The repaint can also refit the whole dock or clear the cutout.
        const painted = [first, middle, last].map(({ el }) => actionRect(el));
        const moved = [first, middle, last].some(({ rect }, index) => {
          const shift = index === 1 ? delta : 0;
          return [start, end, crossStart, crossEnd].some(edge => {
            const expected = rect[edge] + (edge === start || edge === end ? shift : 0);
            return Math.abs(painted[index][edge] - expected) > alignmentTolerance;
          });
        });
        const gap1 = painted[1][start] - painted[0][end], gap2 = painted[2][start] - painted[1][end];
        if (moved || Math.abs(gap2 - gap1) > alignmentTolerance) { restoreLayout(saved); return report(blocked); }
        commitLayout();
        return report("Race actions spaced evenly.");
      }
      report(overlapping ? "Separate the overlapping race actions first." : "Line up the race actions in one row or column first.");
    }
    const rectsOverlap = (a, b) => a.right > b.left && a.left < b.right && a.bottom > b.top && a.top < b.bottom;
    function paintedControls() {
      return [...byId.values()].filter(el => available(el) && typeof el.getBoundingClientRect === "function" && hasArea(actionRect(el)));
    }
    function overlappingControls() {
      const nodes = paintedControls();
      for (let i = 0; i < nodes.length; i++) {
        const a = actionRect(nodes[i]);
        for (let j = i + 1; j < nodes.length; j++) {
          if (rectsOverlap(a, actionRect(nodes[j]))) return true;
        }
      }
      return false;
    }
    let overlapHold = false;
    hideSeparate = () => {
      const button = editBar?.querySelector("[data-k=separate]");
      if (button) button.hidden = true;
      overlapHold = false;
    };
    function onDone() {
      if (overlappingControls() && !overlapHold) {
        overlapHold = true;
        status.textContent = "Controls overlap.";
        status.hidden = false;
        const button = editBar.querySelector("[data-k=separate]");
        if (button) button.hidden = false;
        return;
      }
      hideSeparate();
      close();
    }
    function separateControls() {
      const report = message => { status.textContent = message; status.hidden = !message; };
      if (!overlappingControls()) {
        hideSeparate();
        if (actionButtons().every(el => available(el) && hasArea(actionRect(el)))) return spaceActions();
        return report("No controls overlap.");
      }
      const saved = readLayout();
      const gap = 6;
      const shiftControl = (id, dx, dy) => {
        const el = byId.get(id), before = actionRect(el);
        Object.assign(record(id), moveButton(id, dx, dy));
        repaintDock();
        const after = actionRect(el);
        return Math.hypot(after.left - before.left, after.top - before.top) > 0.5;
      };
      const separatePair = (mover, other, nodes) => {
        const a = actionRect(other), b = actionRect(mover);
        const overlapX = Math.min(a.right, b.right) - Math.max(a.left, b.left);
        const overlapY = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
        const leftFirst = (b.left + b.right) / 2 < (a.left + a.right) / 2;
        const upFirst = (b.top + b.bottom) / 2 < (a.top + a.bottom) / 2;
        const xMoves = leftFirst
          ? [[(a.left - gap) - b.right, 0], [(a.right + gap) - b.left, 0]]
          : [[(a.right + gap) - b.left, 0], [(a.left - gap) - b.right, 0]];
        const yMoves = upFirst
          ? [[0, (a.top - gap) - b.bottom], [0, (a.bottom + gap) - b.top]]
          : [[0, (a.bottom + gap) - b.top], [0, (a.top - gap) - b.bottom]];
        const candidates = overlapX <= overlapY ? [...xMoves, ...yMoves] : [...yMoves, ...xMoves];
        const start = readLayout();
        let partial = null;
        for (const [dx, dy] of candidates) {
          restoreLayout(start);
          repaintDock();
          if (!shiftControl(mover.id, dx, dy)) continue;
          const next = actionRect(mover);
          if (rectsOverlap(next, actionRect(other))) continue;
          if (!nodes.some(el => el !== mover && rectsOverlap(next, actionRect(el)))) return true;
          if (!partial) partial = readLayout();
        }
        if (partial) { restoreLayout(partial); repaintDock(); return true; }
        restoreLayout(start);
        repaintDock();
        return false;
      };
      for (let step = 0; step < 16 && overlappingControls(); step++) {
        const nodes = paintedControls();
        let moved = false;
        for (let i = 0; i < nodes.length && !moved; i++) {
          for (let j = i + 1; j < nodes.length; j++) {
            if (!rectsOverlap(actionRect(nodes[i]), actionRect(nodes[j]))) continue;
            moved = separatePair(nodes[j], nodes[i], nodes) || separatePair(nodes[i], nodes[j], nodes);
            break;
          }
        }
        if (!moved) break;
      }
      if (overlappingControls()) {
        restoreLayout(saved);
        return report("Could not separate the overlapping controls.");
      }
      commitLayout();
      hideSeparate();
      if (actionButtons().every(el => available(el) && hasArea(actionRect(el)))) {
        const boxes = actionButtons().map(actionRect);
        const still = boxes.some((a, i) => boxes.slice(i + 1).some(b => rectsOverlap(a, b)));
        if (!still) return spaceActions();
      }
      report("Controls separated.");
    }
    // Typed and stepped sizes: a % is the stored share, a px the painted extent (size and width read the width).
    // Step "" is Auto: the shipped steps (10 % size grid, 5 % width or height, 2 px moves and gaps).
    let stepChoice = "";
    const stepOr = auto => stepChoice ? Number(stepChoice) : auto;
    const { round2 } = ArrangeNumber;
    const pctOf = (id, key) => getScheme().controls?.[id]?.[key] || 100;
    const pxOf = (id, key) => { const el = byId.get(id), r = available(el) ? actionRect(el) : null; return r && (key === "height" ? r.height : r.width); };
    const valueOf = (id, key, unit) => unit === "px" ? pxOf(id, key) : pctOf(id, key);
    function writeValue(id, key, value, unit) {
      const pct = pctOf(id, key), px = unit === "px" ? pxOf(id, key) : 1;
      if (!(px > 0)) return;
      record(id)[key] = round2(Math.min(175, Math.max(50, unit === "px" ? pct * value / px : value)));
    }
    function common(key, unit) {
      const values = targetButtons().map(id => valueOf(id, key, unit)).filter(Number.isFinite);
      return values.length && values.every(v => Math.abs(v - values[0]) < 0.5) ? values[0] : null;
    }
    const useGlobal = () => target === "all" && !inNotchPreset();
    const refWidth = () => { const id = controls.find(available)?.id; return id ? pxOf(id, "width") : 0; };
    function setGlobalScale(value, unit) {
      const el = $("pm-btnscale");
      if (!el) return;
      const pct = unit === "px" ? (refWidth() > 0 ? +el.value * value / refWidth() : +el.value) : value;
      el.value = String(Math.min(+el.max || 300, Math.max(+el.min || 40, round2(pct))));
      el.dispatchEvent(new Event("input", { bubbles: true }));
      // The editor runs over a PAUSED race, where the HUD tick returns before
      // the fit: force one so the dock caps (and repaints) at the new size now,
      // then re-run the slider's paint so its "fits N%" reads the fresh cap.
      if (G.refreshHud) G.refreshHud(true);
      el.dispatchEvent(new Event("input", { bubbles: true }));
      remember();
      paintBar();
    }
    function setSizes(key, value, unit) {
      if (key === "size" && useGlobal()) return setGlobalScale(value, unit);
      for (const id of targetButtons()) writeValue(id, key, value, unit);
      commitLayout();
    }
    function stepDimension(key, dir, unit) {
      const step = stepOr(5);
      for (const id of targetButtons()) {
        const v = valueOf(id, key, unit);
        if (Number.isFinite(v)) writeValue(id, key, v + dir * step, unit);
      }
      commitLayout();
    }
    function stepSize(dir) {
      const step = stepOr(0), unit = sizeField.unit();
      if (!useGlobal()) {
        if (step) return stepDimension("size", dir, unit);
        for (const id of targetButtons()) {
          const button = record(id);
          button.size = sizeStep(button.size || 100, dir, 50, 175);
        }
        commitLayout();
        return;
      }
      const el = $("pm-btnscale");
      if (!el) return;
      if (step) setGlobalScale((unit === "px" ? refWidth() : +el.value) + dir * step, unit);
      else setGlobalScale(sizeStep(+el.value, dir, +el.min || 40, +el.max || 300), "%");
    }
    // Measure one common screen-space delta so a group keeps its spacing at a safe edge.
    function nudgeSelection(dx, dy, step = 2) {
      const pads = docks(), pad = measurePad(pads);
      const ids = target === "all" ? controls.filter(Boolean).map(el => el.id) : targetButtons();
      const members = ids.filter(id => available(byId.get(id))).map(id => {
        const side = sideOf(id, pads);
        return { id, side, from: boundedControlXY(getScheme().controls?.[id], side, pad, id, true) };
      });
      let x = dx * step / pad.w, y = -dy * step / pad.h;
      for (const { id, side, from } of members) {
        const next = boundedControlXY({ x: from.x + x * inboard(side), y: from.y + y }, side, pad, id);
        if (dx) x = (next.x - from.x) * inboard(side);
        if (dy) y = next.y - from.y;
      }
      if ((!x && !y) || !members.length) return;
      for (const { id, side, from } of members) {
        const edit = record(id);
        if (dx) edit.x = from.x + x * inboard(side);
        if (dy) edit.y = from.y + y;
      }
      commitLayout();
    }
    function paintBar() {
      if (!editBar) return;
      toolsButton.setAttribute("aria-expanded", String(expanded));
      toolsButton.textContent = expanded ? "Close tools" : "Tools";
      toolsButton.setAttribute("aria-label", toolsButton.textContent + ". Arrow keys move the selected controls");
      toolsPanel.hidden = !expanded || testing;
      // The open tools cover TEAR's default spot at the top: work from the bottom edge while it is up there.
      const tear = visible && expanded && !testing && target === TEAR && available(byId.get(TEAR)) && actionRect(byId.get(TEAR));
      if (tear && tear.top + tear.height / 2 < DockLayout.usablePad(document.documentElement).vh / 2) editBar.setAttribute("data-low", "");
      else editBar.removeAttribute?.("data-low");
      if (testing) editBar.setAttribute("data-testing", "");
      else editBar.removeAttribute?.("data-testing");
      const field = key => editBar.querySelector("[data-k=" + key + "]");
      field("test").textContent = testing ? "End test" : "Test controls";
      Dom.paintPressed(field("test"), testing);
      Dom.paintPressed(field("link"), linked);
      field("cutout").value = guide;
      const scheme = getScheme();
      const options = field("target").options || [];
      for (const option of options) {
        const node = byId.get(option.value);
        option.disabled = option.hidden = labels[option.value] ? !available(node)
          : option.value === "steer" && schemeOf() !== "buttons";
      }
      if (Array.from(options).some(option => option.value === target && option.hidden)) target = "all";
      const ids = targetButtons();
      const canAlign = !!labels[target] && !(linked && pairOf(target));
      const own = inNotchPreset() && hasOwnNotch?.(), other = inNotchPreset() && hasOtherNotch?.();
      const bank = bankName(notch.value) + (inNotchPreset() && !own ? " (follows Shared)" : "");
      const scopeText = ["Touch draft", bank, steeringName[schemeOf()], notch.value === "off" ? "Both orientations" : "Landscape"].join(" · ");
      if (scope.textContent !== scopeText) scope.textContent = scopeText;
      if (section === "presets" && !own && !other) section = "size";
      for (const option of sectionPicker.options || []) {
        if (option.value === "presets") option.disabled = !own && !other;
      }
      sectionPicker.value = section;
      const sizing = expanded && section === "size", shaping = expanded && section === "shape";
      const aligning = expanded && section === "align" && canAlign;
      const presets = expanded && section === "presets";
      actionRow.setAttribute("aria-label", sectionPicker.options?.[sectionPicker.selectedIndex]?.textContent || "Arrange controls");
      field("alignHint").hidden = !expanded || section !== "align" || canAlign;
      for (const k of ["left", "right", "up", "down"]) field(k).hidden = !sizing;
      field("step").hidden = !sizing && !shaping;
      field("step").value = stepChoice;
      const showNumber = (key, on) => { for (const node of numbers[key].nodes) node.hidden = !on; if (on) numbers[key].field.paint(); };
      showNumber("size", sizing);
      field("shape").hidden = !shaping;
      field("undo").hidden = !expanded;
      field("undo").disabled = !history.length;
      showNumber("gap", shaping && target === "steer");
      field("link").hidden = !shaping;
      field("lineUpPair").hidden = !shaping || (!targets.steer.includes(target) && !pedals.includes(target) && target !== "steer" && target !== "pedals");
      showNumber("pedalGap", shaping && (target === "pedals" || pedals.includes(target)));
      field("roundActions").hidden = !shaping || target !== "actions";
      field("cutout").hidden = !shaping;
      field("layout").hidden = !shaping || target !== "drive";
      field("evenGaps").hidden = !shaping || target !== "actions"
        || !actionButtons().every(el => available(el) && hasArea(actionRect(el)));
      field("reset").hidden = !sizing || target === "all";
      const reset = field("resetPreset");
      reset.hidden = !presets || !own;
      reset.textContent = "Use Shared for " + bankName(notch.value);
      const copy = field("copyPreset"), otherSide = notch.value === "left" ? "right" : "left";
      copy.textContent = "Copy " + bankName(otherSide) + " to " + bankName(notch.value);
      copy.hidden = !presets || !other;
      field("target").value = target;
      const referenceSelect = field("reference"), alignTool = field("alignTool");
      referenceSelect.hidden = alignTool.hidden = field("applyAlignment").hidden = !aligning;
      for (const option of referenceSelect.options || []) {
        option.disabled = option.hidden = !!option.value && (option.value === target || !available(byId.get(option.value)));
      }
      if (reference === target || !available(byId.get(reference))) reference = "";
      referenceSelect.value = reference;
      if (!reference) alignTool.value = "";
      alignTool.disabled = !reference;
      field("applyAlignment").disabled = !reference || !alignTool.value;
      field("layout").value = scheme.layout || "";
      const same = (key, fallback) => {
        const values = ids.map(id => scheme.controls?.[id]?.[key] || fallback);
        return values.every(value => value === values[0]) ? values[0] : null;
      };
      for (const axis of ["width", "height"]) showNumber(axis, shaping && !!ids.length);
      const buttonShape = same("shape", "auto");
      field("shape").value = useGlobal() ? getShape() : buttonShape || "";
      for (const id of Object.keys(labels)) {
        const el = byId.get(id);
        if (visible && available(el) && (target === "all" ? id !== TEAR : ids.includes(id))) el.setAttribute("data-dock-selected", "");
        else el?.removeAttribute("data-dock-selected");
      }
    }
    // The editor's floating toolbar: SIZE − / + and SHAPE change the controls
    // in place, on the race HUD, while the player can see them (the SETTINGS
    // rows are hidden during the edit). Apply retains the existing button id.
    function ensureDone() {
      if (doneBtn || typeof document === "undefined" || !document.createElement || !document.body || !document.body.appendChild) return;
      editBar = document.createElement("div");
      editBar.id = "dock-edit-bar";
      editBar.setAttribute("role", "toolbar");
      editBar.setAttribute("aria-label", "Arrange touch controls");
      editBar.setAttribute("data-esc-close", "dock-edit-cancel");
      scope = document.createElement("span");
      scope.className = "arrange-scope";
      editBar.appendChild(scope);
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
      select("target", "Edit control or group", [["all", "All buttons"], ["steer", "Steering buttons"], ["drive", "Driving buttons"], ["pedals", "Gas + Brake"], ["actions", "Race actions"], ...Object.entries(labels)], value => {
        target = value; paintBar();
      });
      notch = select("notch", "Layout to edit",
        ["off", "left", "right"].map(side => [side, bankName(side)]), side => {
          cancelDrag();
          selectPreset(side);
          current = snapshot();
          paintBar();
        });
      toolsButton = mk("tools", "Tools", "Open or close layout tools. Arrow keys move the selected controls", () => { expanded = !expanded; paintBar(); });
      toolsButton.setAttribute("aria-controls", "dock-edit-tools");
      toolsButton.setAttribute("data-arrows", "own");
      mk("test", "Test controls", "Test controls without driving the car", () => {
        cancelDrag(); testing = !testing; contacts.clear(); lastHandoff = ""; paintTest(); paintBar();
      });
      if (switchToHud) {
        Dom.paintPressed(mk("switch", "HUD", "Arrange HUD panels", async () => {
          const button = editBar.querySelector("[data-k=switch]"), generation = focusGeneration;
          const active = () => visible && generation === focusGeneration;
          button.disabled = true;
          const switched = await switchToHud(() => ({ side: notch.value, opener }), active);
          button.disabled = false;
          if (!switched && active()) {
            status.textContent = "Could not open HUD tools. Tap HUD to retry.";
            status.hidden = false;
            button.focus?.();
          }
        }), false);
      }
      mk("cancel", "Cancel", "Cancel arrangement edits", () => close(false)).id = "dock-edit-cancel";
      doneBtn = mk("done", "Apply", "Apply arrangement edits", onDone);
      doneBtn.id = "dock-edit-done";
      const separateBtn = mk("separate", "Separate", "Separate overlapping controls", separateControls);
      separateBtn.hidden = true;
      toolsPanel = document.createElement("div");
      toolsPanel.id = "dock-edit-tools";
      toolsPanel.className = "pane";
      editBar.appendChild(toolsPanel);
      row = toolsPanel;
      sectionPicker = select("section", "Touch arrange tool", [["size", "Move & size"], ["shape", "Shape & spacing"],
        ["align", "Align"], ["presets", "Layouts"]], value => { section = value; paintBar(); });
      sectionPicker.id = "dock-edit-section";
      actionRow = document.createElement("div");
      actionRow.id = "dock-edit-instruments";
      actionRow.setAttribute("role", "group");
      toolsPanel.appendChild(actionRow);
      row = actionRow;
      for (const [key, arrow, dx, dy] of [["left", "←", -1, 0], ["right", "→", 1, 0], ["up", "↑", 0, -1], ["down", "↓", 0, 1]]) {
        mk(key, arrow, "Move selected controls " + key, () => nudgeSelection(dx, dy, stepOr(2)));
      }
      select("step", "Step for moves and sizes", ArrangeNumber.STEPS, value => {
        stepChoice = value; paintBar();
      });
      // − / typed value / unit / +: one group per number (see ArrangeNumber.field).
      const number = (key, label, units, get, set, step, clear) => {
        const less = mk(key + "Less", "−", "Decrease " + label.toLowerCase(), () => step(-1));
        const field = ArrangeNumber.field({ key, label, units, get, set, clear });
        actionRow.appendChild(field.input); actionRow.appendChild(field.unitEl);
        numbers[key] = { nodes: [less, field.input, field.unitEl, mk(key + "More", "+", "Increase " + label.toLowerCase(), () => step(1))], field };
        return field;
      };
      const hint = document.createElement("span");
      hint.dataset.k = "alignHint";
      hint.textContent = "Select one button to align.";
      actionRow.appendChild(hint);
      select("reference", "Reference button", [["", "Reference button"], ...Object.entries(labels)], value => {
        reference = value; paintBar();
      });
      const alignTool = select("alignTool", "Align or match the selected button", [
        ["", "Align or match"], ["left", "Align left edges"], ["right", "Align right edges"],
        ["top", "Align top edges"], ["bottom", "Align bottom edges"], ["above", "Place above"], ["below", "Place below"],
        ["left-of", "Place left of"], ["right-of", "Place right of"], ["width", "Match width"],
        ["height", "Match height"], ["size", "Match size"],
      ], paintBar);
      mk("applyAlignment", "Align", "Apply alignment or match dimensions", () => alignOrMatch(alignTool.value));
      number("gap", "Arrow gap", ["px"], () => getScheme().gap ?? null, value => {
        getScheme(true).gap = round2(Math.min(80, Math.max(0, value)));
        commitLayout();
      }, dir => {
        const scheme = getScheme(true), from = scheme.gap ?? arrowGap();
        if (from == null) return;
        scheme.gap = round2(Math.min(80, Math.max(0, from + dir * stepOr(2))));
        commitLayout();
      }, () => { delete getScheme(true).gap; commitLayout(); });
      mk("link", "Link pairs", "Edit the selected steering or pedal pair together", () => { linked = !linked; paintBar(); });
      mk("lineUpPair", "Line up pair", "Line up the current steering or pedal pair", lineUpPair);
      number("pedalGap", "Pedal gap", ["px"], pedalGapNow, value => pairGap(Math.max(0, value)), dir => {
        const from = pedalGapNow();
        if (from != null) pairGap(Math.max(0, round2(from + dir * stepOr(2))));
      });
      mk("roundActions", "Round actions", "Round only Boost, Overtake and Active Aero", () => {
        for (const id of actions) record(id).shape = "round";
        commitLayout();
      });
      select("cutout", "Cutout clearance preview", [["idle", "Idle island"], ["expanded", "Expanded island"], ["safe", "Browser safe area"]], value => {
        guide = value; document.documentElement.setAttribute("data-arrange-cutout-preview", guide);
      });
      select("layout", "Driving button layout", DockLayout.DRIVE_LAYOUTS, value => {
        const scheme = getScheme(true);
        if (value) scheme.layout = value; else delete scheme.layout;
        commitLayout();
      });
      for (const axis of ["width", "height"]) {
        const label = axis === "width" ? "Width" : "Height";
        number(axis, label, ["%", "px"], unit => common(axis, unit), (value, unit) => setSizes(axis, value, unit),
          dir => stepDimension(axis, dir, numbers[axis].field.unit()));
      }
      const smaller = mk("smaller", "−", "Smaller buttons", () => stepSize(-1));
      sizeField = ArrangeNumber.field({ key: "size", label: "Size", units: ["%", "px"], set: (value, unit) => setSizes("size", value, unit),
        get: unit => !useGlobal() ? common("size", unit) : unit === "px" ? refWidth() || null : +($("pm-btnscale")?.value ?? NaN) });
      actionRow.appendChild(sizeField.input); actionRow.appendChild(sizeField.unitEl);
      numbers.size = { nodes: [smaller, sizeField.input, sizeField.unitEl, mk("bigger", "+", "Bigger buttons", () => stepSize(1))], field: sizeField };
      const shapes = [["", "Mixed shapes", true], ...SHAPES.map(([value, label]) => [value, "Shape · " + label.toLowerCase()])];
      select("shape", "Button shape", shapes, value => {
        if (target === "all" && !inNotchPreset()) { setShape(value); remember(); paintBar(); return; }
        for (const id of targetButtons()) record(id).shape = value;
        commitLayout();
      });
      mk("evenGaps", "Even gaps", "Even gaps between race actions", spaceActions);
      mk("copyPreset", "", "", () => {
        const source = notch.value === "left" ? "right" : "left";
        copyNotchLayout();
        status.textContent = bankName(source) + " staged for " + bankName(notch.value) + ".";
        status.hidden = false;
      });
      mk("resetPreset", "", "", () => {
        resetEditSide();
        status.textContent = bankName(notch.value) + " will follow Shared on Apply.";
        status.hidden = false;
      });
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
      row = toolsPanel;
      mk("undo", "Undo", "Undo last touch layout edit", () => { if (history.length) restore(history.pop()); });
      status = document.createElement("span");
      status.id = "dock-edit-status";
      status.setAttribute("role", "status");
      status.hidden = true;
      editBar.appendChild(status);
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
    function paintTest() {
      if (!status) return;
      const active = [...contacts.values()];
      for (const el of byId.values()) {
        if (active.some(contact => contact.id === el.id)) el.setAttribute("data-dock-test-contact", "");
        else el.removeAttribute("data-dock-test-contact");
      }
      status.hidden = !testing;
      status.textContent = testing ? [active.map(({ id, level }) => labels[id] + " " + Math.round(level * 100) + "%").join(" · ") || "Press or slide across the controls",
        lastHandoff].filter(Boolean).join(" · ") : "";
    }
    function testContact(id, event, crossing = false) {
      const type = { "btn-throttle": "gas", "btn-brake": "brake", "btn-steer-left": "left", "btn-steer-right": "right" }[id];
      const pedal = pedals.includes(id), el = byId.get(id);
      const profile = type && PedalTravel.contactProfile(type, undefined, crossing && !pedal ? null : event, el, crossing);
      const tracked = !!profile && (!!profile.sliderEdge || !crossing || profile.trackCrossover || profile.slide === "response");
      const ramp = crossing && pedal && !profile.sliderEdge && profile.slide === "ease";
      const level = profile?.sliderEdge ? PedalTravel.sliderLevel(profile, event)
        : ramp ? PedalTravel.MIN : tracked ? PedalTravel.level(profile, 0) : 1;
      const contact = { id, x: event.clientX, y: event.clientY, level, profile, tracked, ramp };
      contacts.set(event.pointerId, contact);
      if (tracked && !ramp && !profile.sliderEdge) PedalTravel.buildOnHold(contact, () => contacts.get(event.pointerId) === contact, value => {
        contact.level = value; paintTest();
      });
      paintTest();
    }
    function moveTestContact(e, contact) {
      const sibling = pairOf(contact.id)?.find(id => id !== contact.id);
      const hit = document.elementFromPoint?.(e.clientX, e.clientY)?.closest?.(".touchbtn")?.id;
      if (hit && hit === sibling && available(byId.get(hit))) {
        lastHandoff = labels[contact.id] + " → " + labels[hit];
        testContact(hit, e, true);
        return;
      }
      const dx = e.clientX - contact.x, dy = e.clientY - contact.y, profile = contact.profile;
      if (contact.ramp) {
        contact.level = Math.max(contact.level, PedalTravel.arrive(Math.hypot(dx, dy)));
        if (contact.level === 1) { contact.ramp = false; contact.x = e.clientX; contact.y = e.clientY; }
      } else if (profile?.sliderEdge) contact.level = PedalTravel.sliderLevel(profile, e);
      else if (contact.tracked) {
        const axis = pedals.includes(contact.id) ? -dy : contact.id === "btn-steer-left" ? dx : -dx;
        contact.advance = PedalTravel.advance(profile, dx, dy, axis);
        contact.level = PedalTravel.level(profile, contact.advance, contact.holdFraction);
      }
      paintTest();
    }
    let drag = null;
    function onPointerDown(e) {
      if (!visible) return;
      const t = e.target;
      if (!t || !t.closest) return;
      const left = $("dock-left"), right = $("dock-right");
      const side = (left && left.contains(t)) ? "L" : (right && right.contains(t)) ? "R" : t.closest("#" + TEAR) ? "T" : null;
      if (!side) return;
      // The press is the drag's, not the button's: preventDefault alone let
      // GAS's own pointerdown run, which flips THROTTLE = LATCH (and fires
      // BOOST/OT/AERO taps), so RESUME launched the car. Document capture runs
      // before the target, so stopping here means the button never sees it.
      e.preventDefault();
      if (e.stopImmediatePropagation) e.stopImmediatePropagation();
      const hit = t.closest(BUTTONS)?.id;
      if (testing) {
        if (labels[hit] && (e.pointerType !== "mouse" || e.button === 0)) {
          testContact(hit, e);
          try { t.setPointerCapture?.(e.pointerId); } catch (_) { /* contact may already have ended */ }
        }
        return;
      }
      if (drag || e.isPrimary === false) return;
      const scheme = getScheme();
      const pad = measurePad(docks()), before = scheme[side];
      drag = {
        side, hit, buttons: buttonDrag(hit, side, pad), before, moved: false,
        layoutBefore: inNotchPreset() ? readLayout() : null,
        startX: e.clientX, startY: e.clientY, orig: side === "T" ? null : boundedXY(before, side, pad, scheme),
        scheme, pid: e.pointerId, pad,
      };
      try { t.setPointerCapture && t.setPointerCapture(e.pointerId); } catch (_) { /* */ }
    }
    function onPointerMove(e) {
      const contact = contacts.get(e.pointerId);
      if (contact) { e.stopImmediatePropagation?.(); moveTestContact(e, contact); return; }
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
      if (contacts.delete(e.pointerId)) { e.stopImmediatePropagation?.(); paintTest(); return; }
      if (!drag || e.pointerId !== drag.pid) return;
      if (Number.isFinite(e.clientX) && Number.isFinite(e.clientY)) onPointerMove(e);
      const finished = drag;
      drag = null;
      if (finished.moved) { remember(); DockLayout.placeTear(); paintBar(); }
      else pick(finished.hit, true);
      fitNow();
    }
    function cancelDrag(e) {
      if (e?.pointerId == null) { if (contacts.size) { contacts.clear(); paintTest(); } }
      else if (contacts.delete(e.pointerId)) paintTest();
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
        testing = false; contacts.clear(); paintTest();
        document.documentElement.removeAttribute?.("data-arrange-cutout-preview");
        if (preview) {
          previewControls?.(false);
          preview.hud.hidden = true;
          if (preview.title) preview.title.hidden = preview.titleHidden;
          preview = null;
        }
      }
      visible = on;
      if (!on) sampleTear(false);
      if (on) {
        if (!entry?.resume) {
          opener = entry?.opener || document.activeElement;
          history.length = 0; target = "all"; reference = ""; section = "size"; expanded = false;
        }
        ensureDone();
        document.documentElement.setAttribute?.("data-arrange-cutout-preview", guide);
        status.hidden = true; status.textContent = "";
        hideSeparate();
        const side = entry?.side ?? document.documentElement?.getAttribute?.("data-hud-island");
        selectPreset(side === "left" || side === "right" ? side : "off");
        hideDialogs();
        sampleTear(true);
        G.refreshHud?.(true);
        current = snapshot();
        if (!entry?.resume) initial = current;
      }
      else if (restore === false) shown = null;
      else restoreDialogs();
      if (editBar) { editBar.hidden = !on; paintBar(); }
      if (on) Dom.focusQuiet(toolsButton);
      const btn = $("pm-dock-reposition");
      if (btn) {
        Dom.paintPressed(btn, on);
        btn.textContent = on ? "DONE REPOSITIONING" : "REPOSITION TOUCH CONTROLS";
        if (!on && restore !== false) {
          const target = opener?.isConnected && opener !== document.body ? opener : btn;
          const restoreFocus = () => {
            if (generation !== focusGeneration || !target.isConnected || target.closest?.("[hidden], [inert]")) return;
            const layer = window.UiLayers?.top?.();
            if (!layer || layer.contains(target)) Dom.focusQuiet(target);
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
      const pair = linked && pairOf(hit);
      if (!pair && !subset && !labels[target] && hit !== TEAR) return null;
      const ids = pair || (subset && targets[target].includes(hit) ? targets[target] : [hit]);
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
        const id = e.target.closest?.(BUTTONS)?.id;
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
        const el = e.target?.closest?.(BUTTONS);
        const isHandle = e.target === toolsButton;
        if (!isHandle && !labels[el?.id]) return;
        const directions = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
        const dir = directions[e.key];
        if (!dir && (isHandle || (e.key !== " " && e.key !== "Enter"))) return;
        e.preventDefault(); e.stopImmediatePropagation();
        if (!testing) {
          if (!isHandle) pick(el.id, true);
          if (dir) nudgeSelection(...dir, e.shiftKey ? 16 : 2);
        }
      }, true);
    }
    return { show, paint: paintBar, cancelDrag, dragging: () => !!drag, remember, cancel: () => restore(initial, false),
      shapeChanged: () => getShape() !== initial.shape, layoutChanged: () => !equal(readLayout(), initial.layout) };
  }
  return Object.freeze({ create });
})();
Object.freeze(DockToolbar);
