/* Apex 26 — telemetry DOM layout, lane legends, stint tables and responsive canvas sizing. */
const DataTelemetryView = (function () {
  "use strict";

  function create(ctx, lifecycle) {
    const { el, cssColor, textColorOn, COMPOUND } = ctx;
    const { laneRole, dcode, CHANNELS, cumDist, mapSpeedMax, mapSpeedColor, mapGearColor, speedText } = DataTelemetryModel;
    const { laneColors } = DataTelemetryModel.create(ctx);
    const renderer = DataTelemetryRender.create(ctx);
    const { buildBases, buildTraceBase } = renderer;
    const player = DataTelemetryPlayer.create(ctx, renderer);
    const { buildTransport, buildGauges, attachScrub, pauseAnim, paintFrame, updateTextSummary } = player;
    const fmtLap = (sec) => Dom.fmtLap(sec, "—");

    // THE WINDOW IN THE CARD'S OWN PX (UI scaling contract gap 23). These canvases
    // live inside the zoomed .dh-card, so a raw innerHeight * 0.38 painted 38 % of
    // the SCREEN, not of the box the chart is drawn in — at UI SIZE 150 % the trace
    // overran its card. The layout viewport (documentElement.client*, never the
    // stale-on-launch inner*) divided by the host's zoom is the right box; the
    // mini-dom tests (telemetry-view-resize, telemetry-trace) have only inner*.
    let host = null;   // the detail pane being filled; CssZoom.of(host) is the card's zoom
    function viewportSize() {
      const d = typeof document !== "undefined" ? document.documentElement : null;
      const win = typeof window !== "undefined" ? window : null;
      const w = (d && d.clientWidth) || (win && win.innerWidth) || 0;
      const h = (d && d.clientHeight) || (win && win.innerHeight) || 0;
      const z = (host && typeof CssZoom !== "undefined" && CssZoom.of) ? CssZoom.of(host) : 1;
      return { w: w / z, h: h / z };
    }
    function shortLS() {
      const v = viewportSize();
      return v.h > 0 && v.h < 520 && v.w > v.h;
    }
    // A PORTRAIT PHONE has height to spare and no width. At the landscape
    // 190/600 a 336 px trace was 106 px tall: seven channels in a strip, the
    // two left axes printed over each other and the gap chart's title under
    // its own line. It scrolls anyway, so it gets a taller trace instead.
    function tallNarrow(w) {
      const v = viewportSize();
      return w < 600 && v.h > v.w * 1.2;
    }
    function chartH(w, compact) {
      const base = Math.round(w * (tallNarrow(w) ? 0.56 : w < 480 ? 190 / 600 : 220 / 600));
      const v = viewportSize();
      if (v.h > 0 && v.w > v.h) return Math.min(base, Math.round(v.h * (compact ? 0.38 : 0.5)));
      return base;
    }
    function deltaH(w) {
      const base = Math.round(tallNarrow(w) ? Math.max(64, w * 0.2) : w * (72 / 600));
      const v = viewportSize();
      if (v.h > 0 && v.w > v.h) return Math.min(base, Math.round(v.h * 0.12));
      return base;
    }

    // one-line header per lane: swatch · name (· session) · caller's tail (sectors/lap, or a message)
    function laneHeader(t, col, dupNum, buildTail, role) {
      const ht = el("div", "dh-live-title dh-thead");
      const sw = el("span", "dh-swatch"); sw.style.background = cssColor(col);
      ht.appendChild(sw);
      // title= so a name that still ellipsises at a narrow width is recoverable
      const nameEl = el("span", "dh-tname", (t.d.name || dcode(t.d)));
      nameEl.title = t.d.name || dcode(t.d);
      ht.appendChild(nameEl);
      if (DataTabUtils.sessionSuffix(dupNum, t.d.num, t.sessionLabel)) ht.appendChild(el("span", "dh-lane-ses", t.sessionLabel));
      if (role) ht.appendChild(el("span", "dh-tsect", role));
      buildTail(ht);
      return ht;
    }

    function buildTelemetryView(detail, tels, header, track) {
      host = detail;
      lifecycle.stop();
      const laps = tels.filter(function (t) { return t.car && t.car.length; });
      if (!laps[0]) {
        // No lane carries car telemetry — show headers + empty message then quit.
        const mainArea = el("div", "dh-telem-main");
        const laneCols0 = laneColors(tels);
        const dupNum0 = DataTabUtils.countsByDriver(tels);
        tels.forEach(function (t, i) {
          mainArea.appendChild(laneHeader(t, laneCols0[i], dupNum0, function (ht) {
            ht.appendChild(el("span", "dh-tsect", "Car telemetry isn't available for this lap."));
          }, laneRole(i) + " · NO DATA"));
        });
        detail.appendChild(mainArea);
        appendStintsPits(mainArea, tels[0]);
        return;
      }
      const primary = laps[0];
      const compare = laps[1] || null;
      const laneCols = laneColors(tels);
      const dupNum = DataTabUtils.countsByDriver(tels);

      // Main column: driver headers, transport, chart, legend, stints
      const mainArea = el("div", "dh-telem-main");
      // Side column: gauges + map
      const sideArea = el("div", "dh-telem-side");

      const strip = el("div"), lapDetail = el("div");
      strip.setAttribute("data-lap-strip", "");
      lapDetail.setAttribute("data-lap-detail", "");
      mainArea.appendChild(strip);
      tels.forEach(function (t, i) {
        const li = laps.indexOf(t);
        const entry = el("span"), swatch = el("span", "dh-swatch");
        swatch.style.background = cssColor(laneCols[i]);
        entry.setAttribute("data-lane", String(li));
        const session = DataTabUtils.sessionSuffix(dupNum, t.d.num, t.sessionLabel);
        const time = li < 0 ? "NO DATA" : fmtLap(t.lap?.lapDuration);
        entry.title = (t.d.name || dcode(t.d)) + session + (li < 0 ? "" : " · " + laneRole(li));
        entry.appendChild(swatch);
        entry.appendChild(document.createTextNode(dcode(t.d) + session + " " + time));
        strip.appendChild(entry);
        lapDetail.appendChild(laneHeader(t, laneCols[i], dupNum, function (ht) {
          if (t.car && t.car.length && t.car[0].t > 0) ht.appendChild(el("span", "dh-tsect", "Start telemetry missing · distance comparison unavailable"));
          if (!t.lap) {
            ht.appendChild(el("span", "dh-tsect", "No timed lap found in this session."));
            return;
          }
          if (t.lap.s1 !== null && t.lap.s2 !== null && t.lap.s3 !== null) {
            ht.appendChild(el("span", "dh-tsect",
              "S1 " + t.lap.s1.toFixed(3) + " · S2 " + t.lap.s2.toFixed(3) + " · S3 " + t.lap.s3.toFixed(3)));
          }
          const lapEl = el("span", "dh-tlap",
            (t.lap.lapNumber !== null ? "L" + t.lap.lapNumber + " · " : "") + fmtLap(t.lap.lapDuration));
          lapEl.title = "Fastest lap";
          ht.appendChild(lapEl);
        }, li < 0 ? "NO CAR DATA" : laneRole(li)));
      });

      tels.filter((t) => t.lap && t.sessionKey != null).forEach((t) => lapDetail.appendChild(DataTelemetryContext.panel(t, el)));

      const view = {
        laps: laps,
        // laneCols must be indexed the SAME way its consumers read it. The lane
        // HEADERS iterate `tels` (so they use laneCols over tels), but every
        // in-chart consumer (map dots, legend, extra-lane speed dots, delta lines)
        // iterates `view.laps` — the FILTERED array. Re-index laneCols onto `laps`
        // so a dropped middle lane (no car telemetry) doesn't shift every following
        // lane onto the next colour, disagreeing with its own header swatch.
        laneCols: laps.map(function (t) { return laneCols[tels.indexOf(t)]; }),
        primary: primary,
        compare: compare,          // already known to carry car telemetry (`laps`)
        multi: laps.length > 2,
        visible: {}, cursorT: 0,
        tMax: 0, speedMax: 1, rpmMax: 1,
        playing: false, rate: 1, _raf: 0, _last: 0, onboard: false,
        chart: null, map: null, delta: null,
        chartBase: null, mapBase: null, mapBaseOnboard: null, onboardPose: null, deltaBase: null, mapT: null,
        sectors: null, mapMode: "speed", g: null, playBtn: null, a11ySummary: null, updateSummary: null
      };
      view.updateSummary = function () { updateTextSummary(view); };
      // per-driver visibility: visible = primary (solid), visibleC = compare (dashed)
      view.visibleC = {};
      view.hasDrs = DataTelemetryModel.hasDrs(view.laps);
      CHANNELS.forEach(function (ch) {
        view.visible[ch.id] = view.visibleC[ch.id] = ch.id === "speed";
      });
      view.colP = view.laneCols[0]; view.colC = view.laneCols[1] || null;
      view._dup = dupNum;   // the gauge lane board reads it (built later, out of this scope)
      function scan(car) {
        for (let i = 0; i < car.length; i++) {
          if (car[i].t > view.tMax) view.tMax = car[i].t;
          if ((car[i].speed || 0) > view.speedMax) view.speedMax = car[i].speed;
          if ((car[i].rpm || 0) > view.rpmMax) view.rpmMax = car[i].rpm;
        }
      }
      // tMax must span the LONGEST lane, or a slower lane's dot/line would be cut
      // off before the lap ended.
      laps.forEach(function (t) { scan(t.car); });
      view.tMax = view.tMax || 1;
      laps.forEach(function (t) { t.cum = cumDist(t.car, t.lap && t.lap.lapDuration); });
      if (primary.lap && [primary.lap.s1, primary.lap.s2].every((t) => Number.isFinite(t) && t > 0)) {
        view.sectors = [primary.lap.s1, primary.lap.s1 + primary.lap.s2];
      }

      view.toggleTrack = function () {
        view.trackOnly = !view.trackOnly;
        detail.toggleAttribute("data-track-focus", view.trackOnly);
        if (!view.trackOnly) view.mapZoom?.reset();
        detail.scrollTop = 0;
      };

      // Transport bar → main
      const textSummary = el("details");
      textSummary.dataset.hubPart = "summary";
      textSummary.appendChild(el("summary", "adv-more-btn", "TEXT SUMMARY"));
      const textSummaryBody = el("p", "dh-live-sub");
      textSummaryBody.id = "dh-telem-summary";
      textSummaryBody.setAttribute("role", "status");
      textSummaryBody.setAttribute("aria-live", "polite");
      textSummaryBody.setAttribute("aria-atomic", "true");
      textSummary.appendChild(textSummaryBody);
      view.a11ySummary = textSummaryBody;
      lapDetail.appendChild(textSummary);
      view.replay = DataTelemetryReplay.create(view, ctx, player);
      const transport = buildTransport(view);
      const preset = el("select", "dh-pick-select");
      preset.setAttribute("data-chart-preset", "");
      preset.setAttribute("aria-label", "Chart preset");
      const presets = { speed: ["speed"], pedals: ["throttle", "brake"], gears: ["gear", "rpm"] };
      for (const [id, name] of [["speed", "Speed"], ["pedals", "Pedals"], ["gears", "Gear + RPM"], ["all", "All channels"], ["custom", "Custom"]]) {
        const option = el("option", null, name);
        option.value = id; option.disabled = id === "custom";
        preset.appendChild(option);
      }
      preset.value = "speed";
      transport.appendChild(preset);
      mainArea.appendChild(transport);

      const isLS = shortLS();
      const sideW = isLS ? 225 : 0;
      const CW = detail.clientWidth > 40
        ? Math.min(600, Math.max(260, detail.clientWidth - sideW - 28))
        : (isLS ? 360 : 330);
      const CH_CHART = chartH(CW, !!view.compare);

      const c1 = el("canvas", "dh-canvas");
      c1.style.touchAction = "none";
      c1.setAttribute("role", "img");
      c1.setAttribute("aria-label", "Telemetry trace chart for " + view.laps.map(function (t, i) {
        return dcode(t.d) + DataTabUtils.sessionSuffix(dupNum, t.d.num, t.sessionLabel) + " (" + laneRole(i).toLowerCase() + ")";
      }).join(", ") + "; drag to scrub.");
      c1.setAttribute("aria-describedby", "dh-telem-summary");
      mainArea.appendChild(c1);
      view.chart = c1;
      // Layout dims live on the view; the buffers carry layout x ratio. Every
      // consumer below reads view.cw/ch/dw/dh/mw/mh, never canvas.width — the
      // buffer dimension stopped being a layout number when DPR joined it.
      view.ratio = viewRatio(c1);
      view.cw = CW; view.ch = CH_CHART;
      sizeCanvas(c1, CW, CH_CHART, view.ratio);
      view.chartBase = makeOffscreen(CW, CH_CHART, view.ratio);

      if (view.compare) {
        const CD_H = deltaH(CW);
        const cd = el("canvas", "dh-canvas dh-delta");
        cd.style.touchAction = "none";
        cd.setAttribute("role", "img");
        cd.setAttribute("aria-label", "Time gap chart between the primary and comparison traces; drag to scrub.");
        cd.setAttribute("aria-describedby", "dh-telem-summary");
        mainArea.appendChild(cd);
        view.delta = cd;
        view.dw = CW; view.dh = CD_H;
        sizeCanvas(cd, CW, CD_H, view.ratio);
        view.deltaBase = makeOffscreen(CW, CD_H, view.ratio);
        attachScrub(cd, view);
      }

      const legend = el("div", "dh-legend");
      if (view.compare) {
        // driver key: each lane's code chip in its own trace/dot colour
        view.laps.forEach(function (t, i) {
          const badge = DataTabUtils.sessionSuffix(dupNum, t.d.num, t.sessionLabel);
          const chip = el("span", "dh-codechip", dcode(t.d) + badge);
          chip.title = dcode(t.d) + badge + " · " + laneRole(i);
          chip.setAttribute("aria-label", chip.title);
          const col = view.laneCols[i];
          chip.style.background = cssColor(col);
          chip.style.color = textColorOn(col);
          legend.appendChild(chip);
        });
      }
      const syncLegend = [];
      function redrawChannels(manual) {
        if (manual) preset.value = "custom";
        syncLegend.forEach((sync) => sync());
        buildTraceBase(view); paintFrame(view);
      }
      preset.addEventListener("change", function () {
        for (const { id } of CHANNELS) {
          const enabled = preset.value === "all" || presets[preset.value]?.includes(id);
          view.visible[id] = view.visibleC[id] = !!enabled && (id !== "drs" || view.hasDrs);
        }
        redrawChannels(false);
      });
      CHANNELS.forEach(function (ch) {
        if (ch.id === "drs" && !view.hasDrs) return;   // no DRS in the data (2026): no toggle for it
        function toggleBtn(cls, on, title) {
          const b = el("button", "dh-legend-item " + cls + (on ? "" : " dh-off"));
          b.type = "button"; b.title = title;
          Dom.paintPressed(b, on);
          return b;
        }
        function setState(b, on) {
          b.classList.toggle("dh-off", !on);
          Dom.paintPressed(b, on);
        }
        if (!view.compare) {
          const item = toggleBtn("", view.visible[ch.id], "Show / hide " + ch.label);
          const dot = el("span", "dh-legend-dot"); dot.style.background = ch.color;
          item.appendChild(dot);
          item.appendChild(document.createTextNode(ch.label));
          syncLegend.push(() => setState(item, view.visible[ch.id]));
          item.addEventListener("click", function () {
            view.visible[ch.id] = !view.visible[ch.id];
            redrawChannels(true);
          });
          legend.appendChild(item);
          return;
        }
        const cP = ch.id === "speed" ? cssColor(view.colP) : ch.color;
        const cC = ch.id === "speed" ? cssColor(view.colC) : ch.color;
        const grp = el("span", "dh-leg-group");
        const lbl = toggleBtn("dh-leg-lbl", view.visible[ch.id] || view.visibleC[ch.id],
          "Show / hide " + ch.label + " for both drivers");
        lbl.appendChild(document.createTextNode(ch.label));
        const b1 = toggleBtn("dh-leg-line", view.visible[ch.id],
          "Show / hide " + dcode(view.primary.d) + " " + ch.label + " (solid)");
        const d1 = el("span", "dh-legend-dot"); d1.style.background = cP;
        b1.appendChild(d1);
        const b2 = toggleBtn("dh-leg-line", view.visibleC[ch.id],
          "Show / hide " + dcode(view.compare.d) + " " + ch.label + " (dashed)");
        const d2 = el("span", "dh-legend-dot");
        d2.style.background = "repeating-linear-gradient(90deg, " + cC + " 0 3px, transparent 3px 6px)";
        b2.appendChild(d2);
        syncLegend.push(() => {
          setState(b1, view.visible[ch.id]);
          setState(b2, view.visibleC[ch.id]);
          setState(lbl, view.visible[ch.id] || view.visibleC[ch.id]);
        });
        b1.addEventListener("click", function () { view.visible[ch.id] = !view.visible[ch.id]; redrawChannels(true); });
        b2.addEventListener("click", function () { view.visibleC[ch.id] = !view.visibleC[ch.id]; redrawChannels(true); });
        lbl.addEventListener("click", function () {
          const on = !(view.visible[ch.id] || view.visibleC[ch.id]);
          view.visible[ch.id] = on; view.visibleC[ch.id] = on;
          redrawChannels(true);
        });
        grp.appendChild(lbl); grp.appendChild(b1); grp.appendChild(b2);
        legend.appendChild(grp);
      });
      mainArea.appendChild(legend);
      if (view.compare) mainArea.appendChild(player.buildBrakingDuel(view));
      mainArea.appendChild(lapDetail);

      // Gauges + map → side column
      sideArea.appendChild(buildGauges(view));

      if (primary.loc && primary.loc.length > 8) {
        const c2 = el("canvas", "dh-canvas dh-map");
        c2.setAttribute("role", "img");
        c2.setAttribute("aria-describedby", "dh-telem-summary");
        const mapButton = el("button", "dh-tbtn");
        mapButton.type = "button";
        mapButton.setAttribute("data-map-mode", "");
        const toolbar = el("div");
        toolbar.setAttribute("data-track-toolbar", "");
        toolbar.appendChild(mapButton);
        const zoomControls = el("div");
        toolbar.appendChild(zoomControls);
        const mapFrame = el("div");
        mapFrame.setAttribute("data-track-map-frame", "");
        mapFrame.appendChild(c2);
        sideArea.append(toolbar, mapFrame);
        view.mapFrame = mapFrame;
        view.mapZoom = TrackMaps.attachZoom?.(c2, mapFrame, zoomControls, "dh-tbtn");
        view.map = c2;
        sizeMap(view, 320, 320, view.ratio);
        // colour key for the car dots on the map
        const mkey = el("div", "dh-maplegend");
        mkey.setAttribute("data-map-driver-key", "");
        function mchip(color, code, reference = false) {
          const item = el("span", "dh-legend-item dh-legend-static");
          const dot = el("span", "dh-legend-dot dh-mapdot");
          dot.style.background = color;
          if (reference) dot.setAttribute("data-reference", "");
          item.appendChild(dot); item.appendChild(document.createTextNode(code));
          return item;
        }
        // one map-legend chip per lane, in that lane's colour
        view.laps.forEach(function (t, i) {
          const badge = DataTabUtils.sessionSuffix(dupNum, t.d.num, t.sessionLabel);
          mkey.appendChild(mchip(cssColor(view.laneCols[i]), dcode(t.d) + badge + " · " + laneRole(i), i === 0));
        });
        sideArea.appendChild(mkey);
        const key = el("div", "dh-maplegend");
        key.setAttribute("data-map-scale", "");
        sideArea.appendChild(key);
        const vMax = mapSpeedMax(primary.car);
        const canSectors = !!view.sectors && Number.isFinite(Date.parse(primary.lap?.dateStart));
        const validGears = [...new Set(primary.car.map((row) => row.gear).filter((gear) => mapGearColor(gear)))].sort((a, b) => a - b);
        view.mapFractions = track && DataTelemetryModel.mapLapFractions(primary);
        const overlay = {};
        if (view.mapFractions) {
          overlay.aero = TrackMaps.drsZones(track).map((zone) => ({ from: zone.a, to: zone.b < zone.a ? zone.b + 1 : zone.b, color: TrackMaps.aeroColor() }));
          const palette = TrackMaps.cornerSpeedColors();
          overlay.corners = TrackMaps.corners(track).flatMap((corner) => {
            const speed = TrackMaps.cornerSpeed(corner);
            return Number.isFinite(speed) ? [{ from: corner.entry, to: corner.exit, color: TrackMaps.cornerSpeedColor(speed, palette) }] : [];
          });
        }
        view.mapOverlays = overlay;
        const modes = [
          ["speed", "Speed", vMax > 0], ["sectors", "Sectors", canSectors], ["gears", "Gears", validGears.length > 0],
          ["aero", "Active Aero", overlay.aero?.length], ["corners", "Corner Speed", overlay.corners?.length],
        ].filter(([, , available]) => available);
        let modeIndex = 0;
        mapButton.hidden = modes.length < 2;
        view.mapMode = modes[0]?.[0] || "speed";
        function updateMapKey() {
          const mode = view.mapMode;
          const sectorMode = mode === "sectors", gearMode = mode === "gears";
          const circuitMode = mode === "aero" || mode === "corners";
          if (!mapButton.hidden) {
            const label = "Map · " + modes[modeIndex][1];
            const next = modes[(modeIndex + 1) % modes.length][1];
            mapButton.textContent = label + " ↻";
            mapButton.title = "Switch to " + next;
            mapButton.setAttribute("aria-label", label + ". " + mapButton.title);
          }
          const description = {
            sectors: "sectors", gears: "recorded gears", aero: "game circuit aero zones",
            corners: "estimated corner speed", speed: vMax > 0 ? "speed" : "trace",
          };
          c2.setAttribute("aria-label", "Telemetry track map with driver positions and reference lap " + description[mode] + ".");
          key.replaceChildren();
          if (sectorMode) {
            TrackMaps.sectorColors().forEach((color, i) => key.appendChild(mchip(color, "S" + (i + 1))));
          } else if (circuitMode) {
            if (mode === "aero") key.appendChild(mchip(TrackMaps.aeroColor(), "Active Aero"));
            else TrackMaps.cornerSpeedColors().forEach((color, i) => {
              key.appendChild(mchip(color, ["Slow", "Medium", "Fast"][i]));
            });
            const note = el("span", "", "Approx. lap alignment to game circuit");
            note.setAttribute("data-map-alignment", "");
            key.appendChild(note);
          } else if (gearMode) {
            validGears.forEach((gear) => key.appendChild(mchip(mapGearColor(gear), gear ? "G" + gear : "N")));
          } else if (vMax > 0) {
            const item = el("span", "dh-legend-item dh-legend-static");
            const ramp = el("span", "dh-gradbar");
            const stops = [0, 0.375, 0.5, 0.625, 1].map((f) => mapSpeedColor(f) + " " + f * 100 + "%");
            ramp.style.background = "linear-gradient(90deg in srgb, " + stops.join(", ") + ")";
            item.append(el("span", "", speedText(0)), ramp, el("span", "", speedText(vMax)));
            key.appendChild(item);
          } else {
            key.appendChild(el("span", "", "Speed unavailable"));
          }
        }
        if (!mapButton.hidden) mapButton.addEventListener("click", () => {
          modeIndex = (modeIndex + 1) % modes.length;
          view.mapMode = modes[modeIndex][0];
          updateMapKey();
          renderer.buildMapBase(view);
          paintFrame(view);
        });
        updateMapKey();
      }

      appendStintsPits(sideArea, primary);

      detail.appendChild(mainArea);
      detail.appendChild(sideArea);
      if (view.replay) {
        const replay = view.replay.element;
        const switcher = el("div");
        switcher.setAttribute("data-telemetry-views", "");
        switcher.setAttribute("role", "group");
        switcher.setAttribute("aria-label", "Telemetry view");
        const charts = el("button", "dh-tbtn", "Charts"), replayBtn = el("button", "dh-tbtn", "Track Replay");
        charts.type = replayBtn.type = "button";
        function showReplay(show) {
          detail.toggleAttribute("data-telemetry-replay-view", show);
          mainArea.hidden = sideArea.hidden = show;
          replay.hidden = !show;
          Dom.paintPressed(charts, !show);
          Dom.paintPressed(replayBtn, show);
          detail.scrollTop = 0;
          if (show) {
            view.replay.resize();
            // A context bundle includes an all-car traffic query. Other lanes
            // request it only when followed or when their context is opened.
            if (primary.lap && primary.sessionKey != null) DataTelemetryContext.ensure(primary);
          }
          // The first Charts state is applied before buildBases, so a lap with a
          // map has no view.mapT yet. Painting then throws in mapPoint and aborts
          // the popup with an empty summary and a detached replay.
          else if (view.mapT || !view.map) player.paintFrame(view);
        }
        charts.addEventListener("click", () => { showReplay(false); charts.focus(); });
        replayBtn.addEventListener("click", () => { showReplay(true); replayBtn.focus(); });
        switcher.append(charts, replayBtn);
        header.setAttribute("data-telemetry-view-header", "");
        header.insertBefore(switcher, header.lastElementChild);
        showReplay(false);
        detail.appendChild(replay);
      }

      // currentCSSZoom reads 1 on a detached tree, so the ratio derived above
      // missed any ancestor zoom. Re-derive it now that the canvases are live —
      // otherwise the first paint is wrong-sized and the observer's initial fire
      // rebuilds every layer a second time (the double-build it exists to avoid).
      const liveRatio = viewRatio(c1);
      if (liveRatio !== view.ratio) {
        view.ratio = liveRatio;
        sizeCanvas(c1, view.cw, view.ch, liveRatio);
        view.chartBase = makeOffscreen(view.cw, view.ch, liveRatio);
        if (view.delta) { sizeCanvas(view.delta, view.dw, view.dh, liveRatio); view.deltaBase = makeOffscreen(view.dw, view.dh, liveRatio); }
        if (view.map) sizeMap(view, view.mw, view.mh, liveRatio);
      }

      attachScrub(c1, view);
      buildBases(view);
      paintFrame(view);
      updateTextSummary(view);
      lifecycle.setView(view);

      // Resize canvases when the popup is resized (e.g. orientation change)
      if (typeof ResizeObserver !== "undefined") {
        let roPending = false;
        const ro = new ResizeObserver(() => {
          if (roPending) return;
          roPending = true;
          requestAnimationFrame(() => {
            roPending = false;
            if (!view.chart || !mainArea.isConnected) return;
            const mainW = mainArea.clientWidth - 32; // minus padding
            if (mainW <= 0) return;

            // Wide layouts lift the CSS 600px cap. Match the live trace so the
            // canvas aspect ratio keeps the gap in view, even at UI zoom.
            const newCW = Math.min(1024, Math.max(260, view.chart.clientWidth || mainW));
            const newCH = chartH(newCW, !!view.compare);
            // The ratio joins the change test — the house lesson from the circuit
            // detail canvas: a DPR/zoom change under an unchanged box produced an
            // identical key and the early return skipped the refit.
            const newR = viewRatio(view.chart);

            // Read BEFORE the chart branch overwrites view.ratio: the map below compares it too, and
            // a DPR change under an unchanged box would otherwise leave the map at the old ratio.
            const ratioChanged = view.ratio !== newR;
            let resized = false;
            if (view.cw !== newCW || view.ch !== newCH || (view.delta && view.dh !== deltaH(newCW)) || ratioChanged) {
              view.ratio = newR;
              view.cw = newCW; view.ch = newCH;
              sizeCanvas(view.chart, newCW, newCH, newR);
              view.chartBase = makeOffscreen(newCW, newCH, newR);
              if (view.delta) {
                const dh = deltaH(newCW);
                view.dw = newCW; view.dh = dh;
                sizeCanvas(view.delta, newCW, dh, newR);
                view.deltaBase = makeOffscreen(newCW, dh, newR);
              }
              resized = true;
            }

            if (view.map && sideArea.isConnected) {
              const sideW = view.trackOnly ? view.mapFrame.clientWidth : sideArea.clientWidth - 24;
              const mapH = view.trackOnly ? view.mapFrame.clientHeight : sideW;
              if (sideW > 0 && mapH > 0 && (view.mw !== sideW || view.mh !== mapH || ratioChanged)) {
                sizeMap(view, sideW, mapH, newR);
                resized = true;
              }
            }

            if (resized) {
              buildBases(view);
              paintFrame(view);
            }
          });   // requestAnimationFrame
        });
        // Either editable column may reflow while the outer dialog keeps its size.
        ro.observe(detail);
        ro.observe(mainArea);
        ro.observe(sideArea);
        if (view.mapFrame) ro.observe(view.mapFrame);
        view._ro = ro;
      }
    }

    // The offscreen buffer allocates at layout x ratio and pre-transforms its
    // context, so every renderer keeps drawing in LAYOUT px — the same house
    // split the picker preview and minimap use (ratio = min(3, zoom x dpr)).
    function makeOffscreen(w, h, r) {
      const c = document.createElement("canvas");
      r = r || 1;
      c.width = Math.max(1, Math.round(w * r)); c.height = Math.max(1, Math.round(h * r));
      c.getContext("2d").setTransform(r, 0, 0, r, 0, 0);
      return c;
    }
    function viewRatio(cv) {
      return DataTabUtils.canvasRatio(cv && cv.currentCSSZoom, 3, 1);
    }
    function sizeCanvas(cv, w, h, r) {
      cv.width = Math.max(1, Math.round(w * r));
      cv.height = Math.max(1, Math.round(h * r));
    }

    function sizeMap(view, w, h, ratio) {
      view.mw = w; view.mh = h;
      // Keep both map buffers bounded when filling a high-DPI desktop.
      view.mapRatio = Math.min(ratio, Math.sqrt(3_000_000 / (w * h)));
      sizeCanvas(view.map, w, h, view.mapRatio);
      view.mapBase = makeOffscreen(w, h, view.mapRatio);
      view.mapZoom?.refit();
    }

    function appendStintsPits(detail, b) {
      const d = b.d;
      const myStints = (b.stints || []).filter(function (s) { return s.num === d.num; });
      if (myStints.length) {
        const sec = el("div", "dh-livecard");
        sec.dataset.hubPart = "stints";
        sec.appendChild(el("h3", "dh-section", "TYRE STINTS"));
        myStints.sort(function (a, c) { return (a.stint || 0) - (c.stint || 0); });
        myStints.forEach(function (s) {
          const row = el("div", "dh-row");
          const label = (typeof DataHub !== "undefined" && DataHub.compoundChipLabel)
            ? DataHub.compoundChipLabel(s.compound)
            : (s.compound || "—").slice(0, 4);
          const chip = el("span", "dh-codechip", label);
          if (s.compound) chip.setAttribute("data-compound", String(s.compound));
          chip.style.background = COMPOUND[s.compound] || "#888";
          chip.style.color = (s.compound === "HARD") ? "#111" : "#fff";
          row.appendChild(chip);
          row.appendChild(el("span", "dh-name", "Laps " + (s.lapStart || "?") + "–" + (s.lapEnd || "?")));
          if (s.age != null) row.appendChild(el("span", "dh-wins", "age " + s.age));
          sec.appendChild(row);
        });
        detail.appendChild(sec);
      }
      const myPits = (b.pits || []).filter(function (p) { return p.num === d.num || p.num === null; });
      if (myPits.length) {
        const sec = el("div", "dh-livecard");
        sec.dataset.hubPart = "pits";
        sec.appendChild(el("h3", "dh-section", "PIT STOPS"));
        myPits.forEach(function (p) {
          const row = el("div", "dh-row");
          row.appendChild(el("span", "dh-pos", "L" + (p.lap != null ? p.lap : "?")));
          row.appendChild(el("span", "dh-name", p.duration != null ? p.duration.toFixed(1) + "s" : "—"));
          sec.appendChild(row);
        });
        detail.appendChild(sec);
      }
    }

    // Lap-context loads in flight: closeTelemPopup(true) cancels them with the lanes (#9471).
    return { buildTelemetryView, pauseAnim, contextPending: () => DataTelemetryContext.pending() };
  }

  return { create };
})();
Object.freeze(DataTelemetryView);
