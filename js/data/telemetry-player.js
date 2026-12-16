/* Apex 26 — telemetry transport, scrub interaction, playback, gauges and accessible summary. */
const DataTelemetryPlayer = (function () {
  "use strict";

  function create({ el, cssColor }, renderer) {
    const { clamp, laneRole, summaryTime, signed, summaryValue, dcode, drsOpen, sampleAt,
            PADL, PADR, distAtT, timeAtDist, speedUnit, speedValue, speedText } = DataTelemetryModel;

    // Unchanged feed samples must not replace text nodes every frame: those
    // mutations also make AriaState rescan the containing Data Hub controls.
    const setText = (node, value) => { const text = String(value); if (node.textContent !== text) node.textContent = text; };

    function paintFrame(view) {
      (view.rateButtons || []).forEach(({ button, rate }) => {
        const selected = String(rate === view.rate);
        if (button.getAttribute("aria-pressed") !== selected) {
          button.classList.toggle("active", rate === view.rate);
          button.setAttribute("aria-pressed", selected);
        }
      });
      const replayOpen = view.replay && view.replay.element && !view.replay.element.hidden;
      if (view.replay) view.replay.draw();
      if (!replayOpen) {
        renderer.paintFrame(view);
        updateGauges(view);
      }
      if (view.seek) {
        view.seek.value = String(view.cursorT || 0);
        setText(view.seekTime, summaryTime(view.cursorT || 0));
      }
    }

    // Track View skips the hidden chart and delta paints (renderer.paintFrame),
    // so the way back repaints them once even while playback is paused.
    function toggleTrack(view) {
      view.toggleTrack();
      if (!view.trackOnly) paintFrame(view);
    }

    function updateTextSummary(view) {
      if (!view || !view.a11ySummary) return;
      const code = t => dcode(t.d) + (view._dup ? DataTabUtils.sessionSuffix(view._dup, t.d.num, t.sessionLabel) : "");
      const selected = view.laps.map(function (t, i) {
        return code(t) + " (" + laneRole(i).toLowerCase() + ")";
      }).join(", ");
      const bits = ["Selected drivers: " + (selected || "none") + ".",
        "Time " + summaryTime(view.cursorT) + "."];
      view.laps.forEach(function (lane, i) {
        // The full text is useful to assistive technology and also gives the
        // parent CSS a stable, concise diagnostic line without putting dynamic
        // values into the canvas bitmap.
        const c = sampleAt(lane.car, view.cursorT === null ? 0 : view.cursorT);
        if (!c) {
          bits.push(code(lane) + ": no current sample.");
          return;
        }
        bits.push(code(lane) + " " + laneRole(i).toLowerCase() + ": " +
          "speed " + speedText(c.speed) + ", gear " +
          (typeof c.gear === "number" && isFinite(c.gear) ? (c.gear ? "G" + c.gear : "N") : "—") +
          ", throttle " + summaryValue(c.throttle, "%") + ", brake " + summaryValue(c.brake, "%") +
          ", rpm " + summaryValue(c.rpm, "") +
          (view.hasDrs === false ? "" : ", DRS " + (c.drs == null ? "—" : (drsOpen(c.drs) ? "open" : "closed"))) + ".");
      });
      if (view.laps.length > 2) bits.push("Additional drivers have speed and gap traces only.");
      view.a11ySummary.textContent = bits.join(" ");
    }

    function buildTransport(view) {
      const bar = el("div", "dh-transport");
      const play = el("button", "dh-tbtn dh-tplay", "▶ PLAY");
      play.type = "button";
      play.addEventListener("click", function () { if (view.playing) pauseAnim(view); else playAnim(view); });
      view.playBtn = play;
      const restart = el("button", "dh-tbtn dh-trestart", "⏮");
      restart.type = "button"; restart.title = "Restart lap";
      restart.addEventListener("click", function () { view.cursorT = 0; view._last = 0; paintFrame(view); if (view.updateSummary) view.updateSummary(); });
      bar.appendChild(play); bar.appendChild(restart);

      const rates = el("div", "dh-trates");
      view.rateButtons = [];
      [1, 2, 4].forEach(function (r) {
        const b = el("button", "dh-ratebtn" + (r === view.rate ? " active" : ""), r + "×");
        b.type = "button";
        view.rateButtons.push({ button: b, rate: r });
        b.addEventListener("click", function () {
          view.rate = r;
          const bs = rates.querySelectorAll(".dh-ratebtn");
          for (let i = 0; i < bs.length; i++) bs[i].classList.toggle("active", bs[i] === b);
          paintFrame(view);
        });
        rates.appendChild(b);
      });
      bar.appendChild(rates);

      const hasLocations = view.primary.loc && view.primary.loc.length > 8;
      if (hasLocations) {
        const ob = el("button", "dh-tbtn dh-onboard", "ONBOARD");
        ob.type = "button";
        ob.title = "Rotate the map so the car always points up";
        ob.addEventListener("click", function () {
          view.onboard = !view.onboard;
          ob.classList.toggle("dh-tplaying", view.onboard);
          paintFrame(view);
        });
        bar.appendChild(ob);
      }
      if (hasLocations && !view.replay) {
        const focus = el("button", "dh-tbtn", "TRACK VIEW");
        focus.setAttribute("data-track-toggle", "");
        focus.type = "button"; focus.setAttribute("aria-pressed", "false");
        focus.addEventListener("click", function () {
          toggleTrack(view);
          Dom.paintPressed(focus, view.trackOnly);
          focus.textContent = view.trackOnly ? "CHARTS & TRACK" : "TRACK VIEW";
        });
        bar.appendChild(focus);
        const scrub = el("label");
        scrub.setAttribute("data-track-seek", "");
        scrub.appendChild(el("span", null, "Lap position"));
        const seek = el("input"); seek.type = "range"; seek.min = "0";
        seek.max = String(view.tMax); seek.step = "0.1"; seek.value = "0";
        seek.setAttribute("aria-label", "Track playback time");
        seek.addEventListener("input", function () {
          pauseAnim(view); view.cursorT = clamp(Number(seek.value), 0, view.tMax);
          view._last = 0; paintFrame(view); updateTextSummary(view);
        });
        view.seek = seek; view.seekTime = el("span", null, summaryTime(0));
        view.seekTime.setAttribute("data-track-time", "");
        scrub.appendChild(seek); scrub.appendChild(view.seekTime); bar.appendChild(scrub);
      }

      bar.appendChild(el("span", "dh-thint", "drag chart to scrub"));
      return bar;
    }

    function buildBrakingDuel(view) {
      const panel = el("details"), range = el("div");
      panel.setAttribute("data-braking-duel", "");
      panel.appendChild(el("summary", null, "BRAKING ZONE DUEL"));
      panel.appendChild(range);
      const inputs = ["Zone start", "Zone end"].map(function (label, i) {
        const wrap = el("label"), input = el("input", "dh-pick-select");
        input.type = "number"; input.min = "0"; input.step = "1"; input.inputMode = "numeric";
        input.value = i ? "300" : "0"; input.setAttribute("aria-label", label + " (metres)");
        wrap.appendChild(el("span", null, label + " (m)")); wrap.appendChild(input); range.appendChild(wrap);
        return input;
      });
      const result = el("div"); result.setAttribute("role", "status"); panel.appendChild(result);
      panel.appendChild(el("small", null, "Select a marker to seek by estimated distance from the start line. Brake 10% → 20% and throttle recovery 70% → 90% require two consecutive samples. A dash means no marker was detected."));
      const same = view.primary.d.num === view.compare.d.num;
      const names = [view.primary, view.compare].map(lane => dcode(lane.d) + (same && lane.sessionLabel ? " " + lane.sessionLabel : ""));
      // A cleared number field (or an incomplete number) is empty, distinct from a start at 0 m.
      const metres = (input) => input.value === "" ? NaN : Number(input.value);
      function refresh() {
        while (result.firstChild) result.removeChild(result.firstChild);
        const analysis = DataTelemetryModel.brakingDuel(view.primary, view.compare, metres(inputs[0]), metres(inputs[1]));
        if (!analysis.available) { result.appendChild(el("p", null, analysis.reason)); return; }
        const change = +analysis.change.toFixed(3);
        const gain = change === 0 ? "No change to 0.001 s" : names[1] + (change < 0 ? " gained " : " lost ") + Math.abs(change).toFixed(3) + " s vs " + names[0];
        result.appendChild(el("strong", null, gain));
        result.appendChild(el("p", null, names[1] + " gap (+ behind) · Entry " + signed(analysis.deltaBefore, 3) + " s · Exit " + signed(analysis.deltaAfter, 3) + " s"));
        const table = el("table"), head = el("thead"), header = el("tr"), body = el("tbody");
        table.setAttribute("aria-label", "Braking zone markers");
        for (const label of ["Marker", ...names]) header.appendChild(el("th", null, label));
        head.appendChild(header); table.appendChild(head); table.appendChild(body); result.appendChild(table);
        for (const [key, label] of [["brake", "Brake onset"], ["minSpeed", "Minimum speed"], ["throttle", "Throttle recovery"]]) {
          const row = el("tr"); row.appendChild(el("th", null, label)); body.appendChild(row);
          analysis.lanes.forEach(function (lane, i) {
            const cell = el("td"), metric = lane[key]; row.appendChild(cell);
            if (!metric) { cell.textContent = "—"; return; }
            const value = Math.round(metric.distance) + " m" + (metric.value === undefined ? "" : " · " + speedText(metric.value));
            const button = el("button", "dh-tbtn", value); button.type = "button";
            button.setAttribute("aria-label", "Seek to " + names[i] + " " + label + " at " + value);
            button.addEventListener("click", function () {
              pauseAnim(view);
              // The shared chart/map cursor is the primary lane's clock.
              view.cursorT = timeAtDist(view.primary.cum, metric.distance); view._last = 0; paintFrame(view);
              if (view.updateSummary) view.updateSummary();
              view.chart?.scrollIntoView?.({ block: "nearest" });
            });
            cell.appendChild(button);
          });
        }
      }
      inputs.forEach(function (input) { input.addEventListener("change", refresh); }); refresh(); return panel;
    }
    function setPlayLabel(view) {
      if (!view.playBtn) return;
      view.playBtn.textContent = view.playing ? "⏸ PAUSE" : "▶ PLAY";
      view.playBtn.classList.toggle("dh-tplaying", view.playing);
    }

    function buildGauges(view) {
      const card = el("div", "dh-dash");
      const cmp = view.compare;
      function valCell(cls, label) {
        const w = el("div", "dh-gcell " + cls);
        w.appendChild(el("div", "dh-glabel", label));
        if (!cmp) {
          const v = el("div", "dh-gval", "—"); w.appendChild(v);
          card.appendChild(w); return [v];
        }
        const row = el("div", "dh-gvalrow");
        const v1 = el("span", "dh-gval", "—"); v1.style.color = cssColor(view.colP);
        const v2 = el("span", "dh-gval dh-gval2", "—"); v2.style.color = cssColor(view.colC);
        row.appendChild(v1); row.appendChild(v2);
        w.appendChild(row); card.appendChild(w); return [v1, v2];
      }
      function barCell(cls, label, color) {
        const w = el("div", "dh-gcell " + cls);
        w.appendChild(el("div", "dh-glabel", label));
        const out = [];
        const track = el("div", "dh-gbar");
        const fill = el("div", "dh-gfill"); fill.style.background = color; fill.style.transform = "scaleX(0)";
        track.appendChild(fill); w.appendChild(track); out.push(fill);
        if (cmp) {
          const track2 = el("div", "dh-gbar dh-gbar2");
          const fill2 = el("div", "dh-gfill dh-gfill2"); fill2.style.background = color; fill2.style.transform = "scaleX(0)";
          track2.appendChild(fill2); w.appendChild(track2); out.push(fill2);
        }
        card.appendChild(w); return out;
      }
      const g = {};
      g.speed = valCell("dh-gspeed", "SPEED " + speedUnit());
      g.gear = valCell("dh-ggear", "GEAR");
      g.thr = barCell("dh-gthr", "THROTTLE", "#3fb950");
      g.brk = barCell("dh-gbrk", "BRAKE", "#ff4d4d");
      g.rpm = barCell("dh-grpm", "RPM", "#c084fc");
      if (view.hasDrs !== false) {
        const drsCell = el("div", "dh-gcell dh-gdrscell");
        drsCell.appendChild(el("div", "dh-glabel", "DRS"));
        g.drs = [el("div", "dh-gdrs-pill", "—")];
        drsCell.appendChild(g.drs[0]);
        if (cmp) {
          const p2 = el("div", "dh-gdrs-pill dh-gdrs2", "—");
          drsCell.appendChild(p2); g.drs.push(p2);
        }
        card.appendChild(drsCell);
      }
      if (cmp) {
        const dcell = el("div", "dh-gcell dh-gdeltacell");
        dcell.appendChild(el("div", "dh-glabel", "Δ " + dcode(view.compare.d)));
        g.delta = el("div", "dh-gval dh-gdelta", "—");
        dcell.appendChild(g.delta); card.appendChild(dcell);
      }
      if (view.multi) {
        const board = el("div", "dh-laneboard");
        g.board = [];
        view.laps.forEach(function (t, i) {
          const row = el("div", "dh-laneboard-row");
          const dot = el("span", "dh-legend-dot dh-mapdot"); dot.style.background = cssColor(view.laneCols[i]);
          row.appendChild(dot);
          const badge = DataTabUtils.sessionSuffix(view._dup, t.d.num, t.sessionLabel);
          row.appendChild(el("span", "dh-laneboard-code", dcode(t.d) + badge));
          const spd = el("span", "dh-laneboard-spd", "—");
          const dl = el("span", "dh-laneboard-dl", i === 0 ? "REF" : "—");
          row.appendChild(spd); row.appendChild(dl);
          board.appendChild(row);
          g.board.push({ spd: spd, dl: dl, ref: i === 0 });
        });
        card.appendChild(board);
      }
      view.g = g;
      return card;
    }
    // Gauge fills are transform-only: a width write is a layout every frame while playing or scrubbing.
    function setScale(el, f) { const v = "scaleX(" + f + ")"; if (el.style.transform !== v) el.style.transform = v; }
    function updateGauges(view) {
      const g = view.g; if (!g) return;
      const t = view.cursorT === null ? 0 : view.cursorT;
      const cars = [sampleAt(view.primary.car, t),
                    view.compare ? sampleAt(view.compare.car, t) : null];
      if (!cars[0]) return;
      for (let i = 0; i < g.speed.length; i++) {
        const c = cars[i]; if (!c) continue;
        setText(g.speed[i], speedValue(c.speed));
        setText(g.gear[i], (c.gear == null) ? "—" : (c.gear ? "G" + c.gear : "N"));
        setScale(g.thr[i], (c.throttle === null ? 0 : clamp(c.throttle, 0, 100)) / 100);
        setScale(g.brk[i], (c.brake === null ? 0 : clamp(c.brake, 0, 100)) / 100);
        setScale(g.rpm[i], (c.rpm === null ? 0 : clamp(c.rpm / view.rpmMax * 100, 0, 100)) / 100);
        if (g.drs) {
          const open = c.drs != null && drsOpen(c.drs);
          setText(g.drs[i], open ? "OPEN" : "—");
          g.drs[i].classList.toggle("dh-on", open);
        }
      }
      // Once the reference finishes, its distance and gap clock must stop together.
      const refT = Math.min(t, view.primary.lap && view.primary.lap.lapDuration || view.primary.cum.t[view.primary.cum.t.length - 1]);
      if (g.delta && view.compare) {
        const dP = distAtT(view.primary.cum, refT);
        const delta = timeAtDist(view.compare.cum, dP) - refT;   // >0: compare is behind
        setText(g.delta, isFinite(delta) ? signed(delta, 2) + "s" : "—");
        g.delta.classList.toggle("dh-pos", delta > 0.02);
        g.delta.classList.toggle("dh-neg", delta < -0.02);
      }
      // Live speed and gap to the reference for every lane.
      if (g.board) {
        const dRef = distAtT(view.primary.cum, refT);
        view.laps.forEach(function (lane, i) {
          const cell = g.board[i]; if (!cell) return;
          const cc = sampleAt(lane.car, t);
          setText(cell.spd, cc ? speedValue(cc.speed) : "—");
          if (cell.ref) return;
          const dl = timeAtDist(lane.cum, dRef) - refT;   // >0: this lane is behind the ref
          setText(cell.dl, isFinite(dl) ? signed(dl, 2) : "—");
          cell.dl.classList.toggle("dh-pos", dl > 0.02);
          cell.dl.classList.toggle("dh-neg", dl < -0.02);
        });
      }
    }

    // drag the trace chart to scrub (pauses playback)
    function attachScrub(canvas, view) {
      let srect = null;   // measured once per drag: the canvas is pointer-captured, it cannot move mid-gesture
      function at(ev) {
        const r = srect || (window.CssZoom && CssZoom.viewportRect(canvas)) || canvas.getBoundingClientRect();
        // map into bitmap px, then invert the plot-area (axis gutter) transform
        // view.cw, NOT canvas.width: the buffer is layout x ratio now, while
        // PADL/PADR and chartX speak layout px. Chart and delta share one width.
        const bx = (ev.clientX - r.left) / (r.width || 1) * view.cw;
        view.cursorT = clamp((bx - PADL) / ((view.cw - PADL - PADR) || 1), 0, 1) * view.tMax;
        paintFrame(view);
      }
      /* ONE POINTER OWNS THE SCRUB, AND IT HAS TO SURVIVE A CANCEL.
         `ev.buttons` is the mouse's question — a touch drag reports 1 while down,
         which worked, but nothing here released the capture or noticed the drag
         being taken away. On iPadOS the hub's own scroller claims a vertical drag
         over the chart and Safari answers with `pointercancel` and no
         `pointerup`, so the scrub died mid-gesture and the panel scrolled
         instead. `touch-action: none` on the canvas (css/data.css) is what
         actually stops that claim — setPointerCapture never did — and tracking
         the pointerId is what keeps a second finger from yanking the cursor. */
      let pid = null;
      canvas.addEventListener("pointerdown", function (ev) {
        if (pid !== null) return;
        pid = ev.pointerId;
        pauseAnim(view);
        try { canvas.setPointerCapture && canvas.setPointerCapture(pid); } catch (e) {}
        srect = (window.CssZoom && CssZoom.viewportRect(canvas)) || canvas.getBoundingClientRect();
        at(ev);
      });
      canvas.addEventListener("pointermove", function (ev) {
        if (ev.pointerId !== pid) return;
        at(ev);
      });
      function endScrub(ev) {
        if (pid === null || (ev && ev.pointerId !== pid)) return;
        try { canvas.releasePointerCapture && canvas.releasePointerCapture(pid); } catch (e) {}
        pid = null; srect = null;
        if (view.updateSummary) view.updateSummary();
      }
      canvas.addEventListener("pointerup", endScrub);
      canvas.addEventListener("pointercancel", endScrub);
      canvas.addEventListener("lostpointercapture", endScrub);
    }

    function playAnim(view) {
      if (view.playing) return;
      if (view.cursorT === null || view.cursorT >= view.tMax) view.cursorT = 0;
      view.playing = true; view._last = 0; setPlayLabel(view);
      // A hidden tab may stop running callbacks entirely. Reset the clock on
      // visibility changes so the first visible frame cannot count that gap.
      view._resetPlaybackClock = () => { view._last = 0; };
      document.addEventListener("visibilitychange", view._resetPlaybackClock);
      view._raf = requestAnimationFrame(function step(ts) {
        if (!view.playing) return;
        if (!document.hidden) {
          const dt = view._last ? Math.max(0, (ts - view._last) / 1000) : 0;
          view._last = ts;
          let nt = (view.cursorT || 0) + dt * view.rate;
          if (nt >= view.tMax) nt = 0;        // loop the lap
          view.cursorT = nt;
          paintFrame(view);
        }
        view._raf = requestAnimationFrame(step);
      });
    }
    function pauseAnim(view) {
      if (!view.playing) return;
      view.playing = false;
      document.removeEventListener("visibilitychange", view._resetPlaybackClock);
      view._resetPlaybackClock = null;
      if (view._raf) { cancelAnimationFrame(view._raf); view._raf = 0; }
      setPlayLabel(view);
      if (view.updateSummary) view.updateSummary();
    }

    return { buildTransport, buildBrakingDuel, buildGauges, attachScrub, playAnim, pauseAnim, paintFrame, toggleTrack, updateTextSummary };
  }

  return { create };
})();
Object.freeze(DataTelemetryPlayer);
