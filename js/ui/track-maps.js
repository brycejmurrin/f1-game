/* Apex 26 — TrackMaps: offline 2D circuit outlines for the track picker. Builds each circuit's centreline from the game's own spline engine (no race, no network) … */
const TrackMaps = (function () {
  "use strict";

  const cache = {};   // id -> { pts, py, corners, dir, elevRange, drsZones, sectors } | null

  // theme accent colour for a circuit (used to tint its outline)
  const THEME = {
    green: "#5ec269",
    modern: "#39b7f0",
    desert: "#f0b429",
    street_night: "#a78bfa",
    street_day: "#fb923c"
  };
  function themeColor(def) {
    return (def && THEME[def.theme]) || "#cfd2d8";
  }

  // SECTOR IDENTITY — the podium metals in rank order: S1 gold, S2 silver,
  // S3 bronze (--gold / --silver / --bronze, css/tokens.css). Read from the
  // tokens by sectorColors(), which the in-race minimap (js/ui/hud.js) calls
  // too, so CIRCUIT DETAIL and the map name a sector alike. They were purple /
  // brand red / lime: purple is the timing screen's SESSION BEST and red
  // against lime is the red-green colour-blind pair. The metals separate on
  // lightness and chroma, which every colour-vision type keeps. The literals
  // are only the fallback for a context with no computed style.
  const SECTOR_TOKENS = ["--gold", "--silver", "--bronze"];
  // A COLOUR VISION mode swaps them for CvdPalette's sec1-3 (#1595).
  const SECTOR_COLORS = ["#ffd700", "#c0c0c0", "#cd9b5a"];
  const cvdOn = () => typeof CvdPalette !== "undefined" && CvdPalette.mode() !== "off";
  function sectorColors() {
    if (cvdOn()) return ["sec1", "sec2", "sec3"].map((k) => CvdPalette.hex(k));
    const root = typeof document !== "undefined" && document.documentElement;
    const cs = root && typeof getComputedStyle === "function" ? getComputedStyle(root) : null;
    return SECTOR_TOKENS.map((k, i) => (cs && String(cs.getPropertyValue(k) || "").trim()) || SECTOR_COLORS[i]);
  }

  function aeroColor() {
    return typeof CvdPalette !== "undefined" ? CvdPalette.hex("zone") : "#26a5f5";
  }

  // Reference car in dry conditions at base pace. Use the game's cornering
  // envelope for the measured apex curvature, capped at its reference top speed.
  function cornerSpeed(corner) {
    if (!(corner.v > 0)) return null;
    const { LAT_MAX, VMAX } = PhysicsConsts;
    return 3.6 * Math.min(VMAX, AiDrive.cornerSpeed(corner.v, LAT_MAX, 1, VMAX));
  }

  function cornerSpeedColors() {
    return [CvdPalette.hex("bad"), CvdPalette.hex("warn"), CvdPalette.hex("info")];
  }

  /** A clipped, pannable canvas. Pan is measured in the viewport's local CSS pixels. */
  function attachZoom(canvas, viewport, controls, buttonClass) {
    let zoom = 1, x = 0, y = 0;
    const points = new Map();
    viewport.setAttribute("data-map-zoom", "");
    viewport.tabIndex = 0;
    viewport.setAttribute("role", "group");
    viewport.setAttribute("aria-label", "Zoomable track map");
    controls.setAttribute("data-map-zoom-controls", "");
    const buttons = ["−", "100%", "+"].map((label) => {
      const button = document.createElement("button");
      button.type = "button";
      button.className = buttonClass;
      button.textContent = label;
      controls.appendChild(button);
      return button;
    });
    const [minus, reset, plus] = buttons;
    minus.setAttribute("aria-label", "Zoom map out");
    plus.setAttribute("aria-label", "Zoom map in");

    function paint() {
      const limitX = Math.max(0, (canvas.clientWidth * zoom - viewport.clientWidth) / 2);
      const limitY = Math.max(0, (canvas.clientHeight * zoom - viewport.clientHeight) / 2);
      x = Math.max(-limitX, Math.min(limitX, x));
      y = Math.max(-limitY, Math.min(limitY, y));
      canvas.style.transform = zoom === 1 ? "" : `translate(${x}px, ${y}px) scale(${zoom})`;
      viewport.toggleAttribute("data-map-panned", zoom > 1);
      reset.textContent = Math.round(zoom * 100) + "%";
      reset.setAttribute("aria-label", "Reset map zoom · " + reset.textContent);
      minus.disabled = zoom <= 1;
      plus.disabled = zoom >= 4;
    }
    const clampZoom = value => Math.max(1, Math.min(4, value));
    function scale(value, cx = 0, cy = 0) {
      const next = clampZoom(value), ratio = next / zoom;
      x = cx - (cx - x) * ratio;
      y = cy - (cy - y) * ratio;
      zoom = next;
      if (zoom === 1) x = y = 0;
      paint();
    }
    minus.onclick = () => scale(zoom / 1.25);
    plus.onclick = () => scale(zoom * 1.25);
    reset.onclick = () => scale(1);
    function point(e) {
      const r = viewport.getBoundingClientRect();
      return [(e.clientX - r.left) * viewport.clientWidth / r.width - viewport.clientWidth / 2,
              (e.clientY - r.top) * viewport.clientHeight / r.height - viewport.clientHeight / 2];
    }
    viewport.addEventListener("wheel", (e) => {
      if (e.ctrlKey || !e.deltaY || !viewport.clientWidth || !viewport.clientHeight) return;
      const next = clampZoom(zoom * (e.deltaY < 0 ? 1.125 : 1 / 1.125));
      if (next === zoom) return;
      e.preventDefault();
      scale(next, ...point(e));
    }, { passive: false });
    viewport.addEventListener("pointerdown", (e) => {
      if (e.button !== 0 || points.size >= 2 || !viewport.clientWidth || !viewport.clientHeight) return;
      points.set(e.pointerId, point(e));
      viewport.setPointerCapture(e.pointerId);
    });
    viewport.addEventListener("pointermove", (e) => {
      const before = points.get(e.pointerId);
      if (!before) return;
      const next = point(e);
      if (points.size === 2) {
        const other = [...points].find(([id]) => id !== e.pointerId)[1];
        const previous = Math.hypot(before[0] - other[0], before[1] - other[1]);
        const distance = Math.hypot(next[0] - other[0], next[1] - other[1]);
        if (previous > 0) scale(zoom * distance / previous, (before[0] + other[0]) / 2, (before[1] + other[1]) / 2);
      }
      points.set(e.pointerId, next);
      if (zoom > 1) {
        const part = points.size === 2 ? 0.5 : 1;
        x += (next[0] - before[0]) * part;
        y += (next[1] - before[1]) * part;
        paint();
      }
    });
    viewport.addEventListener("lostpointercapture", (e) => points.delete(e.pointerId));
    viewport.addEventListener("keydown", (e) => {
      if (e.target !== viewport || zoom === 1) return;
      const movement = { ArrowLeft: [32, 0], ArrowRight: [-32, 0], ArrowUp: [0, 32], ArrowDown: [0, -32] }[e.key];
      if (!movement) return;
      e.preventDefault();
      x += movement[0];
      y += movement[1];
      paint();
    });
    paint();
    return { reset() { points.clear(); scale(1); }, refit: paint };
  }

  function cornerSpeedColor(speed, colors) {
    return colors[speed < 140 ? 0 : speed < 210 ? 1 : 2];
  }

  function drawStartFinish(g, x, y, nextX, nextY, cell) {
    const dx = nextX - x, dy = nextY - y;
    if (!dx && !dy) return;
    g.save();
    g.translate(x, y);
    g.rotate(Math.atan2(dy, dx));
    g.fillStyle = "#14161c";
    g.fillRect(-cell - 0.5, -2 * cell - 0.5, 2 * cell + 1, 4 * cell + 1);
    g.fillStyle = "#fff";
    for (let i = 0; i < 4; i++) {
      g.fillRect(i % 2 ? 0 : -cell, (i - 2) * cell, cell, cell);
    }
    g.restore();
  }

  function drawCarMarker(g, x, y, radius, color, featured) {
    g.beginPath();
    g.arc(x, y, radius, 0, Math.PI * 2);
    g.fillStyle = color || "#999";
    g.fill();
    g.strokeStyle = "rgba(0,0,0,0.8)";
    g.lineWidth = featured ? radius * 0.7 : radius * 0.45;
    g.stroke();
    if (featured) {
      g.strokeStyle = "#fff";
      g.lineWidth = radius * 0.25;
      g.stroke();
    }
  }

  // Corner class → CvdPalette row (its off shades are the old red → green
  // ramp; a COLOUR VISION mode turns it into a lightness ramp, #1595).
  const CLASS_KEY = { HAIRPIN: "cnrHairpin", SLOW: "cnrSlow", MEDIUM: "cnrMedium", FAST: "cnrFast" };
  function classColor(cls) {
    return CLASS_KEY[cls] && typeof CvdPalette !== "undefined" ? CvdPalette.hex(CLASS_KEY[cls]) : "";
  }

  // Classify from approximate apex radius (m) + heading sweep (deg).
  // Peak |curvature| alone called every chicane a HAIRPIN (Rettifilo, Bus Stop);
  // real hairpins (La Source, Loews) are very tight AND reverse heading.
  // Absolute bands (R≥70 FAST, R<40 SLOW) match Monza/Spa guides on our
  // centreline; tracks whose corners all sit in one band (Indy, Jacarepagua,
  // GP-Stil short-radius packs) get a relative tertile spread so the popup
  // never paints every chip the same colour.
  function classifyCorner(rM, angDeg) {
    if (rM < 28 && angDeg >= 110) return "HAIRPIN";
    if (rM >= 70) return "FAST";
    if (rM < 40) return "SLOW";
    return "MEDIUM";
  }

  function assignCornerClasses(crns) {
    if (!crns || !crns.length) return crns;
    for (let i = 0; i < crns.length; i++) {
      crns[i].cls = classifyCorner(crns[i].r, crns[i].ang);
    }
    const rest = [];
    for (let i = 0; i < crns.length; i++) {
      if (crns[i].cls !== "HAIRPIN") rest.push(crns[i]);
    }
    if (rest.length < 4) return crns;
    let nSlow = 0, nMed = 0, nFast = 0;
    for (let i = 0; i < rest.length; i++) {
      if (rest[i].cls === "SLOW") nSlow++;
      else if (rest[i].cls === "MEDIUM") nMed++;
      else nFast++;
    }
    const kinds = (nSlow > 0 ? 1 : 0) + (nMed > 0 ? 1 : 0) + (nFast > 0 ? 1 : 0);
    const dominant = Math.max(nSlow, nMed, nFast);
    if (kinds >= 2 && dominant / rest.length < 0.7) return crns;
    rest.sort(function (a, b) { return a.r - b.r; });
    const n = rest.length;
    for (let i = 0; i < n; i++) {
      const q = n === 1 ? 0.5 : i / (n - 1);
      rest[i].cls = q <= 1 / 3 ? "SLOW" : q >= 2 / 3 ? "FAST" : "MEDIUM";
    }
    return crns;
  }

  function measureApex(tr, frac, win) {
    const total = tr.total, n = tr.n, ds = total / n;
    const f = (((frac % 1) + 1) % 1);
    const s0 = f * total;
    const w = win > 0 ? Math.min(50, win) : 50;
    let kPeak = Math.abs(Tracks.curvature(tr, s0)), sPeak = s0;
    for (let d = -w; d <= w; d += 2) {
      const s = ((s0 + d) % total + total) % total;
      const k = Math.abs(Tracks.curvature(tr, s));
      if (k > kPeak) { kPeak = k; sPeak = s; }
    }
    const thr = Math.max(0.0035, kPeak * 0.3);
    let a = sPeak, b = sPeak;
    for (let step = 0; step < 100; step++) {
      const s = ((sPeak - (step + 1) * ds) % total + total) % total;
      if (Math.abs(Tracks.curvature(tr, s)) < thr) break;
      a = s;
    }
    for (let step = 0; step < 100; step++) {
      const s = ((sPeak + (step + 1) * ds) % total + total) % total;
      if (Math.abs(Tracks.curvature(tr, s)) < thr) break;
      b = s;
    }
    let len = (b - a + total) % total;
    if (len < ds) len = ds;
    const steps = Math.max(10, Math.round(len / ds));
    let dHead = 0, prev = null;
    for (let j = 0; j <= steps; j++) {
      const s = (a + (len * j / steps)) % total;
      const fi = s / total * n;
      const i = Math.floor(fi) % n, jj = (i + 1) % n, ff = fi - Math.floor(fi);
      const tx = tr.tx[i] + (tr.tx[jj] - tr.tx[i]) * ff;
      const tz = tr.tz[i] + (tr.tz[jj] - tr.tz[i]) * ff;
      const h = Math.atan2(tz, tx);
      if (prev != null) {
        let dh = h - prev;
        while (dh > Math.PI) dh -= 2 * Math.PI;
        while (dh < -Math.PI) dh += 2 * Math.PI;
        dHead += dh;
      }
      prev = h;
    }
    const ang = Math.abs(dHead) * 180 / Math.PI;
    const r = kPeak > 1e-6 ? 1 / kPeak : 999;
    return {
      v: kPeak, r: r, ang: ang, cls: classifyCorner(r, ang), fPeak: ((sPeak / total) % 1 + 1) % 1,
      entry: a / total, exit: (a + len) / total,
    };
  }

  function cornerAt(tr, frac, n, win) {
    const m = tr.map.length;
    const f = (((frac % 1) + 1) % 1);
    const idx = Math.floor(f * m) % m;
    const mp = tr.map[idx];
    const mes = measureApex(tr, f, win);
    // The flyby camera anchors on the apex lap fraction. Entry and exit give
    // the corner stroke its range, with exit past 1 across the start line.
    return {
      n, x: mp[0], y: mp[1], f: mes.fPeak, v: mes.v, r: mes.r, ang: mes.ang, cls: mes.cls,
      entry: mes.entry, exit: mes.exit,
    };
  }

  // Drop a cached outline after LAZY_CIRCUIT hydrate (meta stubs have no path).
  function invalidate(id) {
    if (id == null) {
      for (const k of Object.keys(cache)) delete cache[k];
      return;
    }
    delete cache[id];
  }

  // Build the outline + corner list once from the spline engine, then cache.
  let threw = 0;
  function compute(def) {
    threw = 0;
    if (!def || !def.id) return null;
    if (Object.prototype.hasOwnProperty.call(cache, def.id)) return cache[def.id];
    // Title boots meta-only stubs — do not cache a null miss; ensureCircuit
    // hydrates path and the next paint recomputes.
    if (def._metaOnly || !(def.path && def.path.pts && def.path.pts.length)) return null;
    Log.info("track", `maps compute ${def.id}`);
    // A custom circuit's id is its content hash (custom-tracks.js idOf): every saved
    // revision the picker drew stayed here for the page. Keep only what Tracks.LIST
    // still lists (CustomTracks.sync replaces the custom rows), plus this one.
    if (def.custom) {
      const listed = new Set(Tracks.LIST.map((d) => d.id));
      for (const id of Object.keys(cache)) if (!listed.has(id)) delete cache[id];
    }
    let out = null;
    try {
      // Centreline-only build: the minimap needs the spline (positions, tangents,
      // curvature, elevation) but NOT the 3D road/terrain/props meshes or any GPU
      // upload. Using the full build here meant the select screen ran 24 complete
      // 3D circuit builds on first open (~16 s stall).
      // { line: false }: nothing here reads the racing line, and baking it was
      // ~15x the centreline's cost per circuit (52 maps: 3.1 s vs 0.2 s, Node)
      // on the picker's UI thread. It warmed nothing the race uses either: the
      // menu builds the SELECTED world at once (loadTrackStepped), which bakes
      // and memoises its own line, and RACE! adopts that world.
      // A 2-D map needs elevation and curvature, but no cross-track banking.
      const tr = Tracks.buildCenterline(def, { line: false, banking: false });
      if (tr && tr.map && tr.map.length > 2) {
        const pts = tr.map.map((p) => [p[0], p[1]]);
        let crns;
        if (def.turns && def.turns.length) {
          // Each turn searches for its apex only up to half the gap to its
          // neighbour (capped at 50 m in measureApex): with a fixed ±50 m, the two
          // turns of a chicane resolved to the SAME apex and one took the other's
          // direction, class and flyby target (clean-room fix 44: 26 such pairs).
          const tl = def.turns, nt = tl.length;
          crns = tl.map((frac, i) => {
            if (nt < 2) return cornerAt(tr, frac, i + 1);
            const gap = Math.min(((frac - tl[(i - 1 + nt) % nt]) % 1 + 1) % 1, ((tl[(i + 1) % nt] - frac) % 1 + 1) % 1) * tr.total;
            return cornerAt(tr, frac, i + 1, Math.max(4, gap / 2));
          });
        } else {
          crns = detectCorners(tr);
        }
        assignCornerClasses(crns);
        const dir = circuitDirection(tr);
        const elevRange = elevationRange(tr);
        const drsZones = activationZones(tr);
        const sectors = (def.sectors && def.sectors.length === 2) ? def.sectors.slice() : null;
        out = { pts: pts, py: tr.py, corners: crns, dir: dir, elevRange: elevRange, drsZones: drsZones, sectors: sectors };
      }
    } catch (e) {
      threw = 1;
      Log.warn("track", "track-maps compute failed for " + def.id + ": " + (e && e.message));
      return null; // not cached: a one-off throw must not blank the map for the page's life
    }
    cache[def.id] = out;
    return out;
  }

  function outline(def) {
    const c = def && compute(def);
    return c ? c.pts : null;
  }

  // World-space outline aspect (x/z span), clamped so a pathological centreline
  // cannot blow the canvas. Used by the picker preview + track-detail modal so
  // CSS never has to stretch a fixed 520×300 bitmap into a different box.
  function aspect(def) {
    const pts = outline(def);
    if (!pts || pts.length < 2) return 520 / 300;
    let minx = Infinity, maxx = -Infinity, miny = Infinity, maxy = -Infinity;
    for (let i = 0; i < pts.length; i++) {
      if (pts[i][0] < minx) minx = pts[i][0]; if (pts[i][0] > maxx) maxx = pts[i][0];
      if (pts[i][1] < miny) miny = pts[i][1]; if (pts[i][1] > maxy) maxy = pts[i][1];
    }
    return Math.max(0.5, Math.min(2.5, (maxx - minx) / ((maxy - miny) || 1)));
  }

  // How a circuit-preview card should spend its space, as pure arithmetic over
  // ONE card's measured geometry. It lives here, beside fitCanvas, rather than
  // in the menu module for one reason: every bug this logic has had was a
  // number bug, and numbers can be tested without a browser. The browser sweep
  // is minutes per run under SwiftShader; this table is milliseconds.
  //
  // The knobs, and the failure each one is holding shut:
  const CAPTION_MIN = 185;        // caption keeps its facts on one or two lines;
                                  //   a flat width share clipped the third chip
  const BESIDE_MIN_W = 340;       // below this a card cannot seat both columns
  const BESIDE_ASPECT_MAX = 1.1;  // only a circuit TALLER than wide is helped by
                                  //   turning sideways (Singapore got worse)
  const BESIDE_DEAD_FRAC = 0.34;  // a third of the card empty beside the map is
                                  //   what "stacking is wasting this" looks like
  const FLOOR_MAX_H = 240;        // never trade the map away at a big UI SIZE;
                                  //   let the column scroll instead (36x72 @175%)
  const MIN_SLOT_W = 120;
  const SLACK = 10;               // breathing room so the card cannot cause the
                                  //   scroller it is measured against to appear
  //
  // Every length is LOCAL (pre-zoom) CSS px. Mixing in a getBoundingClientRect
  // value inside `zoom: var(--ui-scale)` is what drove the budget negative at
  // UI SIZE 175% — the caller owes offsetHeight/clientWidth, not visual px.
  function planPreview(m) {
    m = m || {};
    const a = Math.max(0.05, +m.aspect || 1);
    const cardInnerW = Math.max(80, +m.cardInnerW || 0);
    const gap = Math.max(0, +m.gap || 0);
    const padY = Math.max(0, +m.padY || 0);
    const infoH = Math.max(0, +m.infoH || 0);
    const labelH = Math.max(0, +m.labelH || 0);
    const sectionH = +m.sectionH > 0 ? +m.sectionH : 0;
    // With no measured column to spend, fall back to the width and let the
    // aspect pick the height — the pre-layout first paint.
    const ceilFor = (stacked) => {
      if (!sectionH) return Math.max(72, Math.round(cardInnerW / a));
      return sectionH - labelH - padY - (stacked ? infoH + gap : 0) - SLACK;
    };
    const stackedH = Math.min(Math.round(cardInnerW / a), ceilFor(true));
    const stackedW = Math.min(cardInnerW, Math.round(stackedH * a));
    const beside = a < BESIDE_ASPECT_MAX && cardInnerW >= BESIDE_MIN_W &&
      (cardInnerW - stackedW) / cardInnerW > BESIDE_DEAD_FRAC;
    const widthCap = Math.floor(beside ? cardInnerW - gap - CAPTION_MIN : cardInnerW);
    const floorH = Math.min(FLOOR_MAX_H, Math.round(widthCap / a));
    // The floor belongs to a SCROLLING column, where height past the ceiling
    // just scrolls into reach. A pair-on section clips (overflow: hidden), so
    // there the floor must not outgrow the measured ceiling: the stylesheet
    // cap then clamps the BOX while the pinned bitmap keeps the floor's
    // aspect, and object-fit paints the outline as a sliver in a band it
    // disagrees with (measured 852x393 @200%: 162x240 pinned into a 63px
    // band). noScroll callers get the ceiling, floored only at 40px.
    const ceil = Math.floor(ceilFor(!beside));
    const slotH = (m.noScroll && sectionH) ? Math.max(40, ceil) : Math.max(floorH, ceil);
    const slotW = Math.max(MIN_SLOT_W, Math.min(widthCap, Math.round(slotH * a)));
    return { shape: beside ? "beside" : "stacked", slotW: slotW, slotH: slotH };
  }

  function fitCanvas(canvas, maxW, maxH, def, pinCss, rotate = false) {
    const baseAspect = aspect(def);
    const a = rotate ? 1 / baseAspect : baseAspect;
    // A ResizeObserver can briefly report a zero slot while zoom/layout classes
    // converge. Never turn that transient into a visible 1x1 canvas; 40 local
    // px is the compact preview's own height floor and the next settled refit
    // can still grow it normally.
    let boxW = Math.max(40, Math.floor(maxW || 1));
    let boxH = Math.max(40, Math.floor(maxH || 1));
    let w = boxW, h = Math.round(w / a);
    if (h > boxH) { h = boxH; w = Math.round(h * a); }
    w = Math.max(1, w); h = Math.max(1, h);
    canvas.width = w;
    canvas.height = h;
    canvas.style.aspectRatio = String(a);
    if (pinCss) {
      canvas.style.width = `${w}px`;
      canvas.style.height = `${h}px`;
      /* Pin width/height ONLY — never max-*. An inline max-width/max-height
         replaces the stylesheet's own caps, and those caps are the layout's
         last line of defence when this measurement is stale or floored:
         #sel-preview-map yields via `max-height: 50%` in the pair layout and
         #track-detail-canvas via `max-width/height: 100%`, and both were
         defeated by the inline pins — a 240px-floored map painted over the
         circuit list at UI SIZE 150% because its 50% cap could no longer
         bind (2026-08-21 sweep). object-fit: contain on those elements keeps
         the outline undistorted when a stylesheet cap is what binds. Stale
         max pins from older builds are cleared either way. */
      canvas.style.maxWidth = "";
      canvas.style.maxHeight = "";
    } else {
      canvas.style.width = "";
      canvas.style.height = "";
      canvas.style.maxWidth = "";
      canvas.style.maxHeight = "";
    }
    return { w: w, h: h, aspect: a };
  }
  function corners(def) {
    const c = def && compute(def);
    return c ? c.corners : [];
  }
  function direction(def) {
    const c = def && compute(def);
    return c ? c.dir : null;
  }
  function elevationRange(tr) {
    const py = tr.py;
    if (!py || !py.length) return 0;
    let mn = Infinity, mx = -Infinity;
    for (let i = 0; i < py.length; i++) {
      if (py[i] < mn) mn = py[i];
      if (py[i] > mx) mx = py[i];
    }
    return Math.round(mx - mn);
  }
  function drsZones(def) {
    const c = def && compute(def);
    return c ? c.drsZones : [];
  }
  function elevRange(def) {
    const c = def && compute(def);
    return c ? c.elevRange : threw ? null : 0;
  }
  function elevProfile(def) {
    const c = def && compute(def);
    return c ? c.py : null;
  }

  function circuitDirection(tr) {
    const px = tr.px, pz = tr.pz, n = tr.n;
    let area = 0;
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      area += px[i] * pz[j] - px[j] * pz[i];
    }
    return area > 0 ? "CW" : "CCW";
  }

  // Detect DRS-eligible zones: long runs of very low curvature (straights).
  // Returns array of { a, b } fractional indices into map pts (0..1).
  /* THE ZONES THE RACE WILL ACTUALLY OPEN — asked of the module that decides
     them, never re-derived here.

     This was `detectDRS`, a second curvature scan with its own threshold
     (0.003 vs X_ZONE_K), its own minimum length (4% of the lap vs X_ZONE_MIN)
     and no knowledge of either override table js/physics/aero-zones.js keeps:
     ZONE_COUNT (how many zones a circuit has) or AERO_ZONE_TURNS (which
     straights they sit on). So the minimap, the circuit picker and the
     track-detail modal drew zones the car would never open — Monaco is the
     plainest case, where ZONE_COUNT says 0 and a curvature scan cannot know
     that. A map that promises a zone the race does not have is worse than a
     map with no zones drawn on it.

     AeroZones is read at CALL time, not at eval: this module loads before it
     (tools/manifest.cjs), and this runs when a map is first built, which is
     long after both. Zones come back in arc metres; the map speaks fractions.

     No fallback to a local scan. If the module is missing, the honest answer
     is "no zones", not "different zones" — a fallback that disagrees is the
     defect this replaced. */
  function activationZones(tr) {
    if (typeof AeroZones === "undefined" || !AeroZones.zonesFor) {
      Log.warn("game", "track-maps: AeroZones unavailable — the map draws no activation zones");
      return [];
    }
    const total = tr.total;
    if (!total) return [];
    // `b` is NOT clamped to 1: zonesFor starts its scan at a corner, so the
    // zone down the main straight runs past the line (end > total). Clamping
    // cut it off at the line on 46 of 52 circuits (Suzuka drew 80 of 704 m).
    // Drawers walk floor(a*n)..floor(b*n) and index `% n`.
    return AeroZones.zonesFor(tr).map((z) => ({
      a: z.start / total,
      b: z.end / total,
      wrap: z.end > total
    }));
  }

  // Local maxima of |curvature| above a threshold, merged when close together,
  // numbered in driving order. Each corner carries its normalised map position.
  function detectCorners(tr) {
    const n = tr.n, total = tr.total, m = tr.map.length;
    const kv = new Array(n);
    for (let k = 0; k < n; k++) kv[k] = Math.abs(Tracks.curvature(tr, (k / n) * total));
    const THRESH = 0.0075;
    const peaks = [];
    for (let k = 0; k < n; k++) {
      const a = (k - 1 + n) % n, b = (k + 1) % n;
      if (kv[k] > THRESH && kv[k] >= kv[a] && kv[k] > kv[b]) peaks.push({ k: k, v: kv[k] });
    }
    // merge peaks within ~2% of the lap, keeping the sharper one
    const gap = Math.max(2, Math.round(0.02 * n));
    const merged = [];
    peaks.sort((p, q) => p.k - q.k);
    for (let i = 0; i < peaks.length; i++) {
      const last = merged[merged.length - 1];
      if (last && peaks[i].k - last.k < gap) {
        if (peaks[i].v > last.v) merged[merged.length - 1] = peaks[i];
      } else {
        merged.push(peaks[i]);
      }
    }
    // The lap is a loop: a peak just before the seam and one just after it are
    // the same corner, which the linear pass above numbers twice (a start/finish
    // corner became T1 and T<last>). Merge across the seam like any other pair.
    if (merged.length > 1) {
      const first = merged[0], last = merged[merged.length - 1];
      if (n - last.k + first.k < gap) {
        if (last.v > first.v) merged[0] = last;
        merged.pop();
      }
    }
    return merged.map((p, i) => {
      const frac = p.k / n;
      return cornerAt(tr, frac, i + 1);
    });
  }

  function draw(canvas, def, opts) {
    opts = opts || {};
    // Same null as drawElevProfile (#4469): the preview outline is the next
    // painter on that path, and clearRect on a null context throws the overlay.
    const g = canvas && canvas.getContext && canvas.getContext("2d");
    if (!g) return false;
    const W = canvas.width, H = canvas.height, pad = opts.pad != null ? opts.pad : 14;
    g.clearRect(0, 0, W, H);
    const data = compute(def);
    if (!data || data.pts.length < 3) return false;
    // Rotate source coordinates so markers and their text are painted upright.
    const pts = opts.rotate ? data.pts.map(([x, y]) => [-y, x]) : data.pts;

    let minx = Infinity, maxx = -Infinity, miny = Infinity, maxy = -Infinity;
    for (let i = 0; i < pts.length; i++) {
      const p = pts[i];
      if (p[0] < minx) minx = p[0]; if (p[0] > maxx) maxx = p[0];
      if (p[1] < miny) miny = p[1]; if (p[1] > maxy) maxy = p[1];
    }
    const spanx = (maxx - minx) || 1, spany = (maxy - miny) || 1;
    const sc = Math.min((W - 2 * pad) / spanx, (H - 2 * pad) / spany);
    const ox = (W - spanx * sc) / 2, oy = (H - spany * sc) / 2;
    function PX(x) { return ox + (x - minx) * sc; }
    function PY(y) { return oy + (y - miny) * sc; }
    const trace = (from, to, at) => {
      g.beginPath();
      for (let i = from; i <= to; i++) {
        const p = at(i);
        i === from ? g.moveTo(PX(p[0]), PY(p[1])) : g.lineTo(PX(p[0]), PY(p[1]));
      }
    };
    const cornerX = (c) => PX(opts.rotate ? -c.y : c.x);
    const cornerY = (c) => PY(opts.rotate ? c.x : c.y);
    const cx = PX((minx + maxx) / 2), cy = PY((miny + maxy) / 2);

    const width = opts.width || 3;
    g.lineJoin = "round"; g.lineCap = "round";

    if (opts.sectors) {
      // Draw the full casing first so sectors don't have gaps in the outline
      g.strokeStyle = opts.casing || "rgba(0,0,0,0.55)";
      g.lineWidth = width + 2.5;
      trace(0, pts.length, (i) => pts[i % pts.length]);
      g.closePath();
      g.stroke();
      // Draw three coloured sectors on top (curated splits when available)
      const m = pts.length, SC = sectorColors();
      const splits = (data.sectors && data.sectors.length === 2)
        ? [0, data.sectors[0], data.sectors[1], 1]
        : [0, 1 / 3, 2 / 3, 1];
      for (let s = 0; s < 3; s++) {
        const from = Math.floor(splits[s] * m);
        const to = s === 2 ? m - 1 : Math.max(from, Math.floor(splits[s + 1] * m));
        g.strokeStyle = SC[s];
        g.lineWidth = width;
        trace(from, to, (i) => pts[i]);
        // close S3 back to start
        if (s === 2) {
          const p0 = pts[0];
          g.lineTo(PX(p0[0]), PY(p0[1]));
        }
        g.stroke();
      }
    } else {
      // Single-color outline
      trace(0, pts.length, (i) => pts[i % pts.length]);
      g.closePath();
      g.strokeStyle = opts.casing || "rgba(0,0,0,0.55)"; g.lineWidth = width + 2.5; g.stroke();
      g.strokeStyle = opts.color || themeColor(def); g.lineWidth = width; g.stroke();
    }

    // Aero activation zones use the same solid overlay as the HUD.
    if (opts.drs && data.drsZones && data.drsZones.length) {
      const m = pts.length;
      g.lineWidth = width + 2;
      g.lineCap = "round";
      for (let z = 0; z < data.drsZones.length; z++) {
        const zone = data.drsZones[z];
        const from = Math.floor(zone.a * m);
        const to = Math.floor(zone.b * m);   // past m when the zone crosses the line
        g.strokeStyle = aeroColor();
        trace(from, to, (i) => pts[i % m]);
        g.stroke();
      }
    }

    if (opts.cornerSpeeds) {
      const colors = cornerSpeedColors(), m = pts.length;
      g.lineWidth = width + 1;
      for (const [i, speed] of opts.cornerSpeeds.entries()) {
        if (!Number.isFinite(speed)) continue;
        const corner = data.corners[i];
        // Keep very short apexes legible at the outline's sample resolution.
        const padSamples = Math.max(0, (3 - (corner.exit - corner.entry) * m) / 2);
        const from = Math.floor(corner.entry * m - padSamples);
        const to = Math.ceil(corner.exit * m + padSamples);
        g.strokeStyle = cornerSpeedColor(speed, colors);
        trace(from, to, (j) => pts[(j + m) % m]);
        g.stroke();
      }
    }

    if (opts.start !== false) {
      const s = pts[0];
      if (opts.checkeredStart) {
        const next = pts[1];
        drawStartFinish(g, PX(s[0]), PY(s[1]), PX(next[0]), PY(next[1]), width * 0.7);
      } else {
        g.fillStyle = opts.startColor || "#e10600";
        g.strokeStyle = "rgba(0,0,0,0.6)"; g.lineWidth = 1.5;
        g.beginPath(); g.arc(PX(s[0]), PY(s[1]), width + 1.5, 0, Math.PI * 2); g.fill(); g.stroke();
      }
    }

    // ONE CORNER, CALLED OUT: `mark` is a turn number (the loading card's
    // flyby is filming it). A ring on the apex and a "T4" tag pushed away from
    // the circuit's middle. `markFont` is the tag's size in BUFFER px (the
    // caller knows its oversample); without it, sized off the line weight.
    // An unknown number draws nothing.
    const mk = opts.mark > 0 ? data.corners[(opts.mark | 0) - 1] : null;
    if (mk) {
      const x = cornerX(mk), y = cornerY(mk), col = opts.markColor || "#e10600";
      const fpx = opts.markFont > 0 ? opts.markFont : Math.max(10, Math.round(width * 2.6)), txt = "T" + (opts.mark | 0);
      g.lineWidth = Math.max(1.5, width * 0.6);
      g.strokeStyle = col;
      if (!opts.cornerSpeeds) {
        g.fillStyle = "rgba(10,10,16,0.85)";
        g.beginPath(); g.arc(x, y, width * 1.8, 0, Math.PI * 2); g.fill(); g.stroke();
      }
      const dx = x - cx, dy = y - cy, len = Math.hypot(dx, dy) || 1, off = width * 1.8 + fpx * 1.1;
      g.font = "800 " + fpx + "px system-ui, sans-serif";
      const hw = g.measureText(txt).width / 2 + fpx * 0.4, hh = fpx * 0.7;
      const lx = Math.min(W - hw, Math.max(hw, x + dx / len * off));
      const ly = Math.min(H - hh, Math.max(hh, y + dy / len * off));
      if (opts.cornerSpeeds) {
        g.beginPath(); g.moveTo(x, y); g.lineTo(lx, ly); g.stroke();
      }
      g.fillStyle = col;
      g.beginPath(); g.rect(lx - hw, ly - hh, hw * 2, hh * 2); g.fill();
      g.fillStyle = "#ffffff"; g.textAlign = "center"; g.textBaseline = "middle";
      g.fillText(txt, lx, ly + 0.5);
      g.textAlign = "left";
    }

    if (opts.corners) {
      const cs = data.corners;
      const rDot = opts.cornerR || 7;
      const fontPx = opts.cornerFont || 12;
      // Below this a numbered-label-plus-leader-line per corner cannot fit
      // without overlapping into noise, however small cornerR/fontPx shrink —
      // a dense circuit (20+ turns) squeezed into a narrow measured slot (an
      // elongated street circuit at a small viewport) hits this well before
      // any single-marker size fix helps. A plain coloured dot per apex still
      // reads as "corners are here" without the clutter.
      if (W < 200 || H < 140) {
        for (let i = 0; i < cs.length; i++) {
          const x = cornerX(cs[i]), y = cornerY(cs[i]);
          const cls = cs[i].cls || classifyCorner(cs[i].r || (cs[i].v > 1e-6 ? 1 / cs[i].v : 999), 0);
          const col = classColor(cls) || (opts.cornerColor || "#fff");
          g.fillStyle = col;
          g.beginPath(); g.arc(x, y, Math.max(1.5, rDot * 0.4), 0, Math.PI * 2); g.fill();
        }
        return true;
      }
      const labelR0 = Math.max(20, rDot + 14);
      const labels = [];
      for (let i = 0; i < cs.length; i++) {
        const x = cornerX(cs[i]), y = cornerY(cs[i]);
        const cls = cs[i].cls || classifyCorner(cs[i].r || (cs[i].v > 1e-6 ? 1 / cs[i].v : 999), 0);
        const col = classColor(cls) || (opts.cornerColor || "#fff");
        let dx = x - cx, dy = y - cy;
        const len = Math.hypot(dx, dy) || 1;
        dx /= len; dy /= len;
        // Alternate radial distance for neighbours so T1/T2 chicanes don't stack.
        const labelR = labelR0 + (i % 2) * 8;
        labels.push({ i: i, x: x, y: y, dx: dx, dy: dy, lx: x + dx * labelR, ly: y + dy * labelR, col: col, n: cs[i].n });
      }
      // Separate colliding labels (min 16 px centre distance).
      for (let pass = 0; pass < 4; pass++) {
        for (let i = 0; i < labels.length; i++) {
          for (let j = i + 1; j < labels.length; j++) {
            const a = labels[i], b = labels[j];
            let vx = b.lx - a.lx, vy = b.ly - a.ly;
            let d = Math.hypot(vx, vy);
            if (d < 16 && d > 1e-3) {
              const push = (16 - d) / 2;
              vx /= d; vy /= d;
              a.lx -= vx * push; a.ly -= vy * push;
              b.lx += vx * push; b.ly += vy * push;
            } else if (d <= 1e-3) {
              a.lx -= 8; b.lx += 8;
            }
          }
        }
      }
      // Clamp into the canvas bounds. labelR0's own floor (20px) and the
      // separation pass above are geometry relative to the OUTLINE, not the
      // canvas edge — on a narrow/short buffer (an elongated circuit's aspect
      // fit into a small measured slot) a pushed-out label can land past the
      // edge with nothing upstream accounting for W/H. This is the one place
      // that guarantees every label stays visible regardless of circuit shape,
      // caller-chosen cornerR, or how small the canvas ends up.
      const bubbleR = fontPx * 0.78;
      for (let i = 0; i < labels.length; i++) {
        const L = labels[i];
        L.lx = Math.min(W - bubbleR, Math.max(bubbleR, L.lx));
        L.ly = Math.min(H - bubbleR, Math.max(bubbleR, L.ly));
      }
      g.font = `700 ${fontPx}px system-ui, sans-serif`;
      g.textAlign = "center"; g.textBaseline = "middle";
      for (let i = 0; i < labels.length; i++) {
        const L = labels[i];
        g.strokeStyle = "rgba(255,255,255,0.35)";
        g.lineWidth = 1;
        g.beginPath();
        g.moveTo(L.x + L.dx * (rDot + 1), L.y + L.dy * (rDot + 1));
        g.lineTo(L.lx, L.ly);
        g.stroke();
        g.fillStyle = "rgba(10,10,16,0.92)";
        g.strokeStyle = L.col; g.lineWidth = 2.25;
        g.beginPath(); g.arc(L.x, L.y, rDot, 0, Math.PI * 2); g.fill(); g.stroke();
        g.fillStyle = "rgba(10,10,16,0.88)";
        g.beginPath(); g.arc(L.lx, L.ly, fontPx * 0.78, 0, Math.PI * 2); g.fill();
        g.strokeStyle = L.col; g.lineWidth = 1.25;
        g.stroke();
        g.fillStyle = L.col;
        g.fillText(String(L.n), L.lx, L.ly + 0.5);
      }
      // Compact class legend (large preview only). CIRCUIT DETAIL paints the
      // same key in the DOM (tdc-legend) and passes legend:false — 9px here
      // was unreadable on the modal. Silver S2 is the grey sector stroke.
      if (opts.legend !== false && W >= 280 && H >= 200) {
        const legend = [
          ["HAIRPIN", classColor("HAIRPIN")],
          ["SLOW", classColor("SLOW")],
          ["MEDIUM", classColor("MEDIUM")],
          ["FAST", classColor("FAST")],
          ["S2", sectorColors()[1]]
        ];
        const fontPx = Math.max(12, Math.round(Math.min(W, H) / 36));
        g.font = "600 " + fontPx + "px system-ui, sans-serif";
        g.textAlign = "left"; g.textBaseline = "middle";
        let lx = 8, ly = H - Math.max(12, fontPx);
        for (let i = legend.length - 1; i >= 0; i--) {
          const name = legend[i][0], col = legend[i][1];
          const tw = g.measureText(name).width;
          g.fillStyle = col;
          g.beginPath(); g.arc(lx + 4, ly, Math.max(4, fontPx * 0.32), 0, Math.PI * 2); g.fill();
          g.fillStyle = "rgba(220,220,230,0.92)";
          g.fillText(name, lx + 12, ly);
          lx += tw + 24;
        }
      }
      g.textAlign = "left";
    }
    return true;
  }

  // The elevation profile chart, drawn identically in two places: the select
  // screen's preview card and the TRACK DETAIL modal's sparkline. Both were
  // hand-written canvas blocks that agreed line for line except for which element
  // carries the hidden state and what the x variable was called — the shape where
  // a fix lands in one copy and not the other (docs/notes/ARCHITECTURE-REVIEW.md §8).
  // Lives in TrackMaps (#7052); Menus keeps forwarders.
  //   cv      the <canvas> to paint
  //   t       the circuit def
  //   showEl  the element whose `hidden` gates visibility (defaults to cv itself)
  // A circuit with no profile, a degenerate one, or under 2 m of range hides the
  // target and paints nothing — a flat sparkline reads as missing data either way.
  function drawElevProfile(cv, t, showEl) {
    const target = showEl || cv;
    if (!cv || !target) return false;
    const py = TrackMaps.elevProfile(t);
    if (!(py && py.length > 2 && TrackMaps.elevRange(t) > 2)) { target.hidden = true; return false; }
    // The HTML attributes (280x36 / 240x48) were the backing store forever while
    // CSS stretched the element to width: 100% — a 600px panel scaled the buffer
    // 2.5x horizontally and 1.0x vertically, smearing the 8px labels wide. Size
    // the buffer to the measured box times the effective zoom x dpr (the house
    // minimap pattern, capped at 3), and keep drawing in CSS px via the
    // transform. A hidden box (display:none: the compact picker, the modal before
    // its reveal) is NOT drawn: falling back to the buffer multiplied it by dpr on
    // every pick (280x36 -> 22680x2916, #5062). The next visible pass draws it.
    let boxW = cv.clientWidth, boxH = cv.clientHeight;
    if (!(boxW > 0 && boxH > 0)) {
      target.hidden = false;   // a self-hidden canvas must be able to measure again
      boxW = cv.clientWidth; boxH = cv.clientHeight;
      if (!(boxW > 0 && boxH > 0)) return false;
    }
    const ratio = Math.min(3, 4096 / boxW, 4096 / boxH, Math.max(1, (cv.currentCSSZoom || 1) * (window.devicePixelRatio || 1)));
    const bw = Math.max(1, Math.round(boxW * ratio)), bh = Math.max(1, Math.round(boxH * ratio));
    if (cv.width !== bw || cv.height !== bh) { cv.width = bw; cv.height = bh; }
    const ew = boxW, eh = boxH;
    // A canvas keeps its first context type for life: getContext("2d") is null
    // when another type is already bound, or when the browser will not allocate
    // a 2D store. setTransform on that null is the race-select overlay (#4469,
    // three forced to GL on SwiftShader). Hide the sparkline instead.
    const eg = cv.getContext ? cv.getContext("2d") : null;
    if (!eg) { target.hidden = true; return false; }
    target.hidden = false;
    eg.setTransform(ratio, 0, 0, ratio, 0, 0);
    eg.clearRect(0, 0, ew, eh);
    let mn = Infinity, mx = -Infinity;
    for (let i = 0; i < py.length; i++) { if (py[i] < mn) mn = py[i]; if (py[i] > mx) mx = py[i]; }
    const span = mx - mn || 1;
    const pad = 3;
    const lo = Math.round(mn), hi = Math.round(mx);
    const fmtElev = (v) => (v > 0 ? "+" : "") + v + "m";
    const topLbl = fmtElev(hi), botLbl = fmtElev(lo);
    eg.font = "700 11px ui-monospace, SFMono-Regular, Menlo, monospace";
    const gutter = Math.min(ew * 0.42, Math.max(28, Math.ceil(Math.max(
      eg.measureText(topLbl).width, eg.measureText(botLbl).width)) + 6));
    const plotW = Math.max(1, ew - gutter);
    const yNorm = (v) => eh - pad - ((v - mn) / span) * (eh - 2 * pad);
    // The trace is walked TWICE on purpose: once closed down to the baseline for
    // the fill, once open for the stroke, so the stroke does not draw the two
    // vertical closing edges. `i <= py.length` closes the lap back onto py[0].
    const trace = () => {
      eg.beginPath();
      for (let i = 0; i <= py.length; i++) {
        const ex = (i / py.length) * plotW;
        i === 0 ? eg.moveTo(ex, yNorm(py[0])) : eg.lineTo(ex, yNorm(py[i % py.length]));
      }
    };
    trace();
    eg.lineTo(plotW, eh); eg.lineTo(0, eh); eg.closePath();
    eg.fillStyle = "rgba(57,183,240,0.18)"; eg.fill();
    eg.strokeStyle = "rgba(57,183,240,0.7)"; eg.lineWidth = 1.5;
    trace();
    eg.stroke();
    // Signed min/max in a reserved gutter — on a short preview the two 8px
    // labels sat on the fill at the same x and the minus read as a plus
    // (Imola "+16m/+14m" for a −14 m trough).
    // The numbers take the theme's --text ink: cyan at 75% sat on the cyan fill and failed contrast (#11118).
    const cs = typeof getComputedStyle === "function" ? getComputedStyle(cv) : null;
    const ink = cs && (String(cs.getPropertyValue("--text") || "").trim() || cs.color);   // no --text: the inherited text colour
    if (ink) eg.fillStyle = ink;
    eg.textAlign = "right";
    if (eh < 28) eg.fillText(topLbl + " / " + botLbl, ew - 2, Math.max(9, eh - 2));
    else {
      eg.fillText(topLbl, ew - 2, 9);
      eg.fillText(botLbl, ew - 2, eh - 1);
    }
    return true;
  }

  // Track-detail DRS zone rows — the one builder the Circuit Detail panel paints.
  // A zone across the line: AeroZones leaves end > total (z.b > 1, z.wrap), or a
  // drawer already folded b into the next lap (z.b < z.a). Either way
  // "4870 m – 514 m" looked broken — name the S/F wrap. Place-keys stay on
  // Tracks / AeroZones; this is only the label.
  function drsZoneWraps(z) {
    return !!(z.wrap || z.b > 1 || z.b < z.a);
  }
  function drsZoneLapMetre(frac, trackLenM) {
    const m = Math.round(frac * trackLenM);
    return m > trackLenM ? m - trackLenM : m;
  }
  function drsZoneRow(doc, z, index, trackLenM) {
    const row = doc.createElement("div");
    row.className = "tdd-zone";
    const end = drsZoneLapMetre(z.b, trackLenM) + " m";
    row.textContent = "Zone " + (index + 1) + ": " + drsZoneLapMetre(z.a, trackLenM) + " m";
    if (!drsZoneWraps(z)) {
      row.textContent += " – " + end;
      return row;
    }
    const marker = doc.createElement("span");
    marker.setAttribute("aria-label", "crossing start/finish");
    marker.textContent = " → S/F → ";
    const finish = doc.createElement("span");
    finish.textContent = end;
    row.append(marker, finish);
    return row;
  }

  return {
    outline, aspect, fitCanvas, planPreview, corners, direction, drsZones, elevRange, elevProfile, drawElevProfile, drsZoneWraps, drsZoneLapMetre, drsZoneRow, themeColor, draw, detectCorners,
    SECTOR_COLORS, SECTOR_TOKENS, sectorColors, aeroColor, cornerSpeed, cornerSpeedColors, cornerSpeedColor, attachZoom, drawStartFinish, drawCarMarker,
    classColor, classifyCorner, measureApex, assignCornerClasses,
    invalidate, cachedIds: () => Object.keys(cache),
  };
})();
Object.freeze(TrackMaps);
