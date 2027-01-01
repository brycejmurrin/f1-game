/* Per-scheme touch-dock offsets. See docs/research/CONTROLS-RESEARCH-2026-09-14.md and docs/notes/SCREEN-LOOKS-STORAGE.md. */
const DockLayout = (function () {
  "use strict";

  const KEY = "dockLayout";
  const SCHEMES = Object.freeze(["tilt", "buttons", "touch"]);
  const SIDES = Object.freeze(["L", "R"]);
  // Stored deltas are fractions of the usable viewport. Actual limits depend
  // on the painted control sizes, home positions, safe insets and handedness.
  const MAX = 1;
  const CONTROL_IDS = ["btn-steer-left", "btn-steer-right", "btn-throttle", "btn-brake", "btn-boost", "btn-ot", "btn-aero", "shift-up", "shift-down", "tear-off-btn"];
  // The visor TEAR-OFF button (js/fx/visor-grime.js) lives on <body>, outside both docks: side "T".
  const TEAR = "tear-off-btn";
  const DRIVE_LAYOUTS = Object.freeze([
    ["", "Layout: Auto"], ["pedal-row", "Pedals side by side"], ["gas-left", "Gas left of Brake"],
    ["gas-above", "Gas above Brake"], ["tap-row", "Actions side by side"],
    ["action-grid", "Compact action grid"], ["stack", "Two rows"],
  ]);
  const ZERO = Object.freeze({ x: 0, y: 0 });
  const TEAR_GAP = 6;   // CSS px kept from whatever the default TEAR spot steps around

  function clampNum(n, lo, hi) {
    const v = +n;
    if (!isFinite(v)) return 0;
    return v < lo ? lo : v > hi ? hi : v;
  }
  function clampXY(xy) {
    return {
      x: clampNum(xy && xy.x, -MAX, MAX),
      y: clampNum(xy && xy.y, -MAX, MAX),
    };
  }
  function emptyScheme() { return { L: { x: 0, y: 0 }, R: { x: 0, y: 0 } }; }
  // The lazy editor bundles: false when the loader is absent (a VM test, an old shell).
  const lazy = files => typeof ScriptLoader === "undefined" ? Promise.resolve(false)
    : ScriptLoader.create().load(files, [], { strict: true });

  // Auto follows the shipped corner style and is stored as null.
  const SHAPE_KEY = "hudBtnShape";
  const SHAPES = Object.freeze([
    ["auto", "AUTO"], ["round", "ROUND"], ["squircle", "SQUIRCLE"], ["square", "SQUARE"],
    ["arch", "ARCH"], ["shield", "SHIELD"], ["paddle-left", "LEFT PADDLE"], ["paddle-right", "RIGHT PADDLE"], ["leaf", "LEAF"],
  ]);
  function shapeOf(v) { return SHAPES.some((s) => s[0] === v) ? v : "auto"; }
  function applyShape(v) {
    const s = shapeOf(v);
    const root = typeof document !== "undefined" && document.documentElement;
    if (root && root.style) {
      if (s === "auto") root.removeAttribute("data-btn-shape");
      else root.setAttribute("data-btn-shape", s);
    }
    return s;
  }
  /** Pure: the next BUTTON SIZE (%) one toolbar step from `v` — snapped to the 10 % grid, inside [lo, hi]. */
  function sizeStep(v, dir, lo, hi) {
    const n = Number.isFinite(+v) ? +v : 100;
    const next = dir > 0 ? Math.floor(n / 10 + 1e-9) * 10 + 10 : Math.ceil(n / 10 - 1e-9) * 10 - 10;
    return Math.max(lo, Math.min(hi, next));
  }
  function normalize(raw, partial = false) {
    const out = {};
    for (const s of SCHEMES) {
      const src = raw && raw[s];
      if (partial && (!src || typeof src !== "object" || Array.isArray(src))) continue;
      out[s] = emptyScheme();
      if (!src || typeof src !== "object") continue;
      if (Number.isFinite(src.gap)) out[s].gap = clampNum(src.gap, 0, 80);
      if (src.layout && DRIVE_LAYOUTS.some(([id]) => id === src.layout)) out[s].layout = src.layout;
      for (const id of CONTROL_IDS) {
        const values = src.controls?.[id];
        if (!values || typeof values !== "object") continue;
        const control = {};
        for (const key of ["size", "width", "height"]) {
          if (Number.isFinite(values[key]) && values[key] !== 100) control[key] = clampNum(values[key], 50, 175);
        }
        const shape = shapeOf(values.shape);
        if (shape !== "auto") control.shape = shape;
        for (const axis of ["x", "y"]) {
          if (Number.isFinite(values[axis]) && values[axis]) control[axis] = clampNum(values[axis], -MAX, MAX);
        }
        if (Object.keys(control).length) (out[s].controls || (out[s].controls = {}))[id] = control;
      }
      for (const side of SIDES) {
        if (src[side] && typeof src[side] === "object") out[s][side] = clampXY(src[side]);
      }
    }
    if (!partial) for (const side of ["left", "right"]) {
      const slot = normalize(raw?.byIsland?.[side], true);
      if (Object.keys(slot).length) (out.byIsland ||= {})[side] = slot;
    }
    return out;
  }
  function load(store) {
    const raw = store && store.get ? store.get(KEY, null) : null;
    return normalize(raw);
  }
  function save(store, bag) {
    if (!store || !store.set) return;
    store.set(KEY, normalize(bag));
  }
  function isIdentity(scheme, docksOnly = false) {
    if (!scheme) return true;
    if (scheme.gap != null || scheme.layout || Object.keys(scheme.controls || {}).some(id => !docksOnly || id !== TEAR)) return false;
    for (const side of SIDES) {
      const p = scheme[side] || ZERO;
      if (Math.abs(p.x) > 1e-6 || Math.abs(p.y) > 1e-6) return false;
    }
    return true;
  }

  const ISLAND_KEY = "hudIslandLayout";
  const GUIDE_KEY = "hudCutoutGuide";
  function cutoutGuide(root, id) {
    const guides = SettingsExport.CUTOUT_GUIDES;
    const [mode, , width, , inset, depth, length] = guides.find(([key]) => key === id) || guides[0];
    const vw = root.clientWidth || (typeof window !== "undefined" ? window.innerWidth : width);
    // Without the catalog viewport width, the physical display origin is unknown.
    const paint = mode === "safe" || vw !== width ? "safe" : mode;
    if (root.getAttribute("data-hud-cutout-guide") === paint) return;
    root.setAttribute("data-hud-cutout-guide", paint);
    root.style.removeProperty("--cutout-inset");
    root.style.removeProperty("--cutout-depth");
    root.style.removeProperty("--cutout-length");
    if (paint === "safe") return;
    const scale = 100 / width;
    root.style.setProperty("--cutout-inset", inset * scale + "vw");
    root.style.setProperty("--cutout-depth", depth * scale + "vw");
    root.style.setProperty("--cutout-length", length * scale + "vw");
  }

  const ISLAND_TELEMETRY = new Set(["tyre", "damage", "sectors", "limits"]);
  const ISLAND_MAP_GROUP = new Set(["map", "gaps", "flag", "announce"]);
  // iPhone 15 at 852 × 393 CSS px, with 4px beyond the estimated idle cutout.
  const ISLAND_EDGE = Object.freeze({ left: 52, right: 800, top: 130, bottom: 263 });
  const ISLAND_OPEN_INSET = 16;
  function islandSide(win, doc, setting, preview) {
    if (setting === "off") return "";
    const root = doc.documentElement;
    const w = root.clientWidth || win.innerWidth, h = root.clientHeight || win.innerHeight;
    if (w !== 852 || h !== 393 || win.devicePixelRatio !== 3 || !/\biPhone\b/.test(win.navigator?.userAgent || "")) return "safe";
    if (setting === "safe") return "safe";
    if (preview != null) return preview === "left" || preview === "right" ? preview : "shared";
    if (setting === "iphone15-shared") return "shared";
    return rotationSide(win, setting) || "safe";
  }
  // The notch bank an opted-in setting names for the current rotation; "" when none.
  // #8058 measured secondary/270 with the island on the right (iPhone).
  function rotationSide(win, setting) {
    const o = win.screen?.orientation;
    if (o?.type === "landscape-secondary" && o.angle === 270 && (setting === "iphone15" || setting === "island-right")) return "right";
    if (o?.type === "landscape-primary" && o.angle === 90 && (setting === "iphone15" || setting === "island-left")) return "left";
    return "";
  }
  function islandBounds(side, pad) {
    if (!side) return null;
    if (side === "safe") return { left: pad.sal, right: pad.vw - pad.sar, bottom: pad.vh - pad.sab };
    if (side === "shared") return { left: ISLAND_OPEN_INSET, right: pad.vw - pad.sar, bottom: pad.vh - pad.sab, cutout: "both" };
    return { left: ISLAND_OPEN_INSET, right: 828, bottom: pad.vh, cutout: side };
  }
  function islandHudBand(width) {
    const viewport = typeof window !== "undefined" && window.visualViewport;
    const right = viewport?.width > 0 ? (viewport.offsetLeft || 0) + viewport.width : width;
    return { right: Math.min(width - ISLAND_OPEN_INSET, right), bottom: ISLAND_EDGE.top };
  }
  // Work from the saved widget box. These corrections never enter storage.
  function islandWidget(id, r, bounds, side, width, doc, edge, sideLayout) {
    if (ISLAND_TELEMETRY.has(id) && r.left >= width / 2) {
      const rightCutout = side === "right" || side === "shared";
      if (rightCutout && r.bottom > ISLAND_EDGE.top) {
        bounds.right = Math.min(bounds.right, ISLAND_EDGE.right);
        return 0;
      }
      const inset = ISLAND_OPEN_INSET, shift = 24 - inset;
      bounds.right = Math.min(width - inset, bounds.right + shift);
      if (rightCutout) {
        const band = islandHudBand(width);
        if (edge) bounds.right = band.right;
        bounds.bottom = Math.min(bounds.bottom, band.bottom);
      }
      return sideLayout || side === "shared" ? 0 : shift;
    }
    if (!ISLAND_MAP_GROUP.has(id) || r.left >= width / 2) return 0;
    // iOS reports the island's inset on both landscape sides; the open edge uses the controls' inset (#12991).
    if (side === "right") bounds.left = Math.min(bounds.left, ISLAND_OPEN_INSET);
    if (side !== "left" && side !== "shared") return 0;
    bounds.left = Math.max(bounds.left, ISLAND_EDGE.left);
    const map = doc.querySelector("#minimap[data-hl-edge]");
    if (!map) return 0;
    const previous = parseFloat(map.style.getPropertyValue("--hud-clear-x")) || 0;
    const shift = Math.max(0, ISLAND_EDGE.left - map.getBoundingClientRect().left + previous);
    if (id === "gaps" && shift) {
      const tower = doc.querySelector(".hud-top")?.getBoundingClientRect();
      return tower?.width ? Math.min(shift, Math.max(0, tower.left - 4 - r.right)) : shift;
    }
    return r.left < ISLAND_EDGE.left ? shift : 0;
  }

  // Screen fractions use the layout viewport minus safe insets, independently of pinch zoom.
  function usablePad(root) {
    const sa = root ? Dom.safeInsets(root) : { l: 0, r: 0, t: 0, b: 0 };
    const sal = sa.l, sar = sa.r, sat = sa.t, sab = sa.b;
    const de = (typeof document !== "undefined" && document.documentElement) || null;
    const vw = (de && de.clientWidth > 0) ? de.clientWidth : (typeof window !== "undefined" ? window.innerWidth : 390);
    const vh = (de && de.clientHeight > 0) ? de.clientHeight : (typeof window !== "undefined" ? window.innerHeight : 844);
    return { w: Math.max(1, vw - sal - sar), h: Math.max(1, vh - sat - sab), vw, vh, sal, sar, sat, sab };
  }

  // Undo the effective CSS zoom before writing a viewport-pixel translation.
  function zoomOf(el) {
    const z = el && el.currentCSSZoom;
    if (typeof z === "number" && z > 0) return z;
    return (typeof CssZoom !== "undefined" && CssZoom.of) ? CssZoom.of(el) : 1;
  }

  // +x = toward centre from each dock's home edge. MIRROR CONTROLS reverses
  // #hud-dock (row-reverse), so #dock-left then sits on the RIGHT edge.
  function inboard(side) {
    if (side === "T") return 1;   // no dock, no mirroring: +x is always right
    const b = typeof document !== "undefined" && document.body;
    const m = !!(b && b.classList && b.classList.contains("mirror-controls"));
    return (side === "L") !== m ? 1 : -1;
  }

  const translations = new WeakMap();
  const fullRange = () => ({ left: -Infinity, right: Infinity, top: -Infinity, bottom: Infinity });
  function intersect(a, b) {
    a.left = Math.max(a.left, b.left); a.right = Math.min(a.right, b.right);
    a.top = Math.max(a.top, b.top); a.bottom = Math.min(a.bottom, b.bottom);
  }
  // Use the whole button inside browser insets (#7726). The measured iPhone
  // profile supplies its own outer bounds and keeps a 44px target in the inset.
  function limits(pad, r, dx, dy, rightEdge) {
    const left = r.left - dx, right = r.right - dx, top = r.top - dy, bottom = r.bottom - dy;
    const target = pad.island?.cutout ? 44 : Infinity;
    const w = Math.min(target, r.width), h = Math.min(target, r.height);
    return {
      left: Math.max((pad.island?.left ?? 0) - left, pad.sal + w - right),
      right: Math.min(rightEdge - right, pad.vw - pad.sar - w - left),
      top: Math.max(-top, pad.sat + h - bottom),
      bottom: Math.min((pad.island?.bottom ?? pad.vh) - bottom, pad.vh - pad.sab - h - top),
    };
  }
  const viewRect = el => typeof CssZoom !== "undefined" && CssZoom.viewportRect ? CssZoom.viewportRect(el) : el.getBoundingClientRect();
  function measurePad(docks, map = mapRect()) {
    const pad = usablePad(typeof document !== "undefined" ? document.documentElement : null);
    const island = islandBounds(typeof document !== "undefined" && document.documentElement?.getAttribute?.("data-hud-island"), pad);
    if (island) pad.island = island;
    for (const side of SIDES) {
      const el = docks?.[side];
      if (!el) continue;
      // With the island on the left, the opposite dock can reach the telemetry edge.
      const rightEdge = island?.cutout === "left" && inboard(side) < 0 ? pad.vw - ISLAND_OPEN_INSET : island?.right ?? pad.vw;
      const z = zoomOf(el), home = translations.get(el) || ZERO;
      const anchor = { x: home.x * z / (inboard(side) * pad.w), y: -home.y * z / pad.h };
      const g = pad[side] = { z, anchor, base: fullRange(), drag: fullRange(), controls: {} };
      for (const button of el.querySelectorAll?.(".touchbtn") || []) {
        const bz = zoomOf(button), pos = translations.get(button) || ZERO;
        const entry = g.controls[button.id] = { el: button, z: bz };
        const r = viewRect(button);
        if (!(r.width > 0 && r.height > 0)) continue;
        // Subtract the old CSS translations at TODAY's zoom: size, shape,
        // rotation and a new fit may have changed the untransformed anchor.
        const dx = home.x * z + pos.x * bz, dy = home.y * z + pos.y * bz;
        entry.range = limits(pad, r, dx, dy, rightEdge);
        entry.home = { left: r.left - dx, right: r.right - dx, top: r.top - dy, bottom: r.bottom - dy };
        intersect(g.base, entry.range);
        intersect(g.drag, limits(pad, r, home.x * z, home.y * z, rightEdge));
      }
      intersect(g.drag, g.base);
    }
    const tear = measureTear(pad);
    if (tear) pad.T = tear;
    pad.map = map;
    return pad;
  }
  const tearButton = () => typeof document !== "undefined" && document.getElementById?.("tear-off-btn") || null;
  function measureTear(pad) {
    const el = tearButton(), r = el && viewRect(el);
    if (!(r?.width > 0 && r.height > 0)) return null;
    const z = zoomOf(el), pos = translations.get(el) || ZERO, dx = pos.x * z, dy = pos.y * z;
    const home = shifted(r, -dx, -dy), range = limits(pad, r, dx, dy, pad.island?.right ?? pad.vw), cutout = pad.island?.cutout;
    if (cutout === "left" || cutout === "both") range.left = Math.max(range.left, ISLAND_EDGE.left - home.left);
    if (cutout === "right" || cutout === "both") range.right = Math.min(range.right, ISLAND_EDGE.right - home.right);
    return { z, anchor: ZERO, controls: { [TEAR]: { el, z, range, home } } };
  }
  // The readouts an unplaced TEAR also keeps off. The radio card comes and goes: its last place on this screen stays
  // reserved, so the button steps aside once and does not jump with every message (#16040).
  const tearNodes = () => [document.getElementById?.("hud-inputs"), document.getElementById?.("announce")];
  let radioSpot = null;
  function tearReadouts(pad) {
    const rects = tearNodes().map(el => el && !el.hidden ? viewRect(el) : null);
    const key = pad.vw + "x" + pad.vh, radio = rects[1];
    if (radio?.width > 0 && radio.height > 0) radioSpot = { key, r: radio };
    return [rects[0], radioSpot?.key === key ? radioSpot.r : null].filter(r => r?.width > 0 && r.height > 0);
  }
  // A saved spot is the player's. Without one the button keeps its CSS home, moved the shortest way off the track
  // map, the dock buttons and the readouts above; with no such place it still clears the map and the buttons.
  function paintTear(scheme, pad, dragging) {
    const b = pad.T?.controls[TEAR], saved = scheme.controls?.[TEAR];
    if (!b) return;
    if (saved?.x || saved?.y) {
      const p = withinRange(saved, "T", pad, b.range, ZERO);
      translate(b.el, p.x * pad.w / b.z, -p.y * pad.h / b.z, true);
      return;
    }
    if (dragging) return;   // reads every button rect: the editor calls placeTear() on release instead
    const taken = Array.from(document.querySelectorAll?.(".dock-grp .touchbtn") || [], el => viewRect(el)).concat(mapRect() || [])
      .filter(r => r.width > 0 && r.height > 0);
    let to = [0, 0];
    for (const block of [taken.concat(tearReadouts(pad)), taken]) {
      const free = ([x, y]) => !block.some(r => hit(shifted(b.home, x, y), r));
      if (free(to)) break;
      const xs = [0], ys = [0], R = b.range, h = b.home;
      for (const r of block) {
        xs.push(r.right + TEAR_GAP - h.left, r.left - TEAR_GAP - h.right);
        ys.push(r.bottom + TEAR_GAP - h.top, r.top - TEAR_GAP - h.bottom);
      }
      const spot = xs.flatMap(x => ys.map(y => [x, y]))
        .filter(([x, y]) => x >= R.left && x <= R.right && y >= R.top && y <= R.bottom && free([x, y]))
        .sort((p, q) => Math.hypot(...p) - Math.hypot(...q))[0];
      if (spot) { to = spot; break; }
    }
    translate(b.el, to[0] / b.z, to[1] / b.z, true);
  }
  /** VisorGrime calls this when its button appears: the layout was painted before the button existed. */
  function placeTear() {
    const el = tearButton();
    if (!el) return;
    applyControl(el, painted.controls?.[TEAR]);
    paintTear(painted, measurePad(null, null));
    watchTear();
  }
  let tearWatch = null;
  /** The input trace or the radio card appeared or changed size: step TEAR aside again. */
  function watchTear() {
    if (tearWatch || typeof ResizeObserver !== "function") return;
    tearWatch = new ResizeObserver(() => { if (tearButton()?.hidden === false) placeTear(); });
    for (const el of tearNodes()) if (el) tearWatch.observe(el);
  }
  // #minimap is an obstacle: a control under it cannot be pressed (#13929).
  function mapRect() {
    const map = typeof document !== "undefined" && document.getElementById?.("minimap"), r = map && !map.hidden && viewRect(map);
    return r?.width > 0 && r.height > 0 ? r : null;
  }
  const hit = (a, b) => a.right > b.left && a.left < b.right && a.bottom > b.top && a.top < b.bottom;
  const shifted = (r, x, y) => ({ left: r.left + x, right: r.right + x, top: r.top + y, bottom: r.bottom + y });
  // Shortest exit inside the button's range that lands on no other control or
  // island cutout; with none, the button stays where the player put it.
  function clearMap(el, g, map, cutout) {
    const home = translations.get(el) || ZERO, all = Object.values(g.controls).filter(b => b.home && b.range);
    const at = b => { const p = translations.get(b.el) || ZERO; return [home.x * g.z + p.x * b.z, home.y * g.z + p.y * b.z, p]; };
    const band = (left, right) => ({ left, right, top: ISLAND_EDGE.top, bottom: ISLAND_EDGE.bottom });
    for (const b of all) {
      const [x, y, pos] = at(b), box = shifted(b.home, x, y), R = b.range;
      if (!hit(box, map)) continue;
      const others = all.filter(o => o !== b).map(o => shifted(o.home, ...at(o)));
      if (cutout === "left" || cutout === "both") others.push(band(-Infinity, ISLAND_EDGE.left));
      if (cutout === "right" || cutout === "both") others.push(band(ISLAND_EDGE.right, Infinity));
      const exit = [[map.right - box.left, 0], [map.left - box.right, 0], [0, map.bottom - box.top], [0, map.top - box.bottom]]
        .filter(([mx, my]) => x + mx >= R.left && x + mx <= R.right && y + my >= R.top && y + my <= R.bottom
          && !others.some(o => hit(shifted(box, mx, my), o)))
        .sort((p, q) => Math.abs(p[0] + p[1]) - Math.abs(q[0] + q[1]))[0];
      if (exit) translate(b.el, pos.x + exit[0] / b.z, pos.y + exit[1] / b.z, true);
    }
  }
  function withinRange(value, side, pad, range, group) {
    const p = clampXY(value);
    if (!range) return p;
    const sx = inboard(side) * pad.w, sy = -pad.h;
    const gx = group.x * sx, gy = group.y * sy;
    return {
      x: clampNum(p.x * sx + gx, range.left, range.right) / sx - group.x,
      y: clampNum(p.y * sy + gy, range.top, range.bottom) / sy - group.y,
    };
  }
  function boundedXY(value, side, pad, scheme) {
    const dock = pad[side];
    // Drag the painted group. For a fully placed dock, its untranslated
    // button homes can hit the edge well before the visible controls do.
    const range = dock && placedRange(dock.controls, scheme?.controls, inboard(side) * pad.w, -pad.h);
    return withinRange(value, side, pad, range || dock?.drag, ZERO);
  }
  function boundedControlXY(value, side, pad, id, fromPaint = false) {
    const dock = pad[side], b = dock?.controls[id];
    if (fromPaint && b?.range) {
      const pos = translations.get(b.el) || ZERO;
      return { x: pos.x * b.z / (pad.w * inboard(side)), y: -pos.y * b.z / pad.h };
    }
    return withinRange(value, side, pad, b?.range, dock?.anchor || ZERO);
  }
  // When every visible button has its own offset, keep their requested layout
  // together on resize. Offsets are relative to the dock, so subtract them
  // before intersecting the allowed dock translations. Intentional overlaps stay.
  function placedRange(controls, saved, sx, sy, parent) {
    const range = fullRange();
    for (const b of Object.values(controls)) {
      if (!b.range || (parent && b.el.parentElement !== parent)) continue;
      const p = saved?.[b.el.id];
      if (!p?.x && !p?.y) return null;
      const x = (p.x || 0) * sx, y = (p.y || 0) * sy;
      intersect(range, { left: b.range.left - x, right: b.range.right - x, top: b.range.top - y, bottom: b.range.bottom - y });
    }
    return range.left <= range.right && range.top <= range.bottom ? range : null;
  }
  function translate(el, x, y, individual) {
    const previous = translations.get(el), property = individual ? "translate" : "transform";
    if (!x && !y) {
      if (previous || el.style[property]) el.style.removeProperty(property);
      translations.delete(el);
    } else {
      const tx = +x.toFixed(1), ty = +y.toFixed(1);
      if (previous && previous.x === tx && previous.y === ty) return;
      translations.set(el, { x: tx, y: ty });
      el.style[property] = individual ? tx + "px " + ty + "px" : "translate(" + tx.toFixed(1) + "px, " + ty.toFixed(1) + "px)";
    }
  }
  function clearCutout(el, g, left) {
    const sign = left ? 1 : -1;
    const home = translations.get(el) || ZERO;
    let needed = 0, room = Infinity;
    const colliding = [];
    for (const button of Object.values(g.controls)) {
      if (!button.home) continue;
      const pos = translations.get(button.el) || ZERO;
      const x = home.x * g.z + pos.x * button.z, y = home.y * g.z + pos.y * button.z;
      const r = button.home, range = button.range;
      const available = Math.max(0, left ? range.right - x : x - range.left);
      room = Math.min(room, available);
      if (r.top + y >= ISLAND_EDGE.bottom || r.bottom + y <= ISLAND_EDGE.top) continue;
      const shift = left ? ISLAND_EDGE.left - (r.left + x) : r.right + x - ISLAND_EDGE.right;
      if (shift > 0) {
        needed = Math.max(needed, shift);
        colliding.push({ button, shift, available });
      }
    }
    if (!needed) return;
    // Keep the dock together when it fits. Apply any remaining correction to
    // the colliding buttons so a distant control cannot be pushed offscreen.
    const group = Math.min(needed, room);
    if (group) translate(el, home.x + sign * group / g.z, home.y, false);
    for (const { button, shift, available } of colliding) {
      const rest = Math.min(shift, available) - group;
      if (rest <= 0) continue;
      const pos = translations.get(button.el) || ZERO;
      translate(button.el, pos.x + sign * rest / button.z, pos.y, true);
    }
  }
  // A gesture passes geometry measured at touchdown. Repaint without further
  // layout reads; normal paints re-evaluate bounds after a rotation or refit.
  // The scheme a paint was ASKED for (stored fractions, no zoom or clamp): GameHud's portrait dock fit keys on it.
  let requested = "", painted = emptyScheme();
  function apply(schemeName, bag, docks, opts, presetSide) {
    const scheme = bag?.byIsland?.[presetSide]?.[schemeName] || bag?.[schemeName] || emptyScheme();
    requested = JSON.stringify(scheme);
    painted = scheme;
    if (!opts?.pad) applyControls(scheme, docks);
    const identity = !opts?.pad && isIdentity(scheme, true);
    const pad = opts?.pad || (!identity ? measurePad(docks) : null);
    for (const side of SIDES) {
      const el = docks?.[side];
      if (!el?.style) continue;
      if (!pad) {
        translate(el, 0, 0, false);
        for (const button of el.querySelectorAll?.(".touchbtn") || []) translate(button, 0, 0, true);
        continue;
      }
      const g = pad[side], sx = inboard(side) * pad.w, sy = -pad.h, z = g?.z || zoomOf(el);
      const whole = g && placedRange(g.controls, scheme.controls, sx, sy);
      const p = withinRange(scheme[side], side, pad, whole || g?.base, ZERO);
      translate(el, p.x * sx / z, p.y * sy / z, false);
      for (const [id, b] of Object.entries(g?.controls || {})) {
        const value = scheme.controls?.[id];
        // The parent already carries the fitted whole-dock translation.
        // Keep these offsets relative to it for the next individual edit.
        if (whole) {
          translate(b.el, (value?.x || 0) * sx / b.z, (value?.y || 0) * sy / b.z, true);
          continue;
        }
        // A layout wider than the new viewport cannot fit as one rigid group.
        // Keep each target reachable even when the player only moved its dock.
        const parent = b.el.parentElement;
        const range = value && parent?.classList.contains("dock-grp") && placedRange(g.controls, scheme.controls, sx, sy, parent);
        const fitted = range && withinRange(scheme[side], side, pad, range, ZERO);
        const q = fitted ? { x: (value?.x || 0) + fitted.x - p.x, y: (value?.y || 0) + fitted.y - p.y }
          : withinRange(value, side, pad, b.range, p);
        translate(b.el, q.x * sx / b.z, q.y * sy / b.z, true);
      }
      const cutout = pad.island?.cutout;
      if (g && (cutout === "left" || cutout === "both")) clearCutout(el, g, true);
      if (g && (cutout === "right" || cutout === "both")) clearCutout(el, g, false);
      if (g && pad.map) clearMap(el, g, pad.map, cutout);
    }
    const map = identity && mapRect(), fresh = map && measurePad(docks, map);   // the shipped layout too
    for (const side of fresh ? SIDES : []) if (fresh[side]) clearMap(docks[side], fresh[side], map, fresh.island?.cutout);
    // After the docks: the default TEAR spot steps around where their buttons landed.
    if (tearButton()) paintTear(scheme, opts?.pad || measurePad(null, null), !!opts?.pad);
    // The fit (dock cap, --dock-r-w, the radio lane) budgets from the docks'
    // rects; without this it kept the pre-drag boxes for up to 3 s.
    if (opts && opts.fit === false) return;
    if (typeof GameHud !== "undefined" && GameHud && GameHud.invalidateFit) GameHud.invalidateFit();
  }

  let arrangeController;

  /** #14055: each race start (StartLights' "apex:race-start") with a HUD piece painted fully off the safe
   *  rect (HudArrange.offScreen's rule) offers arrange-open's "Bring into view (N)" as a chip; the tap runs the editor's recovery (recover()
   *  resolves to its message). Checked in a microtask: startRace shows #hud later in the same synchronous pass. */
  function raceStartOffer(G, recover) {
    const hud = G.$("hud");
    if (!hud) return null;
    let chip = null, timer = 0;
    const drop = () => { clearTimeout(timer); if (chip) chip.hidden = true; };
    function check() {
      const H = typeof HudLayout !== "undefined" && HudLayout, root = document.documentElement;
      if (!H?.screenBounds || hud.hidden) return;
      const b = H.screenBounds(root.clientWidth || innerWidth, root.clientHeight || innerHeight, 0);
      const ids = H.ELEMENTS.filter(([id, , sel]) => {
        const el = document.querySelector(sel), r = el && !el.closest("[hidden]") && H.maxRect(id, el);
        return r && r.right > r.left && r.bottom > r.top && !hit(r, b);
      }).map(([id]) => id), n = ids.length;
      if (!n) return drop();
      if (!chip) {
        chip = hud.appendChild(document.createElement("button"));
        chip.type = "button"; chip.id = "hud-offscreen-offer";
        // #hud is pointer-events: none: a tap target like #hud-mirror-chip (css/ is not this file's).
        chip.style.cssText = "position:absolute;left:50%;top:calc(var(--sat) + 42%);transform:translateX(-50%);min-height:var(--tap);"
          + "padding:0 var(--gap);border:0;border-radius:var(--r-md);background:var(--plate-strong);color:var(--text);"
          + "font-size:var(--fs-micro);font-weight:700;letter-spacing:var(--ls-3);pointer-events:auto";
      }
      chip.onclick = () => { drop(); Promise.resolve(recover(ids)).then(m => m && G.announce?.(m, 3, "info")); };
      chip.textContent = "Bring into view (" + n + ")";
      chip.setAttribute("aria-label", "Bring into view: " + n + (n === 1 ? " HUD item is" : " HUD items are") + " off screen");
      chip.hidden = false;
      clearTimeout(timer); timer = setTimeout(drop, 12000);
    }
    // Only a race start or a red-flag restart arms the tape: a resume, lap-retry or jump-in count never does.
    addEventListener("apex:race-start", () => queueMicrotask(check));
    return { check, chip: () => chip };
  }
  function create(G, uiScale, previewControls) {
    Log.info("ui", "DockLayout.create");
    const { $, store } = G;
    let toolbar = null, toolbarLoad = null, pending = null;
    let bag = load(store);
    let editing = false, editSide = "", draftOpen = false;

    function schemeOf() {
      const m = (G.getSteerMode && G.getSteerMode()) || "buttons";
      return SCHEMES.indexOf(m) >= 0 ? m : "buttons";
    }
    function docks() {
      return { L: $("dock-left"), R: $("dock-right") };
    }
    // A Safari tab or another phone size resolves to "safe", which has no bank: with the shared layout untouched,
    // race on the bank saved for this rotation, not the factory layout (#16069). Only the layout; bounds stay safe.
    function savedSide(side) {
      if (side !== "safe" || !isIdentity(bag[schemeOf()])) return "";
      const saved = rotationSide(window, store?.get(ISLAND_KEY, "off"));
      return bag.byIsland?.[saved]?.[schemeOf()] ? saved : "";
    }
    const editPreview = () => document.body?.getAttribute?.("data-hud-edit-island");
    function paint(options, updateHud) {
      const root = document.documentElement;
      const preview = editPreview() ?? (editing ? editSide || "off" : undefined);
      const side = islandSide(window, document, store?.get(ISLAND_KEY, "off"), preview);
      const changed = (root.getAttribute?.("data-hud-island") || "") !== side;
      if (changed) {
        if (side) root.setAttribute("data-hud-island", side);
        else root.removeAttribute("data-hud-island");
      }
      // ARRANGE HUD opens on "off" there; the docks behind its panels stay on the bank racing shows.
      const auto = preview == null || (preview === "off" && !editing);
      apply(schemeOf(), bag, docks(), options, (auto && savedSide(side)) || (preview ?? side));
      if ((changed || updateHud) && typeof HudLayout !== "undefined") HudLayout.apply();
    }
    let shape = applyShape(store && store.get ? store.get(SHAPE_KEY, null) : null);
    function setShape(v) {
      shape = applyShape(v);
      if (!draftOpen && store && store.set) store.set(SHAPE_KEY, shape === "auto" ? null : shape);
      if (typeof SettingRow !== "undefined" && SettingRow.paint && $("pm-btnshape")) SettingRow.paint("pm-btnshape", shape, SHAPES);
      toolbar?.paint();
      if (typeof GameHud !== "undefined" && GameHud && GameHud.invalidateFit) GameHud.invalidateFit();
      return shape;
    }
    function record(id, name = schemeOf()) {
      const scheme = getScheme(true, name);
      scheme.controls ||= {};
      return scheme.controls[id] ||= {};
    }
    function getScheme(write, name = schemeOf()) {
      if (!editSide) return bag[name];
      const own = bag.byIsland?.[editSide]?.[name];
      if (own || !write) return own || bag[name];
      return ((bag.byIsland ||= {})[editSide] ||= {})[name] = normalize(bag, true)[name];
    }
    function setEditSide(side) {
      editSide = side === "left" || side === "right" ? side : "";
      document.body.setAttribute("data-hud-edit-island", side);
      paint(null, true);
    }
    const otherNotch = () => editSide && bag.byIsland?.[editSide === "left" ? "right" : "left"]?.[schemeOf()];
    function copyNotchLayout() {
      const source = otherNotch(), scheme = schemeOf();
      if (!source) return;
      (bag.byIsland[editSide] ||= {})[scheme] = normalize({ [scheme]: source }, true)[scheme];
      commitLayout();
    }
    function commitLayout() {
      if (editing) toolbar.remember();
      else save(store, bag);
      paint();
      G.refreshHud?.(true);
      toolbar?.paint();
    }
    function cancelPending() {
      if (!pending) return;
      pending = null;
      $("pm-dock-reposition")?.removeAttribute("aria-busy");
    }
    if (typeof SettingsNav !== "undefined") SettingsNav.onLeave(page => {
      if (page === "controls") cancelPending();
    });

    function readyTouch() {
      if (typeof DockToolbar !== "undefined") return Promise.resolve(true);
      return toolbarLoad ||= lazy(["js/ui/arrange-number.js", "js/ui/dock-toolbar.js"])
        .catch(() => false).then(ok => {
          toolbarLoad = null;
          return ok && typeof DockToolbar !== "undefined";
        });
    }

    // restore=false when something else opened a dialog while we were editing:
    // stacking SETTINGS back on top of it would show two.
    function finishDraft(accept) {
      if (!draftOpen) return;
      if (accept) {
        if (toolbar.shapeChanged()) store?.set?.(SHAPE_KEY, shape === "auto" ? null : shape);
        if (toolbar.layoutChanged()) save(store, bag);
      } else toolbar.cancel();
      draftOpen = false;
      uiScale?.arrangeScale?.finish(accept);
      paint();
    }
    function setEditing(on, restore, accept = restore !== false, entry) {
      if (on && !toolbar) {
        if (typeof DockToolbar !== "undefined") {
          toolbar = DockToolbar.create(G, { previewControls, schemeOf, getScheme, commitLayout, setEditSide,
            resetEditSide: () => { delete bag.byIsland?.[editSide]?.[schemeOf()]; commitLayout(); },
            hasOwnNotch: () => !!bag.byIsland?.[editSide]?.[schemeOf()],
            hasOtherNotch: () => !!otherNotch(), copyNotchLayout,
            docks, measurePad, inboard, boundedControlXY, boundedXY, repaintDock: paint, getShape: () => shape, setShape, record,
            refreshScale: () => { uiScale?.applyHudScale(); uiScale?.applyBtnScale(); },
            scalePrefs: uiScale?.arrangeScale,
            readLayout: () => normalize(bag), restoreLayout: value => { bag = normalize(value); paint(); },
            close: (accept, restore = true) => {
              if (!arrange?.close(accept, restore)) setEditing(false, restore, accept);
            },
            switchToHud: arrange && ((readEntry, active) => arrange.switchMode("hud", readEntry, active)) });
        } else {
          if (pending || typeof ScriptLoader === "undefined") return;
          const door = $("pm-dock-reposition"), origin = [$("pmsettings"), $("pausemenu")].find(el => el && !el.hidden);
          const controlPage = origin === $("pmsettings") ? $("pm-panel-controls") : null;
          const request = readyTouch();
          pending = request;
          door?.setAttribute("aria-busy", "true");
          request.catch(() => false).then(ok => {
            if (pending !== request) return;
            cancelPending();
            if (origin?.hidden || controlPage?.hidden) return;
            if (!ok || typeof DockToolbar === "undefined") {
              Log.warn("ui", "The touch layout editor could not load.");
              G.announce?.("Could not open the touch editor. Tap Reposition Touch Controls to retry.", 3, "coach");
            } else setEditing(true, undefined, true, entry);
          });
          return;
        }
      }
      if (!on) cancelPending();
      const was = editing;
      // Open on the bank racing shows, or a first edit of the untouched shared layout would replace it.
      const shown = on && !was && (entry?.side ?? "off") === "off" && savedSide(document.documentElement?.getAttribute?.("data-hud-island"));
      if (shown) entry = { ...entry, side: shown };
      if (on && !draftOpen) {
        draftOpen = true;
        uiScale?.arrangeScale?.begin();
      }
      if (was && !on && !entry?.suspend) finishDraft(accept);
      editing = !!on;
      if (!editing) editSide = "";
      if (typeof document !== "undefined") {
        if (editing) document.body.setAttribute("data-dock-edit", "1");
        else document.body.removeAttribute("data-dock-edit");
        if (was && !editing) document.body.removeAttribute("data-hud-edit-island");
      }
      if (editing !== was) toolbar?.show(editing, restore, entry);
      paint(null, was && !editing);
    }

    // Inject CONTROLS chrome (keeps shellNodes at the ceiling).
    (function ensureControls() {
      if ($("pm-dock-reposition") || typeof document === "undefined") return;
      const mirror = $("pm-mirror");
      const host = mirror && mirror.parentNode;
      if (!host) return;
      const btn = document.createElement("button");
      btn.id = "pm-dock-reposition";
      btn.type = "button";
      Dom.paintPressed(btn, false);
      btn.textContent = "REPOSITION TOUCH CONTROLS";
      const tip = document.createElement("p");
      tip.className = "adv-help";
      tip.id = "pm-dock-reposition-help";
      tip.textContent = "Choose a group or button, then drag it into place. Use Tools to resize, align or reset the selection.";
      const reset = document.createElement("button");
      reset.id = "pm-dock-reset";
      reset.type = "button";
      reset.textContent = "RESET DOCK LAYOUT";
      const after = mirror.nextSibling;
      // Insert after the LEFT-HANDED help paragraph when present.
      let anchor = mirror;
      while (anchor && anchor.nextElementSibling && anchor.nextElementSibling.classList
        && anchor.nextElementSibling.classList.contains("adv-help")
        && anchor.nextElementSibling.id !== "pm-calib-help") {
        anchor = anchor.nextElementSibling;
      }
      const next = anchor ? anchor.nextSibling : after;
      host.insertBefore(btn, next);
      host.insertBefore(tip, btn.nextSibling);
      host.insertBefore(reset, tip.nextSibling);
    })();
    const arrange = arrangeDoor(G, (switchToButtons, close) => HudArrange.create(G, { previewControls, switchToButtons, close }), {
      ready: readyTouch, loaded: () => typeof DockToolbar !== "undefined",
      setEditing, finishDraft,
      isSavedSide: side => !!side && savedSide(document.documentElement?.getAttribute?.("data-hud-island")) === side,
    });
    arrangeController = arrange;
    raceStartOffer(G, ids => arrange?.recover?.(ids));

    // BUTTON SHAPE row, injected under BUTTON OPACITY (the shell's node count is
    // at its ceiling, so new SETTINGS chrome is built here, like REPOSITION).
    (function ensureShapeRow() {
      if (typeof SettingRow === "undefined" || !SettingRow.build || !SettingRow.wire || typeof document === "undefined") return;
      if (!$("pm-btnshape")) {
        const opacity = $("pm-btnopacity");
        const after = opacity && opacity.closest ? opacity.closest(".tune-row") : null;
        if (!after || !after.parentNode) return;
        const built = SettingRow.build("pm-btnshape", "BUTTON SHAPE", SHAPES);
        const note = document.createElement("p");
        note.className = "adv-help";
        note.id = "pm-btnshape-help";
        note.textContent = "The corners of the pedals, arrows and race buttons. AUTO keeps round taps with squircle pedals. Tap REPOSITION TOUCH CONTROLS to change size and shape on the race screen.";
        after.parentNode.insertBefore(built.row, after.nextSibling);
        after.parentNode.insertBefore(note, built.row.nextSibling);
      }
      SettingRow.wire("pm-btnshape", { values: SHAPES, read: () => shape, write: (v) => setShape(v) });
    })();

    const repoBtn = $("pm-dock-reposition");
    if (repoBtn) repoBtn.onclick = () => {
      if (arrange) return arrange.open("buttons", repoBtn);
      setEditing(!editing);
      if (editing && G.announce) G.announce("Drag, size and shape the controls, then DONE.", 3, "coach");
    };
    const resetBtn = $("pm-dock-reset");
    // A full RESET clears the scheme's notch banks too: apply() prefers a byIsland bank over the shared one (#9477).
    function resetScheme() {
      const s = schemeOf();
      bag[s] = emptyScheme();
      for (const side of ["left", "right"]) delete bag.byIsland?.[side]?.[s];
      bag = normalize(bag);
      save(store, bag);
      paint();
      return s;
    }
    if (resetBtn) resetBtn.onclick = () => {
      const s = resetScheme();
      if (G.announce) G.announce("Dock layout reset for " + s.toUpperCase(), 2, "coach");
    };

    /* #11305 H5: six viewport events can land in one frame (a rotation fires
       resize, orientationchange, screen.orientation and visualViewport), and
       each paint measures the pad, writes and refits the HUD: fold them into one
       frame like scale.js layoutRaf. A live drag still cancels at once.
       iOS can fire them all with the old sizes and nothing once the new ones land
       (sheet-shape.js SETTLE_MS): one timer paints once more, restarted per event. */
    let viewportRaf = 0, viewportTimer = 0;
    function viewportPaint() { viewportRaf = 0; syncGuide(); if (!toolbar?.dragging()) paint(); }
    function viewportChanged() {
      clearTimeout(viewportTimer); viewportTimer = setTimeout(viewportPaint, 1500);
      if (toolbar?.dragging()) { toolbar.cancelDrag(); syncGuide(); return; }
      if (typeof requestAnimationFrame !== "function") { viewportPaint(); return; }
      if (!viewportRaf) viewportRaf = requestAnimationFrame(viewportPaint);
    }
    // apply() bakes the fractions into PIXELS of the pad at paint time, so a
    // rotation must repaint: a portrait offset kept its pixels in landscape and
    // pushed the dock off the top (the header promises relative placement).
    if (typeof window !== "undefined" && window.addEventListener) {
      window.addEventListener("resize", viewportChanged, { passive: true });
      window.addEventListener("orientationchange", viewportChanged, { passive: true });
      window.screen?.orientation?.addEventListener?.("change", viewportChanged);
      window.addEventListener("pageshow", viewportChanged);
      document.addEventListener?.("visibilitychange", viewportChanged);
      if (window.visualViewport && window.visualViewport.addEventListener)
        window.visualViewport.addEventListener("resize", viewportChanged, { passive: true });
    }
    // LEFT-HANDED flips a body class with no resize: repaint or a moved group sits off screen.
    if (typeof MutationObserver !== "undefined" && typeof document !== "undefined" && document.body) {
      let mirrored = inboard("L") < 0, preview = editPreview();
      new MutationObserver(() => {
        const m = inboard("L") < 0, p = editPreview();
        if (m !== mirrored || p !== preview) { mirrored = m; preview = p; viewportChanged(); }
      }).observe(document.body, { attributes: true, attributeFilter: ["class", "data-hud-edit-island"] });
    }
    // The offset divides by the dock's zoom, which changes at race start with no resize.
    if (typeof ResizeObserver !== "undefined") {
      const ro = new ResizeObserver(() => { if (!toolbar?.dragging()) paint(); });
      const d = docks();
      for (const side of SIDES) if (d[side]) ro.observe(d[side]);
    }

    function syncGuide() {
      if (typeof SettingsExport !== "undefined") cutoutGuide(document.documentElement, store?.get(GUIDE_KEY, "iphone15"));
    }
    syncGuide();

    // Re-apply when the player switches STEERING INPUT (store.set notifies
    // `{ key }` singular; bulk restore may also send `{ keys }`).
    if (store && store.subscribe) {
      store.subscribe((change) => {
        if (!change) return;
        if (change.key === GUIDE_KEY || change.keys?.includes(GUIDE_KEY)) syncGuide();
        if (change.key === SHAPE_KEY || (Array.isArray(change.keys) && change.keys.includes(SHAPE_KEY))) {
          const v = shapeOf(store.get(SHAPE_KEY, null));
          if (v !== shape) setShape(v);
        }
        const hit = (k) => k === "steerMode" || k === KEY || k === ISLAND_KEY;
        if (change.key === "hudBtnScale" || change.keys?.includes("hudBtnScale")) uiScale?.applyBtnScale?.();
        if (hit(change.key) || change.keys?.some(hit)) {
          toolbar?.cancelDrag();
          bag = load(store);
          paint();
          toolbar?.paint();
        }
      });
    }

    paint();
    return {
      apply: paint,
      editing: () => editing,
      setEditing,
      bag: () => normalize(bag),
      schemeOf,
      shape: () => shape,
      setShape,
    };
  }

  // Read preferences on a layout change. The drag path only updates translations.
  function attr(el, key, value) {
    if (!el?.getAttribute || el.getAttribute(key) === value) return;
    if (value === null) el.removeAttribute(key);
    else el.setAttribute(key, value);
  }
  function prop(el, key, value) {
    if (!el?.style?.getPropertyValue || el.style.getPropertyValue(key) === value) return;
    if (value) el.style.setProperty(key, value);
    else el.style.removeProperty(key);
  }
  function applyControl(el, control) {
    prop(el, "--control-scale", control?.size ? String(control.size / 100) : "");
    for (const axis of ["width", "height"]) {
      prop(el, "--control-" + axis, control?.[axis] ? String(control[axis] / 100) : "");
    }
    attr(el, "data-control-dimensions", control?.width || control?.height ? "" : null);
    attr(el, "data-control-size", control?.size ? "" : null);
    attr(el, "data-control-shape", control?.shape || null);
  }
  function applyControls(scheme, docks) {
    if (typeof document === "undefined" || !document.querySelectorAll) return;
    const custom = !isIdentity(scheme, true) || document.body?.hasAttribute?.("data-dock-edit");
    for (const dock of Object.values(docks || {})) {
      attr(dock, "data-drive-layout", scheme.layout || null);
      attr(dock, "data-dock-custom", custom ? "" : null);
    }
    const steer = document.getElementById("grp-steer");
    attr(steer, "data-steer-gap", scheme.gap == null ? null : "");
    prop(steer, "--steer-gap", scheme.gap == null ? "" : scheme.gap + "px");
    for (const el of document.querySelectorAll(".dock-grp .touchbtn")) applyControl(el, scheme.controls?.[el.id]);
    applyControl(tearButton(), scheme.controls?.[TEAR]);
  }

  /** ARRANGE HUD's pause-card door (create() opens it). js/ui/hud-arrange.js is LAZY_UI_PRESETS: the first
   *  tap loads it with the HUD customization policy, calls make() (HudArrange.create(G)) once and opens the editor; a failed load logs and
   *  the next tap retries. */
  function arrangeDoor(G, make, touch) {
    const { $ } = G;
    if (typeof document === "undefined" || $("pm-hud-arrange")) return null;
    const hudHost = $("pm-hud-details");
    const anchor = hudHost ? $("pm-hud-details-sum") : ($("pm-dock-reset") || $("pm-dock-reposition-help") || $("pm-mirror"));
    const host = anchor && anchor.parentNode;
    if (!host) return null;
    const btn = document.createElement("button");
    btn.id = "pm-hud-arrange";
    btn.type = "button";
    Dom.paintPressed(btn, false);
    btn.textContent = "ARRANGE HUD";
    const tip = document.createElement("p");
    tip.className = "adv-help";
    tip.id = "pm-hud-arrange-help";
    // A failed open says why (#9270): the HUD door used to clear aria-busy and stay silent, so a refused lazy
    // load (a newer build went live under an open app: UpdateCheck refuses until a reload) read as a dead button.
    const HELP = tip.textContent = "Drag panels into place or use Tools to resize, align or preview them. Red outlines mark overlaps.";
    const help = t => (tip.textContent = t || HELP, t ? tip.dataset.help = "keep" : delete tip.dataset.help);   // HIDE help keeps a failure
    let editor = null, load = null, pendingDoor = null, session = null;
    const dialogs = [$("pmsettings"), $("pausemenu")].filter(Boolean);
    const currentDialog = () => dialogs.find(el => !el.hidden);
    const ready = () => typeof HudArrange !== "undefined" ? Promise.resolve(true)
      : lazy(["js/ui/hud-arrange.js", "js/ui/arrange-number.js", ...(typeof RetiredCard === "undefined" ? ["js/race/retired-card.js"] : [])]);
    async function switchMode(mode, readEntry, active) {
      const from = session?.mode;
      const loaded = await (mode === "hud" ? loadHud() : touch.ready());
      if (!loaded || !session || session.mode !== from || !active()) return false;
      let { side } = readEntry();
      if (mode === "hud" && touch.isSavedSide?.(side)) side = "off";   // no notch here: the HUD keeps its own layout
      setMode(from, false, false, { suspend: true });
      const resume = session.visited.has(mode);
      session.mode = mode;
      session.visited.add(mode);
      setMode(mode, true, true, { side, opener: session.opener, resume });
      return true;
    }
    function setMode(mode, on, accept, entry) {
      if (mode === "hud") editor.setEditing(on, false, accept, entry);
      else touch.setEditing(on, false, accept, entry);
    }
    function close(accept = true, restore = true) {
      if (!session) return false;
      const { mode, origin, opener } = session;
      session = null;
      const finish = () => {
        setMode(mode, false, accept);
        if (mode === "hud") touch.finishDraft(accept);
        else editor?.finishDraft(accept);
      };
      if (G.store?.batch) G.store.batch(finish); else finish();
      placeTear();   // the map may have moved under TEAR's default spot
      if (restore && origin) {
        origin.hidden = false;
        queueMicrotask(() => {
          if (!session && !opener.closest?.("[hidden], [inert]")) opener.focus?.({ preventScroll: true });
        });
      }
      return true;
    }
    function loadHud() {
      if (editor) return Promise.resolve(editor);
      if (load) return load;
      const policy = typeof HudLayout !== "undefined" && HudLayout.ensureEditor ? HudLayout.ensureEditor() : true;
      return load = Promise.all([ready(), policy]).catch(() => [false]).then(results => {
        load = null;
        editor = results.every(Boolean) && typeof HudArrange !== "undefined"
          ? make(touch && ((readEntry, active) => switchMode("buttons", readEntry, active)), touch && close) : null;
        if (!editor) Log.warn("ui", "the ARRANGE HUD editor did not load — the next tap retries");
        return editor;
      });
    }
    function cancelDoorOpen() {
      pendingDoor?.door.removeAttribute("aria-busy");
      pendingDoor = null;
    }
    if (typeof SettingsNav !== "undefined") SettingsNav.onLeave(() => (cancelDoorOpen(), help()));
    if (typeof MutationObserver !== "undefined") {
      const observer = new MutationObserver(records => {
        if (pendingDoor && records.some(record => record.target === pendingDoor.origin)) cancelDoorOpen();
      });
      for (const origin of dialogs) observer.observe(origin, { attributes: true, attributeFilter: ["hidden"] });
    }
    function open(mode, door) {
      if (session || door.closest?.("[hidden], [inert]")) return;
      const origin = currentDialog();
      const start = () => {
        help();
        if (origin?.hidden || door.closest?.("[hidden], [inert]")) return;
        if (!touch) return editor.setEditing(!editor.isEditing(), undefined, true, { opener: door });
        session = { mode, origin, opener: door, visited: new Set([mode]) };
        setMode(mode, true, true, { opener: door });
      };
      if (pendingDoor) return;
      if (mode === "hud" ? editor : touch.loaded?.()) return start();
      door.setAttribute("aria-busy", "true");
      const request = pendingDoor = { door, origin };
      (mode === "hud" ? loadHud() : touch.ready()).then(next => {
        if (pendingDoor !== request) return;
        cancelDoorOpen();
        if (next) return start();
        const what = mode == "hud" ? "ARRANGE HUD" : "touch controls", msg = typeof UpdateCheck != "undefined" && UpdateCheck.blocksLazyLoad({ quiet: true })
          ? "New version ready. Reload to open " + what + "." : "Could not open " + what + ". Tap again to retry.";
        G.announce?.(msg, 3, "coach");
        mode == "hud" && help(msg);
      });
    }
    btn.onclick = () => open("hud", btn);
    host.insertBefore(btn, anchor.nextSibling);
    host.insertBefore(tip, btn.nextSibling);
    const display = $("pm-open-display");
    if (touch && display?.parentNode) {
      const arrange = document.createElement("button");
      arrange.id = "pm-arrange-layout";
      arrange.type = "button";
      arrange.textContent = "ARRANGE HUD & CONTROLS";
      arrange.onclick = () => open("hud", arrange);
      display.parentNode.insertBefore(arrange, display.nextSibling);
    }
    // #14055: the race-start offer's tap — the HUD editor's own Bring Into View, never beside an open session.
    const recover = ids => session ? "" : loadHud().then(ed => ed ? ed.recoverOffScreen(ids) : "Could not open ARRANGE HUD. Open it from Pause to bring items into view.");
    return touch ? { open, close, switchMode, recover } : btn;
  }

  return Object.freeze({
    KEY, SCHEMES, SIDES, MAX, SHAPE_KEY, SHAPES, DRIVE_LAYOUTS, arrangeDoor,
    requested: () => requested, placeTear, clampXY, normalize, load, save, apply, isIdentity, emptyScheme, usablePad, create, shapeOf, applyShape, sizeStep,
    islandSide, islandBounds, islandHudBand, islandWidget, cutoutGuide, raceStartOffer,
    openArrange: (mode, opener) => arrangeController?.open(mode, opener),
    cancelArrange: () => arrangeController?.close(false),
  });
})();
