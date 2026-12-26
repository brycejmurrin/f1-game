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
    function landscapePhone() {
      return typeof window !== "undefined" && window.innerHeight < 520 && window.innerWidth > window.innerHeight;
    }
    function deltaH(w, view) {
      const base = Math.round(tallNarrow(w) ? Math.max(64, w * 0.2) : w * (72 / 600));
      const v = viewportSize();
      const height = v.h > 0 && v.w > v.h ? Math.min(base, Math.round(v.h * 0.12)) : base;
      if (view.overlay && view.pairIndex) return Math.max(height, 64);
      return view.multi && !view.overlay ? Math.max(height, 24 + (landscapePhone() ? 17 : 22) * (view.laps.length - 1)) : height;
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
      ht.appendChild(role);
      buildTail(ht);
      return ht;
    }

    function buildDriverFilter(view, header, apply) {
      const root = el("div"), trigger = el("button", "dh-tbtn"), panel = el("div");
      const list = el("div"), actions = el("div");
      root.setAttribute("data-driver-filter", "");
      panel.setAttribute("data-driver-panel", "");
      panel.id = "dh-driver-panel";
      panel.setAttribute("role", "group"); panel.setAttribute("aria-label", "Charts and map");
      list.setAttribute("data-driver-list", ""); actions.setAttribute("data-driver-actions", "");
      trigger.type = "button";
      trigger.setAttribute("aria-controls", panel.id);
      const heading = el("div"), done = el("button", "dh-tbtn", "Done");
      heading.setAttribute("data-driver-heading", "");
      done.type = "button";
      heading.append(el("strong", null, "Charts & map"), done);
      const reference = view.laneLabels[0];
      panel.append(heading, el("small", null, "Select a driver to show or hide their lap. VS overlays it with " + reference + "."), list, actions);
      root.append(trigger, panel);
      header.insertBefore(root, header.lastElementChild);
      function open(show) {
        panel.hidden = !show;
        trigger.setAttribute("aria-expanded", String(show));
      }
      open(false);
      function close() { open(false); trigger.focus(); }
      done.addEventListener("click", close);
      trigger.addEventListener("click", () => open(panel.hidden));
      root.addEventListener("keydown", e => {
        if (e.key !== "Escape" || panel.hidden) return;
        e.preventDefault(); e.stopPropagation(); close();
      });
      // Keep dismissal scoped to this popup so disposing it releases all listeners.
      const dismiss = e => { if (!panel.hidden && !root.contains(e.target)) open(false); };
      const card = header.parentNode || header;
      card.addEventListener("pointerdown", dismiss);
      card.addEventListener("focusin", dismiss);

      let saved = null;
      const rivals = [];
      function action(parent, label, run) {
        const button = el("button", "dh-tbtn", label);
        button.type = "button";
        button.addEventListener("click", () => { run(); apply(); close(); });
        parent.appendChild(button);
        return button;
      }
      function addLane(chip, i) {
        const row = el("div");
        row.setAttribute("data-driver-row", "");
        row.appendChild(chip);
        list.appendChild(row);
        if (!i) {
          const ref = el("span", null, "REF");
          ref.setAttribute("data-driver-ref", "");
          row.appendChild(ref);
          return;
        }
        const vs = action(row, "VS", () => {
          // Compare by lane index so the same driver in two sessions stays distinct.
          if (!saved) saved = { visible: view.laneVisible.slice(), overlay: view.overlay };
          view.laneVisible = view.laps.map((_, lane) => lane === 0 || lane === i);
          view.overlay = true;
        });
        vs.setAttribute("data-driver-vs", "");
        vs.setAttribute("aria-label", "Compare " + reference + " with " + view.laneLabels[i]);
        Dom.paintPressed(vs, false);
        rivals[i] = vs;
      }
      action(actions, "All", () => { saved = null; view.laneVisible.fill(true); view.overlay = false; });
      const restore = action(actions, "Restore", () => {
        view.laneVisible = saved.visible; view.overlay = saved.overlay; saved = null;
      });
      function sync() {
        const count = view.laneVisible.filter(Boolean).length;
        trigger.textContent = "Drivers " + count + "/" + view.laps.length;
        rivals.forEach((vs, i) => Dom.paintPressed(vs, view.overlay && i === view.pairIndex));
        restore.disabled = !saved;
      }
      sync();
      return { addLane, sync, hide(hidden) { open(false); root.hidden = hidden; } };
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
          }, el("span", "dh-tsect", laneRole(i) + " · NO DATA")));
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

      const strip = el("div"), lapDetail = el("div"), syncLegend = [];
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
        const name = (t.d.name || dcode(t.d)) + session;
        const role = el("span", "dh-tsect", li < 0 ? "NO CAR DATA" : laneRole(li));
        entry.title = name + (li < 0 ? "" : " · " + role.textContent);
        entry.appendChild(swatch);
        entry.appendChild(document.createTextNode(dcode(t.d) + session + " " + time));
        if (li >= 0 && laps.length > 2) syncLegend.push(() => {
          entry.toggleAttribute("data-filtered", !view.laneVisible[li]);
          role.textContent = laneRole(li, view.pairIndex);
          entry.title = name + " · " + role.textContent;
        });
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
        }, role));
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
        track: track || null,      // the game circuit (exact match) — the replay's road width (#12912)
        compare: compare,          // already known to carry car telemetry (`laps`)
        multi: laps.length > 2, overlay: false, laneVisible: laps.map(() => true), pairIndex: null,
        laneLabels: laps.map(t => dcode(t.d) + DataTabUtils.sessionSuffix(dupNum, t.d.num, t.sessionLabel)),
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
      laps.forEach(function (t) {
        scan(t.car);
        if (Number.isFinite(t.lap?.lapDuration)) view.tMax = Math.max(view.tMax, t.lap.lapDuration);
      });
      view.tMax = view.tMax || 1;
      laps.forEach(function (t) { t.cum = cumDist(t.car, t.lap && t.lap.lapDuration, view.compare ? 1.5 : Infinity); });
      if (primary.lap && [primary.lap.s1, primary.lap.s2].every((t) => Number.isFinite(t) && t > 0) &&
          primary.lap.s1 + primary.lap.s2 < (primary.lap.lapDuration || view.tMax)) {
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
      strip.appendChild(el("small", "dh-thint", "Drag to seek · ← → step"));
      const transport = buildTransport(view);
      const preset = el("select", "dh-pick-select");
      preset.setAttribute("data-chart-preset", "");
      preset.setAttribute("aria-label", "Chart preset");
      const presets = { speed: ["speed"], pedals: ["throttle", "brake"], gears: ["gear", "rpm"] };
      for (const [id, name] of [["speed", "Speed"], ["pedals", "Pedals"], ["gears", "Gears"], ["all", "All"], ["custom", "Custom"]]) {
        const option = el("option", null, name);
        option.value = id; option.disabled = id === "custom";
        preset.appendChild(option);
      }
      preset.value = "speed";
      let syncLayout, syncMap;
      if (view.multi) {
        const options = el("div"), layout = el("button", "dh-tbtn", "Rows");
        options.setAttribute("data-chart-options", "");
        layout.type = "button";
        layout.setAttribute("data-chart-layout", "");
        layout.setAttribute("aria-label", "Overlay traces");
        syncLayout = () => {
          Dom.paintPressed(layout, view.overlay);
          layout.textContent = view.overlay ? "Overlay" : "Rows";
          layout.title = view.overlay ? "Separate drivers into rows" : "Overlay drivers by channel";
        };
        syncLayout();
        layout.addEventListener("click", () => {
          view.overlay = !view.overlay;
          syncLayout();
          filter.sync();
          redrawChannels(false, true);
        });
        options.append(preset, layout);
        transport.appendChild(options);
      } else transport.appendChild(preset);
      mainArea.appendChild(transport);

      const isLS = shortLS();
      const sideW = isLS ? 225 : 0;
      const CW = detail.clientWidth > 40
        ? Math.min(600, Math.max(260, detail.clientWidth - sideW - 28))
        : (isLS ? 360 : 330);
      function traceHeight(width) {
        const base = chartH(width, !!view.compare);
        if (!view.multi) return base;
        const channels = CHANNELS.filter(ch => view.visible[ch.id]).length;
        if (view.overlay) return Math.max(base, 24 + 74 * channels);
        // Menu zoom can turn 393 physical pixels into 561 layout pixels.
        const row = shortLS() ? 26 : landscapePhone() ? 34 : width < 500 ? 42 : 48;
        // At the maximum 3× ratio keep even six channels under 4096 device pixels.
        const rows = 12 + (18 + row * view.laneVisible.filter(Boolean).length) * channels;
        return Math.max(base, Math.min(rows, 1360));
      }
      const CH_CHART = traceHeight(CW);

      const c1 = el("canvas", "dh-canvas");
      c1.style.touchAction = view.multi ? "pan-y" : "none";
      c1.setAttribute("role", "img");
      const seekHelp = " Drag to scrub or use left and right arrows to step through samples.";
      function labelTrace() {
        const traceLabel = "Telemetry trace chart for " + view.laneLabels.flatMap((code, i) =>
          view.laneVisible[i] ? [code + " (" + laneRole(i, view.pairIndex).toLowerCase() + ")"] : []).join(", ");
        const difference = view.multi && !view.overlay && view.visible.speed;
        const help = difference ? " Speed differences compare drivers with the reference at the same elapsed lap time. Positive means faster." : "";
        c1.setAttribute("aria-label", traceLabel + "." + help + seekHelp);
      }
      labelTrace();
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

      function sizeDelta(width, height, ratio) {
        view.dw = width; view.dh = height;
        sizeCanvas(view.delta, width, height, ratio);
        view.deltaBase = makeOffscreen(width, height, ratio);
      }
      if (view.compare) {
        const cd = el("canvas", "dh-canvas dh-delta");
        cd.style.touchAction = "none";
        cd.setAttribute("role", "img");
        cd.setAttribute("aria-label", "Time gaps to the reference lap at equal estimated distance. Positive means behind." + seekHelp);
        cd.setAttribute("aria-describedby", "dh-telem-summary");
        mainArea.appendChild(cd);
        view.delta = cd;
        sizeDelta(CW, deltaH(CW, view), view.ratio);
        attachScrub(cd, view);
      }

      function setState(b, on) {
        b.classList.toggle("dh-off", !on);
        Dom.paintPressed(b, on);
      }
      const legend = el("div", "dh-legend");
      const filter = view.multi ? buildDriverFilter(view, header, applyDrivers) : null;
      function applyDrivers() {
        const visible = view.laneVisible;
        const pair = visible[0] && visible.filter(Boolean).length === 2 ? visible.indexOf(true, 1) : null;
        if (pair !== view.pairIndex) {
          view.pairIndex = pair;
          view.refreshDuel?.();
        }
        view.g?.board?.forEach(({ row }, i) => row.toggleAttribute("data-filtered", !visible[i]));
        filter.sync(); syncLayout(); syncMap?.();
        redrawChannels(false, true);
        view.updateSummary();
      }
      if (view.compare) {
        view.laps.forEach(function (t, i) {
          const code = view.laneLabels[i], col = view.laneCols[i];
          const lastVisible = () => view.laneVisible[i] && view.laneVisible.filter(Boolean).length === 1;
          const toggle = () => {
            if (lastVisible()) return;
            view.laneVisible[i] = !view.laneVisible[i];
            applyDrivers();
          };
          const chipFor = inPanel => {
            const chip = el(view.multi ? "button" : "span", "dh-codechip", code);
            chip.title = code + " · " + laneRole(i);
            if (view.multi) {
              chip.type = "button";
              chip.title = "Show " + (t.d.name || code) + " " + code + " on charts and map";
              setState(chip, true);
              chip.addEventListener("click", toggle);
              syncLegend.push(() => {
                setState(chip, view.laneVisible[i]);
                chip.setAttribute("aria-disabled", String(lastVisible()));
              });
            }
            if (inPanel) {
              chip.style.setProperty("--driver-color", cssColor(col));
              chip.appendChild(el("span", null, fmtLap(t.lap?.lapDuration)));
            } else {
              chip.style.background = cssColor(col);
              chip.style.color = textColorOn(col);
            }
            chip.setAttribute("aria-label", chip.title);
            return chip;
          };
          legend.appendChild(chipFor(false));
          if (filter) {
            filter.addLane(chipFor(true), i);
          }
        });
      }
      function redrawChannels(manual, comparisonChanged = false) {
        view.chart.style.touchAction = view.multi && !view.overlay ? "pan-y" : "none";
        if (manual) preset.value = "custom";
        const height = traceHeight(view.cw);
        if (view.ch !== height) {
          view.ch = height;
          sizeCanvas(view.chart, view.cw, height, view.ratio);
          view.chartBase = makeOffscreen(view.cw, height, view.ratio);
        }
        syncLegend.forEach((sync) => sync());
        labelTrace();
        if (comparisonChanged) {
          // Rows and Overlay use different chart gutters even at equal height.
          const dh = deltaH(view.dw, view);
          if (dh !== view.dh) sizeDelta(view.dw, dh, view.ratio);
          buildBases(view);
        } else buildTraceBase(view);
        paintFrame(view);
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
          const b = el("button", "dh-legend-item " + cls);
          b.type = "button"; b.title = title;
          setState(b, on);
          return b;
        }
        if (!view.compare || view.multi) {
          const item = toggleBtn("", view.visible[ch.id], "Show / hide " + ch.label);
          const dot = el("span", "dh-legend-dot"); dot.style.background = ch.color;
          item.appendChild(dot);
          item.appendChild(document.createTextNode(ch.label));
          syncLegend.push(() => setState(item, view.visible[ch.id]));
          item.addEventListener("click", function () {
            view.visibleC[ch.id] = view.visible[ch.id] = !view.visible[ch.id];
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
      const gauges = buildGauges(view);
      function placeGauges() {
        const inline = view.multi && document.body.dataset.width === "narrow";
        const detailsParent = inline ? sideArea : mainArea;
        if (lapDetail.parentNode !== detailsParent) detailsParent.appendChild(lapDetail);
        const parent = inline ? mainArea : sideArea;
        if (gauges.parentNode !== parent) parent.insertBefore(gauges, inline ? legend : sideArea.firstChild);
      }

      const hasReferenceMap = primary.loc?.length > 8;
      if (hasReferenceMap || (view.multi && laps.some(lane => lane.loc?.length > 1))) {
        const c2 = el("canvas", "dh-canvas dh-map");
        c2.setAttribute("role", "img");
        c2.setAttribute("aria-describedby", "dh-telem-summary");
        const mapButton = el("button", "dh-tbtn");
        mapButton.type = "button";
        mapButton.setAttribute("data-map-mode", "");
        const toolbar = el("div");
        toolbar.setAttribute("data-track-toolbar", "");
        toolbar.appendChild(mapButton);
        if (view.onboardButton) toolbar.appendChild(view.onboardButton);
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
          item.appendChild(dot); item.appendChild(typeof code === "string" ? document.createTextNode(code) : code);
          return item;
        }
        // one map-legend chip per lane, in that lane's colour
        view.laps.forEach(function (t, i) {
          const badge = DataTabUtils.sessionSuffix(dupNum, t.d.num, t.sessionLabel);
          const label = () => dcode(t.d) + badge + " · " + (t.loc?.length > 1 ? laneRole(i, view.pairIndex) : "NO GPS");
          const text = document.createTextNode(label());
          const item = mchip(cssColor(view.laneCols[i]), text, i === 0);
          mkey.appendChild(item);
          if (filter) syncLegend.push(() => {
            item.toggleAttribute("data-filtered", !view.laneVisible[i]);
            text.textContent = label();
          });
        });
        sideArea.appendChild(mkey);
        const key = el("div", "dh-maplegend");
        key.setAttribute("data-map-scale", "");
        sideArea.appendChild(key);
        const vMax = mapSpeedMax(primary.car);
        const canSectors = !!view.sectors && Number.isFinite(Date.parse(primary.lap?.dateStart));
        const validGears = [...new Set(primary.car.map((row) => row.gear).filter((gear) => mapGearColor(gear)))].sort((a, b) => a - b);
        view.mapFractions = hasReferenceMap && track && DataTelemetryModel.mapLapFractions(primary);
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
          ["drivers", "Drivers", view.multi],
          ["speed", "Speed", hasReferenceMap && vMax > 0], ["sectors", "Sectors", hasReferenceMap && canSectors], ["gears", "Gears", hasReferenceMap && validGears.length > 0],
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
            mapButton.title = mapButton.disabled ? "Show the reference for more map modes" : "Switch to " + next;
            mapButton.setAttribute("aria-label", label + ". " + mapButton.title);
          }
          const description = {
            sectors: "sectors", gears: "recorded gears", aero: "game circuit aero zones",
            corners: "estimated corner speed", speed: vMax > 0 ? "speed" : "trace",
          };
          c2.setAttribute("aria-label", mode === "drivers" ? "Recorded lap paths and current positions for visible drivers." :
            "Telemetry track map with driver positions and reference lap " + description[mode] + ".");
          key.replaceChildren();
          if (mode === "drivers") {
            key.appendChild(el("span", "dh-legend-item dh-legend-static", "Use Drivers above to filter laps"));
          } else if (sectorMode) {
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
        const onboard = view.onboardButton || transport.querySelector(".dh-onboard");
        syncMap = () => {
          const hidden = !view.laneVisible[0];
          mapButton.disabled = hidden;
          if (onboard) {
            onboard.disabled = hidden;
            if (hidden) {
              view.onboard = false;
              Dom.paintPressed(onboard, false);
              onboard.classList.remove("dh-tplaying");
            }
          }
          if (hidden) { modeIndex = 0; view.mapMode = "drivers"; }
          updateMapKey();
        };
        if (!mapButton.hidden) mapButton.addEventListener("click", () => {
          modeIndex = (modeIndex + 1) % modes.length;
          view.mapMode = modes[modeIndex][0];
          updateMapKey();
          renderer.buildMapBase(view);
          paintFrame(view);
        });
        updateMapKey();
      }

      placeGauges();
      appendStintsPits(sideArea, primary);
      if (lifecycle.download) appendDownload(sideArea, lifecycle.download);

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
          filter?.hide(show);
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
        if (view.delta) sizeDelta(view.dw, view.dh, liveRatio);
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
            placeGauges();
            const mainW = mainArea.clientWidth - 32; // minus padding
            if (mainW <= 0) return;

            // Wide layouts lift the CSS 600px cap. Match the live trace so the
            // canvas aspect ratio keeps the gap in view, even at UI zoom.
            const newCW = Math.min(1024, Math.max(260, view.chart.clientWidth || mainW));
            const newCH = traceHeight(newCW);
            // The ratio joins the change test — the house lesson from the circuit
            // detail canvas: a DPR/zoom change under an unchanged box produced an
            // identical key and the early return skipped the refit.
            const newR = viewRatio(view.chart);

            // Read BEFORE the chart branch overwrites view.ratio: the map below compares it too, and
            // a DPR change under an unchanged box would otherwise leave the map at the old ratio.
            const ratioChanged = view.ratio !== newR;
            let resized = false;
            if (view.cw !== newCW || view.ch !== newCH || (view.delta && view.dh !== deltaH(newCW, view)) || ratioChanged) {
              view.ratio = newR;
              view.cw = newCW; view.ch = newCH;
              sizeCanvas(view.chart, newCW, newCH, newR);
              view.chartBase = makeOffscreen(newCW, newCH, newR);
              if (view.delta) sizeDelta(newCW, deltaH(newCW, view), newR);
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

    // DOWNLOAD ALL CIRCUITS (#13447). The run lives in telemetry.js; this card only paints it.
    const DOWNLOAD_NOTES = {
      cancel: "Download cancelled.",
      save: "Couldn't save to this device. Free up some storage, then try again.",
      failed: "Download stopped. Check your connection, then try again.",
      unread: "Couldn't load the season's circuits. Try again.",
      missing: "Couldn't get a lap for the remaining circuits. Try again later."
    };
    function downloadText(s) {
      if (s.phase === "unsupported") return "This browser can't store circuits, so they can't be downloaded.";
      if (s.phase === "loading") return "Checking which circuits are on this device…";
      if (s.phase === "stopping") return "Cancelling. Saved circuits stay on this device.";
      if (s.phase === "running") {
        return s.total == null ? "Starting the " + s.year + " download…"
          : "Downloading " + s.year + ": " + s.done + " of " + s.total + " circuits. Keep Data Hub open.";
      }
      const note = s.note === "lockout" ? DataTabUtils.LOCKOUT_MSG : DOWNLOAD_NOTES[s.note];
      if (s.total == null) return note;
      if (!s.total) return "No " + s.year + " circuits to download yet.";
      if (s.done === s.total && s.toCome) return "All " + s.total + " circuits raced so far in " + s.year + " are on this device.";
      if (s.done === s.total) return "Season complete: all " + s.total + " circuits from " + s.year + " are on this device.";
      return (note ? note + " " : "") + s.done + " of " + s.total + " circuits from " + s.year + " are on this device." +
        (note ? "" : " A full download takes about 10 minutes.");
    }
    function appendDownload(detail, download) {
      const sec = el("div", "dh-livecard");
      sec.dataset.hubPart = "circuit-download";
      sec.appendChild(el("h3", "dh-section", "CIRCUIT TRACES"));
      const status = el("div", "dh-live-sub");
      status.setAttribute("role", "status");
      status.tabIndex = -1;
      const button = el("button", "dh-livebtn");
      button.type = "button";
      button.dataset.block = "tight";
      sec.append(status, button);
      detail.appendChild(sec);
      let phase = "";
      // One button for all three acts, so focus stays put as it turns into Cancel and back.
      button.addEventListener("click", function () {
        if (phase === "running") download.cancel();
        else if (phase === "idle") download.start();
      });
      download.attach(function (s) {
        phase = s.phase;
        const text = downloadText(s);
        if (status.textContent !== text) status.textContent = text;
        button.textContent = phase === "running" ? "CANCEL" : phase === "stopping" ? "CANCELLING…"
          : s.done ? "RESUME DOWNLOAD" : "DOWNLOAD ALL CIRCUITS";
        // aria-disabled, not disabled: a disabled button drops the focus it holds.
        if (phase === "loading" || phase === "stopping") button.setAttribute("aria-disabled", "true");
        else button.removeAttribute("aria-disabled");
        const none = phase === "unsupported" || (phase === "idle" && s.total != null && s.done === s.total);
        if (none && document.activeElement === button) status.focus({ preventScroll: true });
        button.hidden = none;
      });
    }

    // Lap-context loads in flight: closeTelemPopup(true) cancels them with the lanes (#9471).
    return { buildTelemetryView, pauseAnim, contextPending: () => DataTelemetryContext.pending() };
  }

  return { create };
})();
Object.freeze(DataTelemetryView);
