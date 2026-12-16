/* Apex 26 — telemetry canvas layers, frame compositing, delta chart and track map. */
const DataTelemetryRender = (function () {
  "use strict";

  function create({ cssColor }) {
    const extraPatterns = [[2, 3], [8, 3, 2, 3], [12, 4], [5, 3, 2, 3, 2, 3]];
    const { clamp, CHANNELS, PADL, PADR, PADY, chartX, chanNorm, sampleAt,
            distAtT, timeAtDist, locAt, locationAtDate, locBounds, gapLimitMs, isGap,
            dcode, speedUnit, speedValue, mapSpeedMax, mapSpeedColor, mapGearColor } = DataTelemetryModel;

    // Filtering retains the original lane indexes and colours.
    const pairOverlay = view => view.multi && view.overlay && view.pairIndex > 0;
    const pairDash = [6, 6];

    // composite one frame: cached bases + moving cursor, car dots, delta, gauges.
    // Track View (view.trackOnly) hides the chart and delta under .dh-telem-main
    // (css/data.css [data-track-focus]), so only the map is painted there.
    function paintFrame(view) {
      const T = view.cursorT === null ? 0 : view.cursorT;
      const R = view.ratio || 1;
      if (!view.trackOnly) {
        paintChart(view, T, R);
        if (view.delta) paintDelta(view, T, R);
      }
      if (view.map) paintMap(view, T, R);
    }
    // Like the live board, compare the nearest samples at the same elapsed time.
    // Keep absolute readings available even after the reference has finished.
    function speedDifference(base, sample) {
      if (!Number.isFinite(sample?.speed) || !Number.isFinite(base?.speed)) return null;
      return speedValue(sample.speed) - speedValue(base.speed);
    }

    // Each sample owns the interval between adjacent midpoints. Intersect
    // both feeds' intervals, since either driver can change the difference.
    function speedIntervals(car) {
      return car.map((sample, i) => {
        const t = sample.t, prev = car[i - 1]?.t, next = car[i + 1]?.t;
        return { sample, start: t - prev <= 1.5 ? (prev + t) / 2 : t,
          end: next - t <= 1.5 ? (t + next) / 2 : t };
      });
    }
    function differenceSteps(ref, car) {
      const other = speedIntervals(car), steps = [];
      let i = 0, j = 0;
      while (i < ref.length && j < other.length) {
        const a = ref[i], b = other[j];
        const start = Math.max(a.start, b.start), end = Math.min(a.end, b.end);
        // A single shared instant counts only at a real coverage boundary,
        // never on the outgoing side of a midpoint change.
        const aChanges = a.end === end && a.end !== a.sample.t;
        const bChanges = b.end === end && b.end !== b.sample.t;
        if (start < end || (start === end && !aChanges && !bChanges)) {
          const diff = speedDifference(a.sample, b.sample);
          if (diff !== null) steps.push({ start, end, diff });
        }
        // On a tie, apply midpoint changes before retiring a final sample.
        if (aChanges || (!bChanges && a.end === end)) i++;
        if (bChanges || (!aChanges && b.end === end)) j++;
      }
      return steps;
    }
    function paintChart(view, T, R) {
      const cg = view.chart.getContext("2d");
      const W = view.cw, H = view.ch;
      cg.setTransform(R, 0, 0, R, 0, 0);
      cg.clearRect(0, 0, W, H);
      cg.drawImage(view.chartBase, 0, 0, W, H);
      const X = chartX(view, T, W);
      cg.strokeStyle = "rgba(255,255,255,0.55)"; cg.lineWidth = 1;
      cg.beginPath();
      if (view.multi && !view.overlay) {
        for (const { y } of view.traceBands || []) {
          cg.moveTo(X, y(1) - 4); cg.lineTo(X, y(0) + 4);
        }
      } else { cg.moveTo(X, PADY); cg.lineTo(X, H - PADY); }
      cg.stroke();
      // Reuse the static chart's projections at the playhead. Sample once per
      // lane even when all six channels are enabled.
      if (view.multi) {
        const base = DataTelemetryModel.rowSample(view.primary.car, T);
        for (let i = view.laps.length - 1; i >= 0; i--) {
          if (view.laneVisible?.[i] === false) continue;
          const car = view.laps[i].car;
          const sample = i ? DataTelemetryModel.rowSample(car, T) : base;
          cg.fillStyle = cssColor(view.laneCols[i]);
          for (const { ch, y, lane, valueY, font, limit } of view.traceBands || []) {
            if (lane != null && lane !== i) continue;
            let f = sample && chanNorm(ch, sample, view);
            if (lane != null) {
              const value = f === null ? "—" : ch.id === "speed" ? speedValue(sample.speed)
                : ch.id === "drs" ? (f ? "ON" : "OFF") : ch.fmt(ch.get(sample));
              cg.font = font;
              cg.textAlign = "right"; cg.textBaseline = "middle";
              cg.fillStyle = "#f1f4fa";
              const end = DataTelemetryModel.chartLeft(view) - 6;
              cg.fillText(String(value), end, valueY, 46);
              if (ch.id === "speed") {
                const v = speedDifference(base, sample);
                const signed = v === null ? "—" : v < 0 ? "−" + Math.abs(v) : v > 0 ? "+" + v : "0";
                cg.fillStyle = v > 0 ? "#5be3ca" : v < 0 ? "#ffbc68" : "#c6ccda";
                cg.fillText(i ? signed : "REF", end, valueY + 15, 46);
                if (i) f = v === null ? null : 0.5 + v / (2 * limit);
              }
              cg.fillStyle = cssColor(view.laneCols[i]);
            }
            if (f === null) continue;
            // The rival rim remains visible behind the solid reference dot.
            const radius = i && pairOverlay(view) ? 6 : i ? 3 : 3.5;
            cg.beginPath(); cg.arc(X, y(f), radius, 0, Math.PI * 2); cg.fill();
          }
        }
        return;
      }
      if (view.compare && view.visibleC.speed) {
        const c2 = sampleAt(view.compare.car, T);
        const f2 = chanNorm(CHANNELS[0], c2, view);
        if (f2 !== null) {
          cg.fillStyle = cssColor(view.colC);
          cg.beginPath(); cg.arc(X, H - PADY - f2 * (H - 2 * PADY), 3, 0, Math.PI * 2); cg.fill();
        }
      }
      if (view.visible.speed) {
        const c = sampleAt(view.primary.car, T);
        const f = chanNorm(CHANNELS[0], c, view);
        if (f !== null) {
          cg.fillStyle = view.compare ? cssColor(view.colP) : CHANNELS[0].color;
          cg.beginPath(); cg.arc(X, H - PADY - f * (H - 2 * PADY), 3.5, 0, Math.PI * 2); cg.fill();
        }
      }
    }
    function paintDelta(view, T, R) {
      const dgx = view.delta.getContext("2d");
      const DW = view.dw, DH = view.dh;
      dgx.setTransform(R, 0, 0, R, 0, 0);
      dgx.clearRect(0, 0, DW, DH);
      dgx.drawImage(view.deltaBase, 0, 0, DW, DH);
      const dx = chartX(view, T, DW);
      const rows = view.multi && !view.overlay, pair = pairOverlay(view);
      if (rows || pair) {
        const ref = view.primary;
        const t = Math.min(T, ref.lap?.lapDuration || ref.cum.t[ref.cum.t.length - 1]);
        const distance = distAtT(ref.cum, t);
        dgx.font = "bold 15px system-ui, sans-serif";
        dgx.textAlign = "right"; dgx.textBaseline = "middle";
        if (pair) {
          const gap = timeAtDist(view.laps[view.pairIndex].cum, distance) - t;
          dgx.fillStyle = cssColor(view.laneCols[view.pairIndex]);
          dgx.font = "bold 12px system-ui, sans-serif";
          dgx.fillText(Number.isFinite(gap) ? DataTelemetryModel.signed(gap, 2) + " s" : "—", DW - PADR, 8, 62);
        } else for (const { lane, y } of view.gapRows || []) {
          const gap = timeAtDist(view.laps[lane].cum, distance) - t;
          if (!Number.isFinite(gap)) continue;
          dgx.fillStyle = gap < -0.02 ? "#5be3ca" : gap > 0.02 ? "#ffbc68" : "#c6ccda";
          dgx.fillText(DataTelemetryModel.signed(gap, 2), DataTelemetryModel.chartLeft(view) - 6, y, 46);
        }
      }
      dgx.strokeStyle = "rgba(255,255,255,0.55)"; dgx.lineWidth = 1;
      dgx.beginPath(); dgx.moveTo(dx, rows ? 24 : pair ? 18 : 0); dgx.lineTo(dx, DH); dgx.stroke();
    }
    const POSE_HOLD = 2;   // s of forward play an onboard frame may reuse the last measured pose across a GPS gap
    function paintMap(view, T, R) {
      const mg = view.map.getContext("2d");
      const MW = view.mw, MH = view.mh;
      const mapRatio = view.mapRatio || R;
      mg.setTransform(mapRatio, 0, 0, mapRatio, 0, 0);
      mg.clearRect(0, 0, MW, MH);
      // Lane 0 is the primary: locate it once per frame and hand that fix to its dot.
      const lane0 = view.laps.length ? locAt(view, view.laps[0], T) : null;
      const onboard = view.onboard && view.laneVisible?.[0] !== false;
      const here = onboard && view.mapT && (view.laps[0] === view.primary ? lane0 : locAt(view, view.primary, T));
      const ahead = here && locAt(view, view.primary, Math.min(view.tMax, T + 0.6));
      // A GPS gap leaves no pose for a frame or two while the view stays onboard: hold the last measured one
      // rather than flash the full map and drop the zoomed bitmap (#12553 V2). Held only up to POSE_HOLD s of
      // forward play: a seek or a long outage shows the full map (the zoomed bitmap stays cached while onboard).
      let pose = null;
      const held = view.onboardPose;
      if (ahead) {
        const p0 = mapPoint(view, here), p1 = mapPoint(view, ahead);
        pose = view.onboardPose = { p0, ang: Math.atan2(p1[1] - p0[1], p1[0] - p0[0]), mapT: view.mapT, t: T };
      } else if (onboard && held && held.mapT === view.mapT && T >= held.t && T - held.t <= POSE_HOLD) pose = held;
      if (pose) {
        const p0 = pose.p0, ang = pose.ang;
        const ZOOM = 2.6;
        mg.save();
        mg.translate(MW / 2, MH / 2);
        mg.scale(ZOOM, ZOOM);
        mg.rotate(-ang - Math.PI / 2);     // heading -> up
        mg.translate(-p0[0], -p0[1]);
        mg.drawImage(onboardBase(view, ZOOM), 0, 0, MW, MH);
        // extra lanes first, reference last so it stays on top
        for (let i = view.laps.length - 1; i >= 0; i--)
          drawCarDot(mg, view, i, T, 1 / ZOOM, lane0);
        mg.restore();
      } else {
        if (!view.onboard) view.mapBaseOnboard = view.onboardPose = null;   // left onboard: free the zoomed bitmap
        mg.drawImage(view.mapBase, 0, 0, MW, MH);
        for (let i = view.laps.length - 1; i >= 0; i--)
          drawCarDot(mg, view, i, T, 1, lane0);
      }
    }
    function drawCarDot(g, view, lane, t, scale, lane0) {
      // locAt otherwise estimates a missing lane from the reference GPS.
      if (view.laneVisible?.[lane] === false || !(view.laps[lane].loc?.length > 1)) return;
      const best = lane === 0 ? lane0 : locAt(view, view.laps[lane], t);
      if (!best) return;
      const p = mapPoint(view, best);
      const color = cssColor(view.laneCols[lane]);
      if (lane === 0 && !view.onboard) {
        const ahead = locAt(view, view.primary, Math.min(view.tMax, t + 0.5));
        if (ahead) drawHeading(g, p, mapPoint(view, ahead), color);
      }
      TrackMaps.drawCarMarker(g, p[0], p[1], 5.5 * scale, color, lane === 0);
      if (view.laps.length > 2 && lane) {
        // A lane-specific rim segment stays visible even at coincident fixes.
        const arc = Math.PI * 2 / (pairOverlay(view) ? 1 : view.laps.length), angle = lane * arc;
        g.beginPath(); g.arc(p[0], p[1], 9 * scale, angle, angle + arc * 0.9);
        g.strokeStyle = color; g.lineWidth = 2.5 * scale; g.stroke();
      }
    }

    function drawHeading(g, point, ahead, color) {
      const dx = ahead[0] - point[0], dy = ahead[1] - point[1];
      if (Math.hypot(dx, dy) < 1) return;
      g.save();
      g.translate(point[0], point[1]);
      g.rotate(Math.atan2(dy, dx));
      g.beginPath();
      g.moveTo(7, -3.5); g.lineTo(13, 0); g.lineTo(7, 3.5); g.closePath();
      g.fillStyle = color;
      g.strokeStyle = "#0c1018";
      g.lineWidth = 1.5;
      g.fill(); g.stroke();
      g.restore();
    }

    function buildMapBase(view) {
      computeMapTransform(view);
      view.mapBaseOnboard = null;   // stale with the base: the next onboard frame re-renders it
      renderMap(view.mapBase.getContext("2d"), view.mw, view.mh, view);
    }
    // THE ONBOARD MAP'S OWN BASE (#10710 T9). The heading-up view draws the base under scale(zoom), so the map-res
    // bitmap came out zoom x upsampled and soft. This one is rendered at the onboard density (bounded like sizeMap's,
    // a larger budget for the zoom), built on the first onboard frame and dropped with the base or when the view leaves
    // onboard. No canvas factory (a test stub base): the plain base.
    const ONBOARD_PX = 8_000_000;
    function onboardBase(view, zoom) {
      if (view.mapBaseOnboard) return view.mapBaseOnboard;
      const doc = view.mapBase && view.mapBase.ownerDocument, W = view.mw, H = view.mh;
      const base = view.mapRatio || view.ratio || 1;
      const r = Math.min(base * zoom, Math.sqrt(ONBOARD_PX / (W * H)));
      if (!doc || typeof doc.createElement !== "function" || !(r > base)) return view.mapBase;
      const c = doc.createElement("canvas");
      c.width = Math.max(1, Math.round(W * r)); c.height = Math.max(1, Math.round(H * r));
      const g = c.getContext("2d");
      g.setTransform(r, 0, 0, r, 0, 0);
      renderMap(g, W, H, view);
      return (view.mapBaseOnboard = c);
    }

    // rebuild the cached static layers (chart traces + coloured track map + delta)
    function buildBases(view) {
      // Layout dims, never base.width: the offscreens allocate at layout x
      // ratio with a pre-transformed context, so the renderers keep speaking
      // layout px on a denser bitmap.
      buildTraceBase(view);
      if (view.map) buildMapBase(view);
      if (view.delta) renderDelta(view.deltaBase.getContext("2d"), view.dw, view.dh, view);
    }
    // A legend toggle changes only view.visible / visibleC, which only the traces read: the map and the delta
    // (measured from .cum, never from visibility) keep their bases and the onboard bitmap (#12553 V1).
    function buildTraceBase(view) {
      renderTraces(view.chartBase.getContext("2d"), view.cw, view.ch, view);
    }

    function sectorLines(g, X, sectors, top, bottom, dim) {
      g.strokeStyle = dim ? "rgba(255,255,255,0.18)" : "rgba(255,255,255,0.48)";
      g.lineWidth = 1; g.setLineDash([3, 3]);
      for (const t of sectors) {
        const x = X(t);
        g.beginPath(); g.moveTo(x, top); g.lineTo(x, bottom); g.stroke();
      }
      g.setLineDash([]);
    }

    function renderTraces(g, W, H, view) {
      g.clearRect(0, 0, W, H);
      const X = function (t) { return chartX(view, t, W); };
      const Y = function (f) { return H - PADY - f * (H - 2 * PADY); };
      g.font = "10px system-ui, sans-serif";
      // Group comparisons use colour and dash for the driver, and one
      // labelled band per channel so braking is distinct from throttle.
      const channels = view.multi && CHANNELS.filter(ch => view.visible[ch.id] && (ch.id !== "drs" || view.hasDrs !== false));
      const rows = view.multi && !view.overlay;
      const pair = pairOverlay(view);
      const bands = channels && (rows || !(channels.length === 1 && channels[0].id === "speed"));
      // an axis shows while either driver's line for its unit is visible
      function anyVis(id) { return !bands && (view.visible[id] || (view.compare && view.visibleC[id])); }
      if (anyVis("speed")) {
        const step = view.speedMax > 260 ? 100 : (view.speedMax > 130 ? 50 : 25);
        g.textAlign = "right"; g.textBaseline = "middle";
        for (let v = step; v <= view.speedMax; v += step) {
          const y = Y(v / view.speedMax);
          g.strokeStyle = pair ? "rgba(255,255,255,0.24)" : "rgba(255,255,255,0.09)"; g.lineWidth = 1;
          g.beginPath(); g.moveTo(PADL, y); g.lineTo(W - PADR, y); g.stroke();
          if (y < 17) continue;   // would collide with the km/h unit label
          g.fillStyle = pair ? "#dce3ef" : "rgba(57,208,255,0.8)";
          g.fillText(String(speedValue(v)), PADL - 5, y);
        }
        g.textAlign = "left"; g.textBaseline = "top";
        g.fillStyle = pair ? "#dce3ef" : "rgba(57,208,255,0.6)";
        g.fillText(speedUnit(), 2, 3);
      }
      if (anyVis("rpm")) {
        g.textAlign = "left"; g.textBaseline = "middle";
        g.fillStyle = "rgba(192,132,252,0.65)";
        [4000, 8000, 12000].forEach(function (v) {
          if (v > view.rpmMax) return;
          const y = Y(v / view.rpmMax);
          if (y < 26) return;   // keep clear of the unit labels
          g.fillText(Math.round(v / 1000) + "k", PADL + 4, y);
        });
        g.textBaseline = "top";
        g.fillText("rpm", 2, 15);
      }
      if (anyVis("gear")) {
        g.textAlign = "right"; g.textBaseline = "middle";
        g.fillStyle = "rgba(246,210,0,0.7)";
        [2, 4, 6, 8].forEach(function (gr) { g.fillText("G" + gr, W - 2, Y(gr / 8)); });
      }
      if (anyVis("throttle") || anyVis("brake")) {
        g.textAlign = "right"; g.textBaseline = "middle";
        g.fillStyle = "rgba(63,185,80,0.55)";
        [25, 50, 75].forEach(function (p) { g.fillText(p + "%", W - PADR - 22, Y(p / 100)); });
      }
      g.textAlign = "left"; g.font = "9px system-ui, sans-serif";
      // Use the chart margins for a shared ruler. The reference lap can
      // finish before the final rival, so S3 stops at its own finish.
      const ruler = rows && view.sectors ? 16 : 0;
      if (view.sectors) {
        g.textBaseline = "top";
        const bounds = [0, ...view.sectors, view.primary.lap?.lapDuration || view.tMax];
        sectorLines(g, X, view.sectors, rows ? 20 : PADY, rows ? H : H - PADY, !rows && !pair);
        if (rows) { g.font = "bold 13px system-ui, sans-serif"; g.textAlign = "center"; }
        g.fillStyle = rows || pair ? "#c6ccda" : "rgba(255,255,255,0.4)";
        for (let s = 0; s < 3; s++) {
          const width = X(bounds[s + 1]) - X(bounds[s]);
          if (width < 20) continue;
          const split = view.primary.lap?.["s" + (s + 1)];
          const duration = rows && width > 100 && Number.isFinite(split) && split > 0 ? " · " + split.toFixed(2) + "s" : "";
          const mid = X((bounds[s] + bounds[s + 1]) / 2);
          g.fillText("S" + (s + 1) + duration, rows ? mid : mid - 6, rows ? H - ruler : PADY + 1);
        }
      }
      function line(car, ch, color, width, project = Y) {
        g.beginPath();
        let started = false, prevY = 0;
        for (let i = 0; i < car.length; i++) {
          if (view.multi && i && car[i].t - car[i - 1].t > 1.5) started = false;
          const f = chanNorm(ch, car[i], view);
          if (f === null) { started = false; continue; }
          const x = X(car[i].t), y = project(f);
          if (!started) { g.moveTo(x, y); started = true; }
          else { if (ch.step) g.lineTo(x, prevY); g.lineTo(x, y); }
          prevY = y;
        }
        g.strokeStyle = color; g.lineWidth = width; g.lineJoin = "round"; g.stroke();
      }
      if (view.multi) {
        view.traceBands = [];
        if (!channels.length || !view.laps.some((_, i) => view.laneVisible?.[i] !== false)) {
          g.textAlign = "center"; g.textBaseline = "middle"; g.fillStyle = "#fff";
          g.fillText(channels.length ? "Select a driver" : "Select a channel", W / 2, H / 2);
          return;
        }
        const lanes = view.laps.map((_, i) => i).filter(i => view.laneVisible?.[i] !== false);
        const top = PADY + (view.sectors ? 12 : 0);
        const height = (H - top - PADY - 16 * (channels.length - 1)) / channels.length;
        g.textAlign = "right"; g.textBaseline = "middle";
        channels.forEach((channel, row) => {
          // The overlay DRS strip marks only open samples. A dedicated band
          // also shows recorded closed states, retaining gaps for missing data.
          const id = channel.id;
          const ch = id === "drs" ? { ...channel, hi: 1,
            get: c => c.drs == null ? null : Number(DataTelemetryModel.drsOpen(c.drs)) } : channel;
          if (rows) {
            // Fix the difference scale across all rivals, including hidden laps.
            const speed = id === "speed";
            let limit = 5;
            const steps = [];
            if (speed) {
              const ref = speedIntervals(view.primary.car);
              for (let i = 1; i < view.laps.length; i++) {
                steps[i] = differenceSteps(ref, view.laps[i].car);
                for (const { diff } of steps[i]) limit = Math.max(limit, Math.abs(diff));
              }
            }
            const inset = ruler ? 2 : PADY;
            const group = (H - inset - (ruler || PADY)) / channels.length;
            const start = inset + row * group;
            const h = (group - 18) / lanes.length;
            const ref = view.laneLabels?.[0] || dcode(view.primary.d);
            const unit = id === "speed" ? " · " + speedUnit() : id === "brake" || id === "throttle" ? " · %" : "";
            const size = h < 32 ? 12 : 16;
            const font = "bold " + size + "px system-ui, sans-serif";
            g.textAlign = "left"; g.font = font;
            g.fillStyle = ch.color;
            const compact = W < 465;
            const label = compact && speed ? speedUnit() : (id === "throttle" ? "THROTTLE" : ch.label) + unit;
            g.fillText(label, 5, start + 8, compact && speed ? 56 : 122);
            g.textAlign = "right"; g.fillStyle = "#dce3ef";
            const title = speed ? "Δ vs " + ref + (compact ? "" : " · ±" + limit) + " · + faster · " : "";
            g.fillText(title + (compact ? "Same time" : "Same lap time"), W - PADR, start + 8, W - (compact && speed ? 72 : 140));
            g.textAlign = "left";
            lanes.forEach((lane, pos) => {
              const edge = start + 18 + pos * h;
              const y = f => edge + 4 + (1 - f) * (h - 8);
              const color = cssColor(view.laneCols[lane]);
              view.traceBands.push({ ch, y, lane, font, limit, valueY: edge + h / 2 - (speed ? 7.5 : 0) });
              g.fillStyle = pos % 2 ? "rgba(255,255,255,0.025)" : "rgba(255,255,255,0.065)";
              g.fillRect(0, edge, W, h - 1);
              g.fillStyle = color;
              g.fillText(view.laneLabels?.[lane] || dcode(view.laps[lane].d), 3, edge + h / 2, 39);
              if (lane && speed) {
                g.fillStyle = "#717a8b";
                g.fillRect(X(0), y(0.5), X(view.tMax) - X(0), 1);
                g.beginPath();
                let lastEnd;
                for (const { start, end, diff } of steps[lane]) {
                  const level = y(0.5 + diff / (2 * limit));
                  if (lastEnd === start) g.lineTo(X(start), level);
                  else g.moveTo(X(start), level);
                  g.lineTo(X(end), level);
                  lastEnd = end;
                }
                g.strokeStyle = color; g.lineWidth = 2.4; g.lineJoin = "round"; g.stroke();
              } else line(view.laps[lane].car, ch, color, 2.4, y);
            });
            return;
          }
          const y = bands ? f => top + row * (height + 16) + (1 - f) * height : Y;
          view.traceBands.push({ ch, y });
          if (bands) {
            const label = id === "brake" ? "BRK" : id === "speed" ? speedUnit() : ch.label;
            const max = id === "speed" ? speedValue(view.speedMax) : id === "rpm" ? Math.round(view.rpmMax)
              : id === "gear" ? 8 : id === "drs" ? "ON" : "100%";
            g.fillStyle = ch.color;
            g.fillText(label, PADL - 4, y(0.5));
            g.fillStyle = "rgba(255,255,255,0.75)";
            g.fillText(String(max), PADL - 4, y(1));
            g.fillText(id === "drs" ? "OFF" : "0", PADL - 4, y(0));
            g.strokeStyle = "rgba(255,255,255,0.15)"; g.lineWidth = 1;
            g.beginPath(); g.moveTo(PADL, y(0.5)); g.lineTo(W - PADR, y(0.5)); g.stroke();
          }
          if (pair) {
            // A solid line painted last would obscure a matching rival lap.
            line(view.primary.car, ch, cssColor(view.laneCols[0]), 2.5, y);
            g.setLineDash(pairDash);
            line(view.laps[view.pairIndex].car, ch, cssColor(view.laneCols[view.pairIndex]), 2.5, y);
          } else {
            for (let i = view.laps.length - 1; i >= 0; i--) {
              if (view.laneVisible?.[i] === false) continue;
              g.setLineDash(i === 0 ? [] : i === 1 ? [5, 4] : extraPatterns[i - 2]);
              line(view.laps[i].car, ch, cssColor(view.laneCols[i]), i ? 1.5 : 2, y);
            }
          }
          g.setLineDash([]);
        });
        return;
      }
      if (view.compare) {
        g.setLineDash([5, 4]);
        g.globalAlpha = 0.5;
        for (let k = CHANNELS.length - 1; k >= 1; k--) {
          const ch = CHANNELS[k];
          if (!view.visibleC[ch.id]) continue;
          if (ch.id === "drs") {
            // nudge the compare DRS strip below the primary's so both read
            g.save(); g.translate(0, 5);
            line(view.compare.car, ch, ch.color, Math.max(1.2, ch.w - 0.4));
            g.restore();
          } else {
            line(view.compare.car, ch, ch.color, Math.max(1.2, ch.w - 0.4));
          }
        }
        g.globalAlpha = 1;
        if (view.visibleC.speed) line(view.compare.car, CHANNELS[0], cssColor(view.colC), 1.8);
        g.setLineDash([]);
      }
      for (let k = CHANNELS.length - 1; k >= 0; k--) {
        const ch = CHANNELS[k];
        if (!view.visible[ch.id]) continue;
        const col = (ch.id === "speed" && view.compare) ? cssColor(view.colP) : ch.color;
        line(view.primary.car, ch, col, ch.w);
      }
    }

    function deltaSamplesFor(view, lane) {
      const car = view.primary.car, out = [];
      let mn = 0, mx = 0;
      for (let i = 0; i < car.length; i++) {
        const t = car[i].t;
        const dP = distAtT(view.primary.cum, t);
        const dl = timeAtDist(lane.cum, dP) - t;
        out.push(dl);
        if (dl < mn) mn = dl; if (dl > mx) mx = dl;
      }
      return { d: out, mn: mn, mx: mx };
    }
    function renderDelta(g, W, H, view) {
      const pad = 6, car = view.primary.car;
      g.clearRect(0, 0, W, H);
      const others = view.laps.slice(1);
      const pair = pairOverlay(view);
      const series = others.map((lane, i) => pair && i + 1 !== view.pairIndex ? null : deltaSamplesFor(view, lane));
      let mn = 0, mx = 0;
      for (const s of series) {
        if (!s) continue;
        mn = Math.min(mn, s.mn); mx = Math.max(mx, s.mx);
      }
      const span = Math.max(0.15, mx - mn);
      const X = function (t) { return chartX(view, t, W); };
      if (view.multi && !view.overlay) {
        // Keep one symmetric scale for every rival, even when hiding the fastest lap.
        const limit = Math.max(0.15, -mn, mx);
        const visible = series.filter((_, i) => view.laneVisible?.[i + 1] !== false).length;
        const height = (H - 24) / Math.max(1, visible);
        const ref = view.laneLabels?.[0] || dcode(view.primary.d);
        view.gapRows = [];
        g.textBaseline = "middle"; g.textAlign = "left";
        g.font = "bold 15px system-ui, sans-serif"; g.fillStyle = "#dce3ef";
        const keyWidth = Math.min(175, W * 0.42);
        const title = "Gap to " + ref + " (s) · " + (W < 500 ? "Same est. distance" : "Equal estimated distance");
        g.fillText(title, 2, 12, W - keyWidth - 10);
        g.fillStyle = "#5be3ca"; g.fillText("− ahead", W - keyWidth, 12, keyWidth / 2 - 6);
        g.fillStyle = "#ffbc68"; g.fillText("+ behind", W - keyWidth / 2, 12, keyWidth / 2 - 3);
        series.forEach(({ d }, i) => {
          const lane = i + 1;
          if (view.laneVisible?.[lane] === false) return;
          const y = 24 + (view.gapRows.length + 0.5) * height;
          view.gapRows.push({ lane, y });
          g.fillStyle = cssColor(view.laneCols[lane]);
          g.fillText(view.laneLabels?.[lane] || dcode(others[i].d), 2, y, 39);
          for (let k = 1; k < d.length; k++) {
            if (!Number.isFinite(d[k - 1]) || !Number.isFinite(d[k])) continue;
            const gap = (d[k - 1] + d[k]) / 2;
            const left = Math.round(X(car[k - 1].t)), right = Math.round(X(car[k].t));
            g.fillStyle = gap < -0.02 ? "#5be3ca" : gap > 0.02 ? "#ffbc68" : "#858ea4";
            g.globalAlpha = 0.32 + 0.68 * Math.abs(gap) / limit;
            g.fillRect(left, y - height / 2 + 2, right - left, height - 4);
          }
          g.globalAlpha = 1;
        });
        if (view.sectors && visible) sectorLines(g, X, view.sectors, 24, H, false);
        return;
      }
      // The plot starts BELOW the title band: with every gap one way the zero
      // line sits at the top of the range, and it used to strike the title out.
      const top = pair ? 22 : 14;
      const Y = function (v) { return top + (mx - v) / span * (H - top - pad); };
      const y0 = Y(0);
      if (pair) {
        if (view.sectors) sectorLines(g, X, view.sectors, top, H - pad, false);
        g.font = "10px system-ui, sans-serif"; g.fillStyle = "#dce3ef";
        g.textAlign = "right"; g.textBaseline = "middle";
        g.fillText("0", PADL - 4, y0);
        for (const v of [mx, mn]) {
          if (Math.abs(Y(v) - y0) < 11) continue;
          g.fillText(DataTelemetryModel.signed(v, 2), PADL - 4, Y(v), PADL - 6);
          g.strokeStyle = "rgba(255,255,255,0.2)"; g.lineWidth = 1;
          g.beginPath(); g.moveTo(PADL, Y(v)); g.lineTo(W - PADR, Y(v)); g.stroke();
        }
      }
      // zero line
      g.strokeStyle = pair ? "#8994a5" : "rgba(255,255,255,0.25)"; g.lineWidth = 1;
      g.beginPath(); g.moveTo(PADL, y0); g.lineTo(W - PADR, y0); g.stroke();
      const fill = series.length === 1;
      series.forEach(function (ds, si) {
        if (!ds || view.laneVisible?.[si + 1] === false) return;
        const laneCol = cssColor(view.laneCols[si + 1]);
        if (fill && ds.d.every(function (d) { return isFinite(d); })) {
          g.beginPath(); g.moveTo(X(0), y0);
          for (let i = 0; i < car.length; i++) g.lineTo(X(car[i].t), Y(ds.d[i]));
          g.lineTo(X(view.tMax), y0); g.closePath();
          g.fillStyle = "rgba(63,185,80,0.18)"; g.fill();
        }
        g.beginPath();
        let started = false;
        for (let i = 0; i < car.length; i++) {
          if (!isFinite(ds.d[i])) { started = false; continue; }
          const x = X(car[i].t), y = Y(ds.d[i]);
          if (!started) { g.moveTo(x, y); started = true; } else g.lineTo(x, y);
        }
        if (si && !pair) g.setLineDash(extraPatterns[si - 1]);
        g.strokeStyle = laneCol; g.lineWidth = pair ? 2.25 : 1.5; g.lineJoin = "round"; g.stroke();
        if (si) g.setLineDash([]);
      });
      if (pair) {
        const code = i => view.laneLabels?.[i] || dcode(view.laps[i].d);
        g.textBaseline = "middle"; g.textAlign = "left"; g.font = "bold 12px system-ui, sans-serif";
        g.fillStyle = "#dce3ef";
        g.fillText(code(view.pairIndex) + " vs " + code(0) + " · Gap (s) · + behind", 4, 8, W - PADR - 70);
        return;
      }
      g.fillStyle = "rgba(255,255,255,0.45)"; g.font = "9px system-ui, sans-serif";
      g.textBaseline = "top";
      // ONE LABEL, NAMING THE PRIMARY, whether there is one compare lane or
      // five. `series` is view.laps.slice(1) and every lane's delta is measured
      // against view.primary — so the single-lane branch naming the COMPARE car
      // described the reference backwards, and a reader taking the axis at its
      // word read every sign the wrong way round.
      g.fillText("GAP TO " + dcode(view.primary.d) + " (s) · +behind", PADL + 2, 2);
    }

    // Fit all measured laps once, keeping the camera stable as drivers are hidden.
    function computeMapTransform(view) {
      const b = locBounds(view.laps?.length > 2 || !view.primary.loc?.length
        ? (view.laps || []).flatMap(lane => lane.loc || []) : view.primary.loc);
      const W = view.mw, H = view.mh, pad = 20;
      const fit = (x, y) => Math.min((W - 2 * pad) / x, (H - 2 * pad) / y);
      // In a wide Track View, turn a tall circuit sideways when that lets the
      // route use more of the frame. Project before drawing to keep the labels upright.
      const rotate = view.trackOnly && W > H && fit(b.spany, b.spanx) > fit(b.spanx, b.spany) * 1.15;
      const spanx = rotate ? b.spany : b.spanx, spany = rotate ? b.spanx : b.spany;
      const sc = fit(spanx, spany);
      view.mapT = { minx: b.minx, miny: b.miny, sc: sc, ox: (W - spanx * sc) / 2, oy: (H - spany * sc) / 2,
                    W: W, H: H, spanx: spanx, spany: spany, rotate };
    }
    function mapPoint(view, p) {
      const m = view.mapT;
      const x = p.x - m.minx, y = p.y - m.miny;
      return m.rotate ? [m.ox + y * m.sc, m.oy + x * m.sc]
        : [m.ox + x * m.sc, m.H - (m.oy + y * m.sc)];
    }

    // Would joining the last sample back to the first close a lap, or cut a chord
    // across the map? A fastest-lap window starts and ends at the line, so the two
    // ends sit within a few metres of each other; anything further apart is a
    // partial trace and must stay open rather than gain a fake straight.
    function closesLoop(view, loc) {
      if (!loc || loc.length < 8) return false;
      // Measured in TRACK units against the track's own span, not in canvas
      // pixels against the canvas height. The pixel scale is derived from the
      // bounds, so a pixel threshold moves whenever the bounds do — the same
      // physical gap passed in one session and failed in another, which is how a
      // fake closing straight appeared on one map and not the other.
      const dx = loc[0].x - loc[loc.length - 1].x, dy = loc[0].y - loc[loc.length - 1].y;
      const m = view.mapT;
      return Math.hypot(dx, dy) < Math.max(m.spanx, m.spany) * 0.18;
    }
    // One lap as a single path with breaks at missing fixes.
    function strokeLap(g, view, loc) {
      const limit = gapLimitMs(loc);
      let open = false;
      g.beginPath();
      for (let i = 0; i < loc.length; i++) {
        const p = mapPoint(view, loc[i]);
        if (!open || (i > 0 && isGap(loc, i, limit))) { g.moveTo(p[0], p[1]); open = true; }
        else g.lineTo(p[0], p[1]);
      }
      if (!(view.laps?.length > 2) && closesLoop(view, loc)) {
        // A GPS gap starts a new subpath: closePath would join the finish
        // back to the first fix AFTER that gap instead of the lap's start.
        const first = mapPoint(view, loc[0]);
        g.lineTo(first[0], first[1]);
      }
      g.stroke();
    }

    function drawMapLabel(g, point, text, ink, W, H) {
      const [x, y] = point, dx = x - W / 2, dy = y - H / 2;
      const length = Math.hypot(dx, dy) || 1;
      const half = text.length * 3 + 5;
      const lx = clamp(x + dx / length * 23, half + 2, W - half - 2);
      const ly = clamp(y + dy / length * 23, 10, H - 10);
      g.save();
      g.lineWidth = 1;
      g.strokeStyle = ink;
      g.beginPath(); g.moveTo(x, y); g.lineTo(lx, ly); g.stroke();
      g.fillStyle = "#101620";
      g.fillRect(lx - half, ly - 8, half * 2, 16);
      g.strokeRect(lx - half, ly - 8, half * 2, 16);
      g.fillStyle = "#ffffff";
      g.font = "700 10px system-ui, sans-serif";
      g.textBaseline = "middle"; g.textAlign = "center";
      g.fillText(text, lx, ly);
      g.restore();
    }

    // track map from x/y, coloured by speed (slow = blue, fast = red)
    function renderMap(g, W, H, view) {
      const loc = view.primary.loc || [], car = view.primary.car;
      g.clearRect(0, 0, W, H);
      const vMax = mapSpeedMax(car);
      const start = DataTelemetryModel.lapStartMs(view.primary.lap);
      const splits = Number.isFinite(start) && view.sectors ? view.sectors.map((t) => start + t * 1000) : [];
      const colors = TrackMaps.sectorColors();
      const sectorInk = view.mapMode === "sectors" && splits.length === 2 ? colors : null;
      // First sample at or after date (else the last). Segments walk forward, so
      // keep a cursor; the closing segment's loc[0] goes back and resets it.
      let speedIndex = 0, speedDate = -Infinity;
      function speedAtDate(date) {
        if (!car || !car.length) return null;
        if (!(date >= speedDate)) speedIndex = 0;
        speedDate = date;
        while (speedIndex < car.length - 1 && car[speedIndex].date < date) speedIndex++;
        return car[speedIndex].speed;
      }
      const ranges = view.mapOverlays?.[view.mapMode];
      const gearMode = view.mapMode === "gears";
      const carLimit = gearMode ? Math.min(gapLimitMs(car), 1500) : 0;
      let carIndex = 0;
      function gearAtDate(date) {
        if (!car?.length || date < car[0].date || date > car.at(-1).date) return;
        while (carIndex + 1 < car.length && car[carIndex + 1].date <= date) carIndex++;
        if (date !== car[carIndex].date && (carIndex + 1 === car.length || isGap(car, carIndex + 1, carLimit))) return;
        return car[carIndex].gear;
      }
      g.lineCap = "round"; g.lineJoin = "round";
      const multi = view.laps?.length > 2;
      const reference = loc.length > 1 && view.laneVisible?.[0] !== false;
      if (reference) {
        g.lineWidth = 9; g.strokeStyle = "#384254";
        strokeLap(g, view, loc);
        g.lineWidth = 7; g.strokeStyle = multi ? cssColor(view.laneCols[0]) : "#171f2c";
        strokeLap(g, view, loc);
      }
      if (multi) {
        // Interleave the strokes along the actual paths. Each driver owns
        // one slot of the same dash cycle, even on exactly identical laps.
        g.save();
        g.lineCap = "butt"; g.lineWidth = 6;
        const mapped = view.laps.filter((lane, i) => lane.loc?.length > 1 && view.laneVisible?.[i] !== false);
        const period = mapped.length * 6;
        for (let i = 1; i < view.laps.length; i++) {
          const fixes = view.laps[i].loc;
          if (view.laneVisible?.[i] === false || !(fixes?.length > 1)) continue;
          const length = 5.5 - (i - 1) * 0.5;
          const slot = mapped.indexOf(view.laps[i]);
          g.setLineDash(slot ? pairOverlay(view) ? pairDash : [length, period - length] : []);
          g.lineDashOffset = -slot * 6;
          g.strokeStyle = cssColor(view.laneCols[i]);
          strokeLap(g, view, fixes);
        }
        if (!mapped.length) {
          g.fillStyle = "#fff"; g.font = "12px system-ui, sans-serif"; g.textAlign = "center";
          g.fillText(view.laps.some((_, i) => view.laneVisible?.[i] !== false) ? "No GPS for visible laps" : "Select a driver", W / 2, H / 2);
        }
        g.restore();
      } else if (view.compare && view.compare.loc && view.compare.loc.length > 1) {
        g.save();
        if (ranges) g.globalAlpha = 0.35;
        g.lineWidth = 5;
        g.strokeStyle = cssColor(view.colC);
        strokeLap(g, view, view.compare.loc);
        g.restore();
      }
      if (!reference) return;
      g.lineWidth = 3.5;
      function segment(a, b, color) {
        g.strokeStyle = color;
        g.beginPath(); g.moveTo(a[0], a[1]); g.lineTo(b[0], b[1]); g.stroke();
      }
      const N = loc.length;
      const limit = gapLimitMs(loc);
      for (let i = 1; view.mapMode !== "drivers" && i <= N; i++) {
        const a = loc[i - 1], b2 = loc[i % N];
        if (i === N && (multi || !closesLoop(view, loc))) break;
        if (i < N && isGap(loc, i, limit)) continue;    // coverage gap: no invented straight
        const p0 = mapPoint(view, a), p1 = mapPoint(view, b2);
        if (ranges) {
          segment(p0, p1, "#b8c2d1");
          const a = view.mapFractions[i - 1], b = i < N ? view.mapFractions[i] : 1;
          if (!(b > a)) continue;
          const at = (f) => [p0[0] + (p1[0] - p0[0]) * f, p0[1] + (p1[1] - p0[1]) * f];
          for (const range of ranges) {
            const from = Math.max(a, range.from), to = Math.min(b, range.to);
            if (to > from) segment(at((from - a) / (b - a)), at((to - a) / (b - a)), range.color);
            if (range.to > 1 && a < range.to - 1) segment(p0, at((Math.min(b, range.to - 1) - a) / (b - a)), range.color);
          }
        } else if (sectorInk) {
          let from = p0, sector = a.date < splits[0] ? 0 : a.date < splits[1] ? 1 : 2;
          while (sector < 2 && splits[sector] < b2.date) {
            const f = (splits[sector] - a.date) / (b2.date - a.date);
            const split = [p0[0] + (p1[0] - p0[0]) * f, p0[1] + (p1[1] - p0[1]) * f];
            segment(from, split, sectorInk[sector]);
            from = split;
            sector++;
          }
          segment(from, p1, sectorInk[sector]);
        } else if (gearMode) {
          const gear = i < N ? gearAtDate((a.date + b2.date) / 2) : null;
          segment(p0, p1, mapGearColor(gear) || "#999");
        } else {
          const speed = speedAtDate(b2.date);
          const ink = Number.isFinite(speed) && vMax > 0 ? mapSpeedColor(clamp(speed / vMax, 0, 1)) : "#999";
          segment(p0, p1, ink);
        }
      }
      if (loc[0]?.date === start && loc.length > 1 && !isGap(loc, 1, limit)) {
        const p0 = mapPoint(view, loc[0]), p1 = mapPoint(view, loc[1]);
        TrackMaps.drawStartFinish(g, p0[0], p0[1], p1[0], p1[1], 2);
        drawMapLabel(g, p0, "S/F", "#abb9ce", W, H);
      }
      // sector-boundary ticks
      if (splits.length) {
        splits.forEach(function (date, idx) {
          const lp = locationAtDate(loc, date);
          if (!lp) return;
          const p = mapPoint(view, lp);
          g.fillStyle = colors[idx + 1];
          g.strokeStyle = "#0c1018"; g.lineWidth = 1;
          g.beginPath(); g.arc(p[0], p[1], 3.5, 0, Math.PI * 2); g.fill(); g.stroke();
          drawMapLabel(g, p, "S" + (idx + 2), colors[idx + 1], W, H);
        });
      }
    }

    return { buildBases, buildMapBase, buildTraceBase, paintFrame };
  }

  return { create };
})();
Object.freeze(DataTelemetryRender);
