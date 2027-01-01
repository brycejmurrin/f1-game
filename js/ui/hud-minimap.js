/* Apex 26 — HUD MINIMAP: the in-race track map on #minimap (js/ui/hud.js's
   GameHud owns the tick and calls draw()). Moved out of hud.js whole (#1656):
   the outline is pre-rendered once into an offscreen canvas and blitted every
   HUD tick, then the car dots, the ghost, the pit marker and the player disc
   are drawn over it. Display only; nothing here is read back by the game. */
const HudMinimap = (function () {
  "use strict";

/** G = game.js's façade; deps = hud.js helpers it shares: vpW, vpH, teamCss,
 *  replayGhost, motionReduced and fitKey (a getter: hud.js's live fit key). */
function create(G, deps) {
const { vpW, vpH, teamCss, replayGhost, motionReduced } = deps;
const els = G.els;
const mm = els.minimap.getContext("2d");
let minimapBg = null;         // offscreen canvas with pre-rendered track shape
let _mmDrawn = false;         // the map canvas carries data-drawn: set at the first blit, cleared by invalidate
let minimapBgKey = "";        // cssW|cssH|ratio it was rendered for — NOT the
                              // derived (W,H): 140css@2x and 280css@1x share a
                              // bitmap size but need different path transforms
let _mmKey = null, _mmCssW = 140, _mmCssH = 140, _mmRatio = 1;  // measure cache
let _mmKeyNow = "", _mmVw = -1, _mmVh = -1, _mmDpr = -1;   // the last built measure key and its viewport/DPR
// Attribute watch for that key: dirty after a body class / data-density, root style
// or #minimap style write. takeRecords() makes it synchronous (a write earlier in
// this same task counts). No MutationObserver (node VM): always dirty, the old path.
let _mmObs = null, _mmDirty = true;
function mmWatchDirty() {
  if (_mmObs === null) {
    if (typeof MutationObserver !== "function") return true;
    _mmObs = new MutationObserver(() => { _mmDirty = true; });
    _mmObs.observe(document.body, { attributes: true, attributeFilter: ["class", "data-density"] });
    _mmObs.observe(document.documentElement, { attributes: true, attributeFilter: ["style"] });
    _mmObs.observe(els.minimap, { attributes: true, attributeFilter: ["style"] });
    return true;
  }
  const d = _mmDirty || _mmObs.takeRecords().length > 0;
  _mmDirty = false;
  return d;
}
let _mmBgKey = "140|140|1";   // cssW|cssH|ratio of that cache, rebuilt only when it re-measures
let _mmPitP = null, _mmYou = "";   // the "P"'s local px + map node, and the resolved --you; set with the bg
const _mmAt = [0, 0];         // at()'s scratch map point
// The flag under the outline (#16168 D1): one more cached bitmap, rebuilt only when the flag or the outline changes.
let _mmFlag = null, _mmFlagFor = null, _mmFlagLevel = 0, _mmFlagSector = -1;
const FLAG_W = 9;   // local px, against the outline's 2: the flag reads by width, not by hue alone
const FLAG_INK = ["", "--flag-yellow", "--flag-amber", "--flag-sc", "--flag-red"];   // by RaceControl.LEVEL: the flag chip's own tokens
let minimapBgCues = false, minimapBgPalette = "off", minimapBgColors = 0;
const SECTOR_DASH = [[6, 3], [2, 3], [6, 2, 2, 2]];
// --you before the bg has resolved it: CvdPalette's row for the current mode (#1595).
const mmYou = () => _mmYou || (typeof CvdPalette !== "undefined" && CvdPalette.hex("you")) || "#fff";

const colorPolicy = () => typeof HudLayout !== "undefined" ? HudLayout.colors : null;
function markerColor(id, fallback) {
  return colorPolicy()?.value(id) || fallback;
}

/** Sector `s` (0-2) as [first node, steps], from the same def.sectors splits as
 *  TrackMaps.draw / sectorAt (thirds if missing). S3 runs on to node 0. */
function mmSector(track, n, s) {
  const sec = track.def && track.def.sectors;
  const splits = (sec && sec.length === 2) ? [0, sec[0], sec[1], 1] : [0, 1 / 3, 2 / 3, 1];
  const from = Math.floor(splits[s] * n);
  return [from, (s === 2 ? n : Math.max(from, Math.floor(splits[s + 1] * n))) - from];
}

/** The flag's cached bitmap, or null in green running: a local yellow marks its
 *  own sector, VSC / safety car / red (and a yellow with no known sector) the lap.
 *  The red-flag standing restart is still red to the driver (body[data-red-restart], hud.js). */
function mmFlagLayer(track, W, H, ratio, cssW, cssH) {
  const level = document.body.dataset.redRestart ? RaceControl.LEVEL.RED : G.cautionLevel?.() || 0;
  if (!FLAG_INK[level]) { _mmFlag = null; return null; }
  // cautionInfo() returns a new object per call: only a yellow has a sector to ask for.
  const sector = level === RaceControl.LEVEL.YELLOW ? G.cautionInfo?.().sector : -1;
  if (_mmFlag && _mmFlagFor === minimapBg && _mmFlagLevel === level && _mmFlagSector === sector) return _mmFlag;
  _mmFlagFor = minimapBg; _mmFlagLevel = level; _mmFlagSector = sector;
  _mmFlag = document.createElement("canvas");
  _mmFlag.width = W; _mmFlag.height = H;
  const fc = _mmFlag.getContext("2d"), n = track.map.length;
  fc.setTransform(ratio, 0, 0, ratio, 0, 0);
  fc.lineWidth = FLAG_W; fc.lineJoin = "round"; fc.lineCap = "round";
  fc.strokeStyle = (typeof getComputedStyle === "function"
    && getComputedStyle(document.documentElement).getPropertyValue(FLAG_INK[level]).trim()) || "white";
  const [from, steps] = sector >= 0 && sector < 3 ? mmSector(track, n, sector) : [0, n];
  mmRun(fc, track.map, n, from, steps, cssW, cssH);
  fc.stroke();
  // A dark core, a rim of flag either side: S1 gold on yellow and the white pit marks on SC white stay readable.
  fc.strokeStyle = "black"; fc.lineWidth = 4;
  fc.stroke();
  return _mmFlag;
}

function drawMinimap() {
  const player = G.player, cars = G.cars, track = G.track, timeTrial = G.timeTrial;
  if (!player || !track || !track.map) return;
  // hud-hide-map is display:none (cockpit/onboard cams, MINIMAL, map OFF), and so are
  // the three WATCH states (css/hud.css, `#hud > :not(#bc-tower, #bc-pip)`): a
  // map nobody can see was sized, cached, blitted and dotted every HUD tick.
  // Forget its measurement key so the next visible draw measures afresh.
  const cl = document.body.classList;
  if (cl.contains("hud-hidden") || cl.contains("hud-hide-map") || cl.contains("bc-on") || cl.contains("watch-controls-on")
    || document.body.dataset?.spectator != null) { _mmKey = null; return; }
  // The start tick reads map[0] and map[1]: a designer stub or failed build with < 2 points threw every frame (#12398 U1).
  if (!(track.map.length >= 2)) return;
  // Logical space = the element's LOCAL CSS box (clientWidth is pre-zoom px,
  // the same convention js/ui/sheet-shape.js relies on). Bitmap = local x effective
  // zoom x DPR so one drawn pixel is one physical pixel — mirroring the menu
  // track preview (js/ui/select-screen.js), which solved this exact blur first.
  // currentCSSZoom, not the raw --hud-scale: the element rides the CAPPED
  // --hud-z, and the raw slider would over-allocate on a capped band. Ratio
  // capped at 3 to bound fill/memory on a DPR-3 phone at HUD SIZE 200%.
  // The fit key includes changing gap spelling/sector rows. Those cannot
  // resize this explicit CSS box unless fitHud changes the band's scale, so
  // keep a separate layout-free key rather than measuring after HUD writes.
  // Density selects the 96/140px CSS box; DPR can change without a resize.
  // Keep the bounded retry while the fit has no laid-out box, and the track
  // invalidation path (minimapBg null) so a newly visible map measures afresh.
  // #3108: the key string (body.className + three style reads) was rebuilt every
  // HUD tick. It is now rebuilt only after a watched attribute changed (body
  // class / data-density, root style, the map's style) or the viewport/DPR moved;
  // the key itself, and so when the map re-measures, is unchanged.
  const root = document.documentElement, body = document.body;
  const cbCues = root.dataset.cbCues === "on";
  const vw = vpW(), vh = vpH(), dpr = window.devicePixelRatio || 1;
  if (mmWatchDirty() || vw !== _mmVw || vh !== _mmVh || dpr !== _mmDpr || _mmKey === null) {
    _mmVw = vw; _mmVh = vh; _mmDpr = dpr;
    _mmKeyNow = vw + "x" + vh + "|" + body.className
      + "|" + (body.dataset.density || "") + "|" + UiScale.env().hud
      + "|" + root.style.getPropertyValue("--hud-z-top") + "|" + dpr
      + "|" + els.minimap.style.getPropertyValue("--hl-s");   // MOVE & SIZE (js/ui/hud-layout.js)
  }
  const measureKey = _mmKeyNow;
  if (_mmKey !== measureKey || deps.fitKey() === "" || !minimapBg) {
    _mmKey = measureKey;
    _mmCssW = els.minimap.clientWidth || 140;
    _mmCssH = els.minimap.clientHeight || 140;
    _mmRatio = Math.min(3, Math.max(1,
      (els.minimap.currentCSSZoom || 1) * (window.devicePixelRatio || 1)
      * (parseFloat(els.minimap.style.getPropertyValue("--hl-s")) || 1)));
    _mmBgKey = _mmCssW + "|" + _mmCssH + "|" + _mmRatio;
  }
  const cssW = _mmCssW, cssH = _mmCssH, ratio = _mmRatio;
  const W = Math.round(cssW * ratio), H = Math.round(cssH * ratio);
  // Every CSS tier gives #minimap an explicit width/height, so the attribute
  // change never moves the layout box (fitHud reads the same numbers).
  if (els.minimap.width !== W || els.minimap.height !== H) {
    els.minimap.width = W; els.minimap.height = H;
  }
  // pre-render the static track outline once; reuse as a cheap blit every HUD frame
  const bgKey = _mmBgKey;   // no string built per HUD tick
  const palette = typeof CvdPalette !== "undefined" && CvdPalette.mode ? CvdPalette.mode() : "off";
  const colorRevision = colorPolicy()?.mapRevision || 0;
  if (!minimapBg || minimapBgKey !== bgKey || minimapBgCues !== cbCues || minimapBgPalette !== palette || minimapBgColors !== colorRevision) {
    minimapBgColors = colorRevision;
    minimapBgPalette = palette;
    minimapBgKey = bgKey;
    minimapBgCues = cbCues;
    minimapBg = document.createElement("canvas");
    minimapBg.width = W; minimapBg.height = H;
    const mc = minimapBg.getContext("2d");
    // Path math below stays in the local px it was tuned in; the transform
    // carries it to physical px.
    mc.setTransform(ratio, 0, 0, ratio, 0, 0);
    const map = track.map, n = map.length;
    mc.lineWidth = 2; mc.lineJoin = "round"; mc.lineCap = "round";
    // SECTOR IDENTITY: the podium metals in rank order (S1 gold, S2 silver,
    // S3 bronze), from css/tokens.css via TrackMaps.sectorColors — the CIRCUIT
    // DETAIL diagram draws the same three, so the menu and the map agree. It
    // was purple / red / lime: purple is the timing screen's SESSION BEST
    // (--sec-best) and red against lime is the red-green colour-blind pair.
    // The metals separate on lightness and chroma, which every colour-vision
    // type keeps, and none is the AERO blue, the ghost cyan or --you. The
    // HUD's S1/S2/S3 labels carry no colour (buildSecRows), so this is the
    // only place sector identity is a colour at all. 0.8 alpha, as before.
    const SC = TrackMaps.sectorColors();
    mc.globalAlpha = 0.8;
    for (let s = 0; s < 3; s++) {
      const [from, steps] = mmSector(track, n, s);
      mc.strokeStyle = markerColor("map-sector-" + (s + 1), SC[s]);
      if (cbCues) mc.setLineDash(SECTOR_DASH[s]);
      mmRun(mc, map, n, from, steps, cssW, cssH);
      mc.stroke();
      if (cbCues) {
        mc.setLineDash([]);
        const p = map[Math.floor(from + (s === 2 ? steps - 1 : steps) / 2)];
        const x = Math.max(12, Math.min(cssW - 12, 8 + p[0] * (cssW - 16)));
        const y = Math.max(8, Math.min(cssH - 8, 8 + p[1] * (cssH - 16)));
        mc.font = "700 10px system-ui, sans-serif"; mc.textAlign = "center"; mc.textBaseline = "middle";
        mc.strokeStyle = "black"; mc.fillStyle = "#fff"; mc.lineWidth = 3;
        mc.strokeText("S" + (s + 1), x, y); mc.fillText("S" + (s + 1), x, y);
        mc.lineWidth = 2;
      }
    }
    mc.globalAlpha = 1;
    // Activation-zone highlight, slightly thicker, in the AERO chip's own blue
    // (#hud-aero.ax-armed / #btn-aero.armed), so the map and the chip name the
    // zone in one colour.
    const zones = TrackMaps.drsZones(track.def);
    if (zones && zones.length) {
      const zoneInk = markerColor("map-zone", TrackMaps.aeroColor());
      mc.strokeStyle = zoneInk; mc.lineWidth = 3;
      for (const z of zones) {
        // z.b > 1 for a zone across the line: walk on past n and wrap.
        const from2 = Math.floor(z.a * n), to2 = Math.floor(z.b * n);
        mc.beginPath();
        for (let i = from2; i <= to2; i++) {
          const p = map[i % n];
          mc.lineTo(8 + p[0] * (cssW - 16), 8 + p[1] * (cssH - 16));
        }
        mc.stroke();
        if (cbCues) {
          // AERO activation zones share the chip's terminology. Cross-hatches
          // and text preserve their identity without blue, only in this cached
          // background: no font work or extra layout reads on steady HUD ticks.
          mc.strokeStyle = "#fff"; mc.lineWidth = 1;
          mc.beginPath();
          let sinceHatch = 6;
          for (let i = from2; i < to2; i++) {
            const p = map[i % n], next = map[(i + 1) % n];
            const dx = (next[0] - p[0]) * (cssW - 16), dy = (next[1] - p[1]) * (cssH - 16);
            const length = Math.hypot(dx, dy);
            if (length > 0 && sinceHatch >= 6) {
              const x = 8 + p[0] * (cssW - 16), y = 8 + p[1] * (cssH - 16);
              mc.moveTo(x - dy / length * 4, y + dx / length * 4);
              mc.lineTo(x + dy / length * 4, y - dx / length * 4);
              sinceHatch = 0;
            }
            sinceHatch += length;
          }
          mc.stroke();
          const start = map[from2 % n];
          const x = Math.max(20, Math.min(cssW - 20, 8 + start[0] * (cssW - 16)));
          const y = Math.max(8, Math.min(cssH - 8, 8 + start[1] * (cssH - 16)));
          mc.font = "700 9px system-ui, sans-serif"; mc.textAlign = "center"; mc.textBaseline = "middle";
          mc.strokeStyle = "black"; mc.fillStyle = "#fff"; mc.lineWidth = 3;
          mc.strokeText("AERO", x, y); mc.fillText("AERO", x, y);
          mc.strokeStyle = zoneInk; mc.lineWidth = 3;
        }
      }
    }
    TrackMaps.drawStartFinish(mc, 8 + map[0][0] * (cssW - 16), 8 + map[0][1] * (cssH - 16),
      8 + map[1][0] * (cssW - 16), 8 + map[1][1] * (cssH - 16), 1.5);
    // THE PIT LANE: a light dashed run from where the entry road peels off
    // to where the exit road rejoins, a "P" where it PEELS OFF and a tick
    // across the run at the entry line. The "P" marks the peel-off, not the
    // line 70 m past it, where a driver steering at it is already on the road
    // the boards named 100 m earlier.
    const pit = track.pit;
    _mmPitP = null;
    if (pit && pit.entryRoadM != null) {
      const L = track.total, fOf = (s) => (((s % L) + L) % L) / L;
      const fa = fOf(pit.sA), fb = fOf(pit.sB);
      const i0 = Math.floor(fa * n), steps = Math.max(2, Math.round((((fb - fa) % 1) + 1) % 1 * n));
      mc.strokeStyle = markerColor("map-pit-line", "rgba(236,236,246,0.85)"); mc.lineWidth = 3; mc.setLineDash([3, 3]);
      mmRun(mc, map, n, i0, steps, cssW, cssH);
      mc.stroke(); mc.setLineDash([]);
      // The entry line: a tick across the run, normal to the lane there.
      const il = Math.floor(fOf(pit.sIn) * n) % n, pe = map[il], pn = map[(il + 1) % n];
      const ex = 8 + pe[0] * (cssW - 16), ey = 8 + pe[1] * (cssH - 16);
      let tx = (pn[0] - pe[0]) * (cssW - 16), ty = (pn[1] - pe[1]) * (cssH - 16);
      const tl = Math.hypot(tx, ty) || 1; tx /= tl; ty /= tl;
      mc.strokeStyle = "rgba(255,255,255,0.95)"; mc.lineWidth = 2;
      mc.beginPath(); mc.moveTo(ex - ty * 4, ey + tx * 4); mc.lineTo(ex + ty * 4, ey - tx * 4); mc.stroke();
      const pa = map[i0 % n];
      _mmPitP = [8 + pa[0] * (cssW - 16), 8 + pa[1] * (cssH - 16), i0 % n];
      mmPitMark(mc, _mmPitP[0], _mmPitP[1], 5, "rgba(255,255,255,0.95)");
      // The map's own "--you" (the token the cue and the tyre chip carry the
      // stop in), read once per rebuild: a resolved colour is not a hot read.
      _mmYou = (typeof getComputedStyle === "function"
        && getComputedStyle(document.documentElement).getPropertyValue("--you").trim()) || "";
    }
  }
  // Canvas resize resets 2D context state, so the transform is set every
  // draw, not once. The blit destination is in local px: under the ratio
  // transform the W-physical-px cache lands on cssW·ratio physical px — a 1:1
  // copy when that product is whole, and a sub-pixel resample of the rounding
  // remainder when it is not. Either way one cheap blit per HUD frame.
  mm.setTransform(ratio, 0, 0, ratio, 0, 0);
  mm.clearRect(0, 0, cssW, cssH);
  const flag = mmFlagLayer(track, W, H, ratio, cssW, cssH);
  if (flag) mm.drawImage(flag, 0, 0, cssW, cssH);   // under the outline, so the zones, the pit "P" and the line stay readable
  mm.drawImage(minimapBg, 0, 0, cssW, cssH);
  // First real blit: css/hud.css hides #minimap:not([data-drawn]) so no empty framed box paints before it (#13926)
  if (!_mmDrawn) { _mmDrawn = true; els.minimap.setAttribute?.("data-drawn", ""); }
  const map = track.map, n = map.length;
  // THE NaN AMPLIFIER. `Math.floor(NaN) % n` is NaN, `map[NaN]` is undefined,
  // and `p[0]` then throws — so ANY car whose `s` goes non-finite turns a
  // silent physics NaN into a hard TypeError here. It is the only consumer of a
  // bad `s` that throws; every other one (Tracks.sample and friends) degrades
  // quietly. A negative `s` is the same trap: JS `%` keeps the sign.
  //
  // The throw lands AFTER render() in tickBody, so the world keeps moving and
  // only the HUD freezes; js/perf/loop-health.js then swallows it, and because
  // this path is throttled to ~10 Hz it never trips the 8-consecutive-fault
  // rail — it grinds to the 240 lifetime cap and paints the error overlay
  // ~24 s later at 60 fps. "HUD froze, then it died half a minute afterwards"
  // is the signature, and it is a miserable one to trace back to a NaN.
  // Between point i and i + 1, wrapping at the line (#15281). Returns the ONE scratch
  // pair (no per-tick allocation): read it before the next at() call.
  const at = (v) => {
    const t = v / track.total * n, f = Math.floor(t);
    if (!Number.isFinite(f)) return null;
    const i = (f % n + n) % n, a = map[i], b = map[(i + 1) % n], k = t - f;
    _mmAt[0] = a[0] + (b[0] - a[0]) * k;
    _mmAt[1] = a[1] + (b[1] - a[1]) * k;
    return _mmAt;
  };
  const rivalInk = markerColor("map-rivals");
  const mapMode = /(?:^| )map-(focus|dim)(?: |$)/.exec(body.dataset.hudPanelLayout)?.[1];
  for (const c of cars) {
    if (c === player) continue;
    const p = at(c.s);
    if (!p) continue;
    if (mapMode) {
      const distance = Math.abs(c.s - player.s) % track.total;
      const distant = Math.min(distance, track.total - distance) > 250;
      if (distant && mapMode === "focus") continue;
      if (mapMode === "dim") mm.globalAlpha = distant ? 0.38 : 1;
    }
    const x = 8 + p[0] * (cssW - 16), y = 8 + p[1] * (cssH - 16);
    const remote = c.human && !c.local;
    TrackMaps.drawCarMarker(mm, x, y, remote ? 3 : 2, rivalInk || teamCss(c), remote);
  }
  if (mapMode === "dim") mm.globalAlpha = 1;
  // ghost replay marker (time trial): shared rival first, otherwise your PB
  // The race group loads lazily: guard both globals as hud-readouts.js does, and resolve the
  // ghost only in a time trial that has one (#11888).
  if (timeTrial && (player.lap | 0) >= 1 &&
      ((typeof GhostShare !== "undefined" && GhostShare.hasGuest()) ||
       (typeof Ghost !== "undefined" && Ghost.hasGhost()))) {   // S4
    const gh = replayGhost().at(player.lapTime);
    if (gh) {
      const gp = at(gh.s);   // a persisted ghost is stored input: never trust its s
      // Skip only the GHOST dot on a bad s — returning here would take the
      // player's own white marker (drawn below) down with it for the session.
      if (gp) {
        const ghostInk = markerColor("map-ghost", palette === "off" ? "rgba(120, 220, 255, 0.95)" : CvdPalette.hex("ghost"));
        if (cbCues) {
          mmPitMark(mm, 8 + gp[0] * (cssW - 16), 8 + gp[1] * (cssH - 16), 6, ghostInk, "G", true);
        } else {
          mm.fillStyle = ghostInk;
          mm.beginPath();
          mm.arc(8 + gp[0] * (cssW - 16), 8 + gp[1] * (cssH - 16), 3.4, 0, 7);
          mm.fill();
        }
      }
    }
  }
  const p = at(player.s);
  if (!p) return;
  // THE PIT MARKER CARRIES STATE. The static "P" is the map's "there are pits";
  // over it, from the same three facts the cue reads (PitLane.worthStopping —
  // ONE gate, so the map and the words can never disagree): a stop worth
  // making grows it and gives it --you, an armed stop pulses it, and from
  // CUE_M in an arc from the car to the peel-off says HOW FAR, the way the
  // cue's metres do. The lane and the box turn the player's own disc --you.
  const pits = G.pits, inPit = !!player.pitState && player.pitState !== "none";
  if (_mmPitP && pits && pits.worthStopping && !inPit && pits.worthStopping(player)) {
    const pitColor = markerColor(player.pitArmed ? "map-armed" : "map-approaching", mmYou());
    // toEntry measures to the timing line. Once the peel-off is behind the
    // car, wrapping an arc to its map node would trace almost a full lap.
    const d = pits.toEntry(player);
    // Match the cached peel-off's wrap-then-quantize order at node boundaries.
    const wrappedS = (((player.s % track.total) + track.total) % track.total);
    const ip = Math.floor(wrappedS / track.total * n);
    const steps = (_mmPitP[2] - ip + n) % n;
    if (d > track.pit.entryRoadM && d < pits.cueM && steps > 0) {
      mm.strokeStyle = pitColor; mm.lineWidth = 2;
      mmRun(mm, map, n, ip, steps, cssW, cssH, p);
      mm.stroke();
    }
    if (player.pitArmed && !motionReduced()) mm.globalAlpha = 0.55 + 0.45 * Math.sin(performance.now() / 160);
    mmPitMark(mm, _mmPitP[0], _mmPitP[1], 7, pitColor);
    mm.globalAlpha = 1;
  }
  const playerInk = inPit ? markerColor("map-lane", mmYou()) : markerColor("map-player", "#fff");
  TrackMaps.drawCarMarker(mm, 8 + p[0] * (cssW - 16), 8 + p[1] * (cssH - 16), 4, playerInk, true);
}

/** A polyline along `steps` map nodes forward from node `i0`, in the map's
 *  local px; the caller strokes it (the lane run and the distance arc).
 *  `start` replaces node `i0`: the distance arc begins at the car's own dot. */
function mmRun(ctx, map, n, i0, steps, cssW, cssH, start) {
  ctx.beginPath();
  for (let i = 0; i <= steps; i++) {
    const p = i === 0 && start ? start : map[(i0 + i) % n];
    const x = 8 + p[0] * (cssW - 16), y = 8 + p[1] * (cssH - 16);
    i === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y);
  }
}
/** The "P" disc at the peel-off, radius `r` in local px. Rendered once per
 *  (radius, fill, ratio) into a small canvas and blitted: a per-frame `font`
 *  set + `fillText` was 980 ms of a 30 s window (TLX-PERF-HUNT-5 F1).
 *  The optional letter/ring reuses that cache for the colourblind ghost cue. */
const _mmPitGlyph = new Map();
function mmPitMark(ctx, x, y, r, fill, letter = "P", ring = false) {
  const key = letter + "|" + ring + "|" + r + "|" + fill + "|" + _mmRatio;
  let g = _mmPitGlyph.get(key);
  if (g === undefined) {
    if (_mmPitGlyph.size > 8) _mmPitGlyph.clear();   // fill is --you: a theme change is a new key
    g = null;
    const cw = Math.ceil((2 * r + 2) * _mmRatio), cv = document.createElement("canvas");
    cv.width = cw; cv.height = cw;
    const gc = cv.getContext && cv.getContext("2d");
    if (gc) {
      const L = cw / _mmRatio, c = L / 2;
      gc.setTransform(_mmRatio, 0, 0, _mmRatio, 0, 0);
      gc.fillStyle = fill; gc.strokeStyle = fill; gc.lineWidth = 1.5;
      gc.beginPath(); gc.arc(c, c, r, 0, Math.PI * 2); if (ring) gc.stroke(); else gc.fill();
      gc.fillStyle = "#14161c"; gc.font = "700 " + (r + 2) + "px system-ui, sans-serif";
      if (ring) gc.fillStyle = fill;
      gc.textAlign = "center"; gc.textBaseline = "middle";
      gc.fillText(letter, c, c + 0.5);
      g = { cv, L };
    }
    _mmPitGlyph.set(key, g);
  }
  if (g) { ctx.drawImage(g.cv, x - g.L / 2, y - g.L / 2, g.L, g.L); return; }
  ctx.fillStyle = fill; ctx.strokeStyle = fill; ctx.lineWidth = 1.5;
  ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); if (ring) ctx.stroke(); else ctx.fill();
  ctx.fillStyle = "#14161c"; ctx.font = "700 " + (r + 2) + "px system-ui, sans-serif";
  if (ring) ctx.fillStyle = fill;
  ctx.textAlign = "center"; ctx.textBaseline = "middle";
  ctx.fillText(letter, x, y + 0.5);
}

return {
  draw: drawMinimap,
  // GameHud.invalidateMap (loadTrack) drops the outline so it re-renders for the new circuit.
  invalidate() { minimapBg = null; _mmDrawn = false; els.minimap.removeAttribute?.("data-drawn"); },
};
}

return { create };
})();
