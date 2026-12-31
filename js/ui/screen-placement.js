/* Region geometry is sparse. An absent property falls back to the owning
   screen's CSS (including its existing per-screen settings and breakpoints).
   Store viewport percentages, never the measured dimensions of this device. */
window.ScreenPlacement = (function () {
  "use strict";

  const KEY = "screenPlacement";
  const SHAPES = ["portrait", "landscape"];
  const limits = { x: [-50, 50], y: [-50, 50], width: [5, 100], height: [5, 100], diameter: [5, 100], scale: [0.5, 2],
    textSize: [0.8, 1.8], buttonWidth: [10, 100], buttonHeight: [44, 104],
    formWidth: [10, 100], cornerRadius: [0, 40], rowGap: [0, 48], columnGap: [0, 48] };
  const fontSteps = ["micro", "1", "2", "3", "4", "5", "6"];
  const buttons = ':is(button, [role="button"], input[type="button"], input[type="submit"], input[type="reset"])';
  const formControls = 'select, textarea, input:not([type]), input[type="text"], input[type="search"], input[type="range"]';
  const sheets = new Map();
  let garageRevision = 0, garagePanelMoved = false;
  let editorZoom = new WeakMap();
  const registry = () => typeof ScreenRegions === "undefined" ? {} : ScreenRegions;
  // body[data-shape] first: the shape looks swap on (#14143 H13); the media query where none is stamped.
  const orientation = () => ({ tall: "portrait", wide: "landscape" })[globalThis.document?.body?.getAttribute("data-shape")] || UiShape.orientation();
  function shape(value) {
    if (!value) return orientation();
    if (value === "wide") return "landscape";
    if (value === "tall") return "portrait";
    return SHAPES.includes(value) ? value : null;
  }
  function fieldValue(key, value, config) {
    const [min, max] = limits[key];
    const ceiling = key === "width" ? config.maxWidth : key === "height" ? config.maxHeight : null;
    return Math.round(1000 * Math.min(ceiling || max, Math.max(min, value))) / 1000;
  }
  function cleanRegions(id, raw) {
    const out = {};
    if (!Object.hasOwn(registry(), id) || !raw || typeof raw !== "object") return out;
    for (const [region, config] of Object.entries(registry()[id].regions)) {
      if (!Object.hasOwn(raw, region) || !raw[region]) continue;
      const fields = {};
      for (const key of Object.keys(limits)) {
        const value = raw[region][key];
        if (!Number.isFinite(value) || config[key] === false || key === "diameter" && !config.diameter) continue;
        if ((key === "x" || key === "y") && !value || (key === "scale" || key === "textSize") && value === 1) continue;
        fields[key] = fieldValue(key, value, config);
      }
      if (fields.diameter) { delete fields.width; delete fields.height; }
      const align = raw[region].textAlign;
      if (config.textAlign !== false && ["start", "center", "end"].includes(align)) fields.textAlign = align;
      if (Object.keys(fields).length) out[region] = fields;
    }
    return out;
  }
  function normalize(raw) {
    const out = { v: 1, screens: {} };
    if (raw?.v !== 1 || !raw.screens) return out;
    for (const id of Object.keys(registry())) {
      for (const dir of SHAPES) {
        const map = cleanRegions(id, raw.screens[id]?.[dir]);
        if (!Object.keys(map).length) continue;
        (out.screens[id] ||= {})[dir] = map;
      }
    }
    return out;
  }
  function read(id, dir) {
    const raw = GameStore.store.get(KEY, null);
    return cleanRegions(id, raw?.v === 1 ? raw.screens?.[id]?.[shape(dir)] : null);
  }
  // A screen id this build does not register (renamed, retired, or from a newer
  // build) is kept verbatim on save; only registered screens are re-cleaned (#14141 H6).
  function unknownScreens(raw) {
    const out = {};
    if (raw?.v !== 1 || !raw.screens || typeof raw.screens !== "object") return out;
    for (const [id, value] of Object.entries(raw.screens)) {
      if (!Object.hasOwn(registry(), id) && value && typeof value === "object") out[id] = value;
    }
    return out;
  }
  const isFuture = (raw) => Number(raw?.v) > 1;
  let warned = false;
  const KEPT = "The screen layout was saved by a newer version and is kept.";
  function warnBlob(raw) {
    if (!warned && typeof Log !== "undefined") Log.warn("ui", "Screen placement: stored version " + JSON.stringify(raw?.v) + " is newer than v1; kept, edits are not saved");
    warned = true;
    if (typeof LiveRegion !== "undefined") try { LiveRegion.say(KEPT, "save"); } catch (_) { /* announcing never blocks the keep */ }
  }
  function save(id, dir, map) {
    const side = shape(dir);
    if (!side || !Object.hasOwn(registry(), id)) return false;
    const stored = GameStore.store.get(KEY, null);
    if (isFuture(stored)) { warnBlob(stored); return false; }
    const data = normalize(stored);
    (data.screens[id] ||= {})[side] = map;
    const next = normalize(data);
    Object.assign(next.screens, unknownScreens(stored));
    return GameStore.store.set(KEY, Object.keys(next.screens).length ? next : undefined);
  }

  // Safe-area clamp (#6596). The stored offsets and sizes are viewport units
  // and stay exactly as saved; the applied sheet caps sizes at the safe box and
  // a measured shift pulls a moved region back inside it. The shift lives in
  // two registered, non-inherited properties on the region's own node.
  const SHIFT = ["--sp-dx", "--sp-dy"];
  const shiftRule = SHIFT.map(name => '@property ' + name + '{syntax:"<length>";inherits:false;initial-value:0px}').join('\n');
  const clamped = new Map();
  let observer = null;
  // Pixels to move [lo, hi] into [min, max]; an extent larger than the box is
  // left alone (it cannot fit, and its start edge is the screen's own choice).
  function axisShift(lo, hi, min, max) {
    if (hi - lo > max - min + 0.5) return 0;
    if (lo < min - 0.5) return min - lo;
    if (hi > max + 0.5) return max - hi;
    return 0;
  }
  function safeShift(rect, box, axes = { x: true, y: true }) {
    return { dx: axes.x ? axisShift(rect.left, rect.right, box.left, box.right) : 0,
      dy: axes.y ? axisShift(rect.top, rect.bottom, box.top, box.bottom) : 0 };
  }
  // #7725: a placed garage dock (#cs-stack) stays out of the setup sheet. The safe box loses the sheet's side of the
  // dock, with the dock's own gap left between them, so the same pull-back that keeps a moved region on screen keeps
  // CAMERA / PHOTO / ACTIVE AERO clear of CLOSE GARAGE and the category column. Default profiles never shift.
  function dockBox(rect, box, sheet, gap) {
    // A dock stacked above or below the sheet (portrait, narrow landscape: grid row 2) has nothing to avoid sideways.
    if (!sheet || (!sheet.width && !sheet.height) || rect.bottom <= sheet.top || rect.top >= sheet.bottom) return box;
    const out = { ...box };
    if (rect.left + rect.right < sheet.left + sheet.right) out.right = Math.min(box.right, sheet.left - gap);
    else out.left = Math.max(box.left, sheet.right + gap);
    return out;
  }
  function safeBox() {
    const de = document.documentElement, cs = getComputedStyle(de);
    const inset = name => parseFloat(cs.getPropertyValue(name)) || 0;
    const vw = de.clientWidth || window.innerWidth, vh = de.clientHeight || window.innerHeight;
    return { left: inset("--sal"), top: inset("--sat"), right: vw - inset("--sar"), bottom: vh - inset("--sab") };
  }
  // A size never exceeds the safe box once the region's own scale is drawn.
  const safeSize = (n, z, unit, scale = 1) => 'min(' + n / z + unit + ',calc((100' + unit + ' - ' +
    (unit === 'vw' ? 'var(--sal,0px) - var(--sar,0px)' : 'var(--sat,0px) - var(--sab,0px)') + ') / ' + z * scale + '))';
  const rectOf = node => typeof CssZoom !== "undefined" ? CssZoom.viewportRect(node) : node.getBoundingClientRect();
  const zoomOf = node => typeof CssZoom !== "undefined" ? CssZoom.of(node) : node.currentCSSZoom || 1;
  // Each clamp starts from no shift, so a rect read mid entry animation (the
  // sheet-in rise) is replaced on animationend rather than kept. The shift is
  // in the node's zoomed units; later passes trim what the first left over.
  // #14003: a moved stick region measures the disc it PAINTS too: the sized
  // .pc-stick can outgrow its wrapper, and clamping only the wrapper left
  // #pc-move 27 px into the safe area.
  function unionRect(rects) {
    const live = rects.filter(r => r && (r.width || r.height));
    if (!live.length) return rects[0];
    const left = Math.min(...live.map(r => r.left)), top = Math.min(...live.map(r => r.top));
    const right = Math.max(...live.map(r => r.right)), bottom = Math.max(...live.map(r => r.bottom));
    return { left, top, right, bottom, width: right - left, height: bottom - top };
  }
  const paintedRect = (node, paint) => !paint || paint === ":scope" ? rectOf(node)
    : unionRect([rectOf(node), ...[...node.querySelectorAll(paint)].map(rectOf)]);
  // A moved photo stick keeps a safe-box cap (#14003): the docked cap measures the dock, so a move
  // used to drop it and leave max(floor, requested) uncapped.
  const stickCap = requested => 'min(' + requested + ',calc((100vw - var(--sal,0px) - var(--sar,0px)) / var(--pc-control-z,1)),' +
    'calc((100svh - var(--sat,0px) - var(--sab,0px)) / var(--pc-control-z,1) - var(--pc-label-space,0px)))';
  // Content below a scroller's fold is reached by scrolling, so a scale alone never pulls it over the screen.
  function scrolls(node, axis) {
    for (let el = node.parentElement; el && el !== document.body; el = el.parentElement) {
      if (/auto|scroll/.test(getComputedStyle(el)["overflow" + axis]) &&
        (axis === "Y" ? el.scrollHeight > el.clientHeight + 1 : el.scrollWidth > el.clientWidth + 1)) return true;
    }
    return false;
  }
  function clampNode(node, moved, paint, scaled) {
    for (const name of SHIFT) node.style.removeProperty(name);
    const axes = { x: moved.x || (scaled && !scrolls(node, "X")), y: moved.y || (scaled && !scrolls(node, "Y")) };
    for (let pass = 0; pass < 3; pass++) {
      const r = paintedRect(node, paint);
      if (!r.width && !r.height) return;
      let box = safeBox();
      if (node.id === "cs-stack") {
        const sheet = document.getElementById("cs-inner");
        if (sheet) box = dockBox(r, box, rectOf(sheet), parseFloat(getComputedStyle(node).getPropertyValue("--gap")) || 8);
      }
      const { dx, dy } = safeShift(r, box, axes);
      if (!dx && !dy) return;
      const z = zoomOf(node);
      [dx, dy].forEach((d, i) => {
        if (!d) return;
        const was = parseFloat(node.style.getPropertyValue(SHIFT[i])) || 0;
        node.style.setProperty(SHIFT[i], Math.round(100 * (was + d / z)) / 100 + 'px');
      });
    }
  }
  // Nodes are queried on every clamp: a tab or list the host rebuilds after
  // apply is picked up (and observed) the next time anything re-runs it. A node
  // the host replaced is dropped first, so the Set and observer never pin a
  // detached subtree (#12510 U3).
  function clampRegions(id) {
    const entry = clamped.get(id);
    if (!entry) return;
    for (const node of entry.nodes) if (!node.isConnected) { entry.nodes.delete(node); observer?.unobserve(node); }
    for (const { target, axes, paint, scaled } of entry.regions) {
      for (const node of document.querySelectorAll(target)) {
        if (!entry.nodes.has(node)) { entry.nodes.add(node); observer?.observe(node); }
        clampNode(node, axes, paint, scaled);
      }
    }
  }
  function unclamp(id) {
    const entry = clamped.get(id);
    if (!entry) return;
    for (const node of entry.nodes) {
      for (const name of SHIFT) node.style.removeProperty(name);
      observer?.unobserve(node);
    }
    entry.mutations?.disconnect();
    clamped.delete(id);
  }
  let pending = new Set(), frame = 0;
  function later(id) {
    pending.add(id);
    if (frame) return;
    frame = window.requestAnimationFrame(() => {
      const ids = pending;
      pending = new Set(); frame = 0;
      for (const key of ids) clampRegions(key);
    });
  }
  // A screen applied while hidden measures 0x0: its first layout and later
  // resizes come from the size observer, rebuilt children from the root's
  // mutations, and the settled position from the end of an entry animation.
  function watch(id, root) {
    const entry = clamped.get(id);
    if (!entry) return;
    if (typeof ResizeObserver !== "undefined") {
      observer ||= new ResizeObserver(entries => {
        for (const e of entries) for (const [key, value] of clamped) if (value.nodes.has(e.target)) later(key);
      });
      for (const node of entry.nodes) observer.observe(node);
    }
    if (typeof MutationObserver !== "undefined") {
      entry.mutations = new MutationObserver(() => later(id));
      for (const node of document.querySelectorAll(root)) entry.mutations.observe(node, { childList: true, subtree: true });
    }
  }
  if (typeof document !== "undefined" && document.addEventListener) {
    const settled = event => {
      for (const [key, value] of clamped) {
        for (const node of value.nodes) if (event.target === node || event.target.contains?.(node)) { later(key); break; }
      }
    };
    document.addEventListener("animationend", settled, true);
    document.addEventListener("transitionend", settled, true);
  }

  // One stylesheet per customized screen also covers children rebuilt after
  // entry (career tabs, standings, etc). Removing it restores the live host's
  // styles, even if the host updated them while the editor was open.
  function apply(id, raw) {
    if (typeof document === "undefined" || !Object.hasOwn(registry(), id)) return;
    const map = cleanRegions(id, raw);
    let sheet = sheets.get(id);
    unclamp(id);
    if (!Object.keys(map).length) {
      if (sheet) {
        sheet.remove();
        sheets.delete(id);
        if (id === "carsetup") { garageRevision++; garagePanelMoved = false; }
      }
      return;
    }
    const config = registry()[id];
    const editor = document.getElementById("screen-arranger");
    let zoom;
    if (editor?.open && editor.dataset.editingScreen === id) {
      zoom = editorZoom.get(editor);
      if (!zoom) { zoom = new Map(); editorZoom.set(editor, zoom); }
    }
    const rules = [], moved = [];
    if (Object.values(map).some(fields => fields.textSize)) {
      // Resolve the global accessibility ladder on the root, before overriding
      // the same tokens in a region. Theme and text-size changes stay live.
      rules.push(':root{' + fontSteps.map(step => '--arrange-base-' + step + ':var(--fs-' + step + ',1rem)').join(';') + '}');
    }
    for (const [region, fields] of Object.entries(map)) {
      const part = config.regions[region].selector;
      const target = ':is(' + config.root + ') :is(' + part + '), :is(' + config.root + '):is(' + part + ')';
      let z = zoom?.get(region);
      if (!z) {
        const node = document.querySelector(target);
        z = node?.currentCSSZoom || 1;
        zoom?.set(region, z);
      }
      const declarations = [];
      // A scale alone can push a region past the edge too (#15708), so it takes the same shift and clamp as a move.
      if (fields.x || fields.y || fields.scale) {
        declarations.push('translate:calc(' + ((fields.x || 0) / z) + 'vw + var(--sp-dx,0px)) calc(' + ((fields.y || 0) / z) + 'vh + var(--sp-dy,0px))');
        moved.push({ target, axes: { x: !!(fields.x || fields.width), y: !!(fields.y || fields.height) }, scaled: !!fields.scale,
          paint: fields.diameter ? config.regions[region].diameter : null });
      }
      if (fields.diameter) {
        const stick = config.regions[region].diameter;
        const disc = stick === ":scope" ? target : ':is(' + target + ') ' + stick;
        // Studio and free flight can change the wrapper's zoom without rotating.
        const photo = id === "photo-controls";
        const requested = photo ? 'calc(' + fields.diameter + 'vmin / var(--pc-control-z,1))' : fields.diameter / z + 'vmin';
        const floor = photo ? 'calc(44px / var(--pc-control-z,1) / ' + (fields.scale || 1) + ')' : 44 / (z * (fields.scale || 1)) + 'px';
        const fit = photo ? 'min(' + requested + ',var(--pc-max-diameter,' + requested + '))' : requested;
        const size = 'max(' + floor + ',' + fit + ')';
        rules.push(disc + '{width:' + size + ' !important;height:' + size + ' !important;box-sizing:border-box !important}');
        if (photo) {
          rules.push(config.root + '{--pc-' + region + '-diameter:' + fields.diameter + 'vmin}');
          if (fields.x || fields.y) declarations.push('--pc-max-diameter:' + stickCap(requested));
          rules.push(disc + ' .pc-nub{width:39%;height:39%;margin:0;translate:-50% -50%}');
        }
      }
      if (fields.width) {
        const width = safeSize(fields.width, z, 'vw', fields.scale);
        declarations.push('width:' + width);
        // Wide telemetry uses spare row space until the player gives the trace a width.
        if (id === "telemetry-detail" && region === "charts") declarations.push('--dh-trace-flex:0 1 auto');
        if (region === "window" && config.tuner) {
          rules.push('body:has(> ' + config.root + ':not([hidden])){--dock-w:' + width + ' !important}');
        }
        // The LOOK pad and altitude column are placed from --ps-dock-px; a chosen panel width must move it too, or they sit under the panel (#7727).
        if (id === "photo-studio" && region === "panel") rules.push('@media (min-width:641px){body:has(' + config.root + ':not([hidden])){--ps-dock-px:calc((' + width + ') * var(--ui-scale) + var(--safe-r)) !important}}');
        // The adjacent camera controls consume the sheet's own width token.
        if (id === "carsetup" && region === "panel") rules.push('#carsetup{--cs-sheet-w:' + width + ' !important}');
        if (id === "career" && (region === "navigation" || region === "calendar")) {
          // The Career slot picker can be a two-column grid even when its
          // sheet is in stacked mode. Set the track as well as its contents.
          const track = 'clamp(22%, ' + width + ', 72%)';
          const left = track + ' minmax(0, 1fr)', right = 'minmax(0, 1fr) ' + track;
          const nav = region === "navigation";
          const columns = order => '{grid-template-columns:' + order + ' !important}';
          const paired = '#career #cr-inner[data-pair="on"]';
          const slots = '#cr-inner:not([data-pair="on"]):not([data-shape="tall"]):has(#cr-left .cr-slot):has(#cr-right .cr-slot) > #cr-body';
          rules.push(paired + columns(nav ? left : right), slots + columns(nav ? left : right),
            ':root[data-look-career-side="swapped"] ' + paired + columns(nav ? right : left));
          declarations.push('max-width:100%', 'box-sizing:border-box');
        }
      }
      if (fields.height) declarations.push('height:' + safeSize(fields.height, z, 'vh', fields.scale), 'overflow:auto');
      if (fields.scale) {
        declarations.push('scale:' + fields.scale);
        if (id === "carsetup" && region === "camera") declarations.push('--cs-placement-scale:' + fields.scale);
      }
      const scope = ':is(' + target + ')';
      if (fields.textSize) {
        declarations.push('--arrange-text-size:' + fields.textSize);
        for (const step of fontSteps) declarations.push('--fs-' + step + ':max(var(--fs-floor,0px),calc(var(--arrange-base-' + step + ') * ' + fields.textSize + '))');
        // Give inherited body copy a size too. A heading or button that owns a
        // font rule keeps that rule, including its relative size in the ladder.
        rules.push('@layer reset{:where(' + target + '){font-size:calc(1em * ' + fields.textSize + ')}}');
      }
      if (fields.rowGap !== undefined) declarations.push('row-gap:' + fields.rowGap + 'px');
      if (fields.columnGap !== undefined) declarations.push('column-gap:' + fields.columnGap + 'px');
      if (fields.textAlign) {
        declarations.push('text-align:' + fields.textAlign);
        rules.push(scope + ' :is(h1,h2,h3,h4,h5,h6,p,label,button,select,textarea,input[type="text"],input[type="search"]){text-align:' + fields.textAlign + ' !important}');
      }
      if (fields.cornerRadius !== undefined) {
        declarations.push('border-radius:' + fields.cornerRadius + 'px');
        rules.push(scope + ' :is(' + buttons + ',' + formControls + '){border-radius:' + fields.cornerRadius + 'px !important}');
      }
      if (fields.formWidth) {
        const form = ':is(' + formControls + ')';
        rules.push(scope + form + ',' + scope + ' ' + form + '{width:' + fields.formWidth + '% !important;max-width:100% !important;' +
          'min-width:min(100%,max(' + Math.max(44, 44 / z) + 'px,var(--tap-paint,44px))) !important;box-sizing:border-box !important;flex:0 1 auto !important}');
      }
      if (declarations.length) rules.push(target + '{' + declarations.map(d => d + ' !important').join(';') + '}');
      if (fields.buttonWidth || fields.buttonHeight) {
        const style = [];
        const tap = Math.max(44, 44 / z) + 'px';
        if (fields.buttonWidth) {
          style.push('width:' + fields.buttonWidth + '%', 'max-width:100%', 'box-sizing:border-box',
            'min-width:min(100%,max(' + tap + ',var(--tap-paint,44px)))', 'flex-basis:auto', 'flex-grow:0');
          // A chevron/select group normally shrink-wraps its contents. Give the
          // percentage a definite base and wrap the group at larger widths.
          const group = '.set-row > div:has(> button[data-step])';
          rules.push(scope + ' ' + group + ',' + scope + group + ',' + group + ':has(> ' + scope +
            '){width:100% !important;flex-wrap:wrap !important}');
        }
        // BUTTON WIDTH sizes chips, tabs and steppers, never a block action: a full-row
        // .bigbtn or a panel's own button (DOWNLOAD BACKUP in a tabpanel) shrank to a
        // 100 px chip in portrait (#14018 N4). A region that IS one button (Race Settings
        // "start" = #rs-go) was picked by hand and keeps its width. BUTTON HEIGHT still
        // reaches every button.
        const put = (self, inner, css) => css.length && rules.push(scope + self + ',' + scope + ' ' + inner + '{' + css.map(d => d + ' !important').join(';') + '}');
        put(buttons, buttons + ':not(.bigbtn, [role="tabpanel"] > *, .pm-group > *)', style);
        if (fields.buttonHeight) put(buttons, buttons, ['min-height:max(' + fields.buttonHeight + 'px,' + tap + ',var(--tap-paint,44px))']);
      }
    }
    if (!sheet) {
      sheet = document.createElement("style");
      sheet.dataset.screenPlacement = id;
      document.head.appendChild(sheet);
      sheets.set(id, sheet);
    }
    if (moved.length) rules.unshift(shiftRule);
    const css = rules.join('\n');
    if (sheet.textContent !== css) {
      sheet.textContent = css;
      if (id === "carsetup") { garageRevision++; garagePanelMoved = !!map.panel; }
    }
    if (moved.length) {
      const nodes = new Set(moved.flatMap(({ target }) => [...document.querySelectorAll(target)]));
      clamped.set(id, { regions: moved, nodes });
      clampRegions(id);
      watch(id, config.root);
    }
  }
  // These settings belong to one screen across both orientations. Popup
  // preferences are shared, so a reset here must never change that store key.
  const legacy = {
    pausemenu: ["pause", ["w", "gap", "vpos", "music", "build"]],
    datahub: ["datahub", ["w"]],
    select: ["select", ["w", "density", "tile", "rows", "names", "strip"]],
    "race-settings": ["race", ["w", "density", "cols", "presets"]],
    career: ["career", ["w", "density", "layout", "split", "side"]],
    carsetup: ["garage", ["density", "side", "pw", "ph", "stats"]],
    trackdesigner: ["designer", ["size", "split", "profile"]],
  };
  function resetLegacy(id, mode) {
    const owned = legacy[id];
    if (!owned || typeof ScreenLooks === "undefined") return true;
    let durable = ScreenLooks.resetGeometry(...owned, mode);
    if (id === "pausemenu" && typeof PauseOpts !== "undefined") {
      if (mode === "preview") {
        delete document.documentElement.dataset.pauseLayout;
        delete document.documentElement.dataset.pauseSide;
      } else {
        if (mode === "save") {
          const layoutSaved = GameStore.store.set("pauseLayout", undefined);
          const sideSaved = GameStore.store.set("pauseSide", undefined);
          durable = durable && layoutSaved && sideSaved;
        }
        PauseOpts.apply();
      }
    }
    return durable;
  }
  const restore = id => apply(id, read(id));
  function restoreAll() {
    const raw = GameStore.store.get(KEY, null);
    const editor = document.getElementById("screen-arranger");
    for (const id of new Set([...sheets.keys(), ...Object.keys(raw?.screens || {})])) {
      if (!editor?.open || editor.dataset.editingScreen !== id) restore(id);
    }
  }
  if (typeof document !== "undefined") {
    restoreAll();
    // The viewport units follow browser chrome and safe-content changes. On
    // resize a containing sheet can also change its own fit-capped zoom.
    let resizeFrame = 0;
    function resized() {
      editorZoom = new WeakMap();
      if (sheets.size && !resizeFrame) resizeFrame = window.requestAnimationFrame(() => {
        resizeFrame = 0;
        restoreAll();
      });
    }
    window.addEventListener?.("resize", resized);
    UiShape.orientationMedia?.addEventListener("change", restoreAll);
    if (globalThis.MutationObserver && document.body) new MutationObserver(restoreAll).observe(document.body, { attributeFilter: ["data-shape"] });
    GameStore.store.subscribe(change => {
      if (change.key === KEY || change.key === null) restoreAll();
      else if (change.key === "uiScale") resized();
    });
  }
  const keptLayoutNotice = () => isFuture(GameStore.store.get(KEY, null)) ? KEPT : "";
  return Object.freeze({ read, save, apply, restore, restoreAll, normalize, orientation, resetLegacy, fieldValue, formControls, safeShift, dockBox, safeSize, unionRect, stickCap,
    keptLayoutNotice,
    get garageRevision() { return garageRevision; }, get garagePanelMoved() { return garagePanelMoved; } });
})();
