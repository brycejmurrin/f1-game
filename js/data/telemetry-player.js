/* Apex 26 — telemetry transport, scrub interaction, playback, gauges and accessible summary. */
const DataTelemetryPlayer = (function () {
  "use strict";

  // Longest wall-clock step one playback frame may advance, in seconds: a slow
  // 5 fps device still plays in real time, a stall advances at most this much.
  const MAX_STEP = 0.25;

  function create({ el, cssColor }, renderer) {
    const { clamp, laneRole, summaryTime, signed, summaryValue, dcode, drsOpen, sampleAt, rowSample,
            chartLeft, PADR, distAtT, timeAtDist, speedUnit, speedValue, speedText } = DataTelemetryModel;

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
      if (view.chartRate && view.chartRate.value !== String(view.rate)) view.chartRate.value = String(view.rate);
      const replayOpen = view.replay && view.replay.element && !view.replay.element.hidden;
      if (view.replay) view.replay.draw();
      if (!replayOpen) {
        if (view.chartTime) {
          setText(view.chartTime, summaryTime(view.cursorT));
          const sector = sectorAtCursor(view);
          if (sector && view.chartTime.getAttribute("data-sector") !== sector) view.chartTime.setAttribute("data-sector", sector);
          if (!sector && view.chartTime.hasAttribute("data-sector")) view.chartTime.removeAttribute("data-sector");
        }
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

    function sectorAtCursor(view) {
      if (!view.multi || !view.sectors) return "";
      const t = view.cursorT ?? 0;
      const end = view.primary.lap?.lapDuration || view.primary.car.at(-1)?.t;
      return t > end ? "" : t < view.sectors[0] ? "S1" : t < view.sectors[1] ? "S2" : "S3";
    }

    function updateTextSummary(view) {
      if (!view || !view.a11ySummary) return;
      const code = t => dcode(t.d) + (view._dup ? DataTabUtils.sessionSuffix(view._dup, t.d.num, t.sessionLabel) : "");
      const selected = view.laps.map(function (t, i) {
        return code(t) + " (" + laneRole(i, view.pairIndex).toLowerCase() + ")";
      }).join(", ");
      const bits = ["Selected drivers: " + (selected || "none") + ".",
        "Time " + summaryTime(view.cursorT) + "."];
      const sector = sectorAtCursor(view);
      if (sector) bits.push("Reference sector " + sector + ".");
      view.laps.forEach(function (lane, i) {
        // The full text is useful to assistive technology and also gives the
        // parent CSS a stable, concise diagnostic line without putting dynamic
        // values into the canvas bitmap.
        const c = (view.multi ? rowSample : sampleAt)(lane.car, view.cursorT ?? 0);
        if (!c) {
          bits.push(code(lane) + ": no current sample.");
          return;
        }
        bits.push(code(lane) + " " + laneRole(i, view.pairIndex).toLowerCase() + ": " +
          "speed " + speedText(c.speed) + ", gear " +
          (typeof c.gear === "number" && isFinite(c.gear) ? (c.gear ? "G" + c.gear : "N") : "—") +
          ", throttle " + summaryValue(c.throttle, "%") + ", brake " + summaryValue(c.brake, "%") +
          ", rpm " + summaryValue(c.rpm, "") +
          (view.hasDrs === false ? "" : ", DRS " + (c.drs == null ? "—" : (drsOpen(c.drs) ? "open" : "closed"))) + ".");
      });
      if (view.multi) {
        const shown = view.laps.filter((_, i) => view.laneVisible[i]).map(code);
        bits.push("Charts and map: " + shown.join(", ") + ". Braking Zone Duel: " +
          code(view.primary) + " vs " + code(view.laps[view.pairIndex || 1]) + ".");
      }
      view.a11ySummary.textContent = bits.join(" ");
    }

    function buildTransport(view) {
      const bar = el("div", "dh-transport");
      const play = el("button", "dh-tbtn dh-tplay", "▶ PLAY");
      play.type = "button";
      play.addEventListener("click", function () { if (view.playing) pauseAnim(view); else playAnim(view); });
      view.playBtn = play;
      const restart = el("button", "dh-tbtn dh-trestart", "⏮");
      restart.type = "button"; restart.title = "Restart lap"; restart.setAttribute("aria-label", restart.title);
      restart.addEventListener("click", function () { view.cursorT = 0; view._last = 0; paintFrame(view); if (view.updateSummary) view.updateSummary(); });
      bar.append(play, restart, chartSeek(view));

      const rates = el("div", "dh-trates");
      rates.setAttribute("role", "group"); rates.setAttribute("aria-label", "Playback speed");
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
      if (view.multi) {
        // Compact charts share this rate with the full-size buttons and Replay.
        const select = el("select", "dh-pick-select");
        select.setAttribute("data-chart-rate", "");
        select.setAttribute("aria-label", "Chart playback speed");
        for (const { rate } of view.rateButtons) {
          const option = el("option", null, rate + "×");
          option.value = String(rate);
          select.appendChild(option);
        }
        select.value = String(view.rate);
        select.addEventListener("change", () => { view.rate = +select.value; paintFrame(view); });
        view.chartRate = select;
        bar.appendChild(select);
      }

      const hasLocations = view.primary.loc && view.primary.loc.length > 8;
      if (hasLocations) {
        const ob = el("button", "dh-tbtn dh-onboard", "ONBOARD");
        ob.type = "button";
        ob.setAttribute("aria-pressed", "false");
        ob.title = "Rotate the map so the car always points up";
        ob.addEventListener("click", function () {
          view.onboard = !view.onboard;
          Dom.paintPressed(ob, view.onboard);
          ob.classList.toggle("dh-tplaying", view.onboard);
          paintFrame(view);
        });
        if (view.replay) view.onboardButton = ob;
        else bar.appendChild(ob);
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

      return bar;
    }

    function buildBrakingDuel(view) {
      const panel = el("details"), range = el("div");
      panel.setAttribute("data-braking-duel", "");
      const title = el("summary", null, "BRAKING ZONE DUEL");
      panel.appendChild(title);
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
      // A cleared number field (or an incomplete number) is empty, distinct from a start at 0 m.
      const metres = (input) => input.value === "" ? NaN : Number(input.value);
      function refresh() {
        while (result.firstChild) result.removeChild(result.firstChild);
        const rival = view.pairIndex ? view.laps[view.pairIndex] : view.compare;
        const same = view.primary.d.num === rival.d.num;
        const names = [view.primary, rival].map(lane => dcode(lane.d) + (same && lane.sessionLabel ? " " + lane.sessionLabel : ""));
        if (view.multi) title.textContent = "BRAKING ZONE DUEL · " + names.join(" vs ");
        const analysis = DataTelemetryModel.brakingDuel(view.primary, rival, metres(inputs[0]), metres(inputs[1]));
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
      view.refreshDuel = refresh;
      inputs.forEach(function (input) { input.addEventListener("change", refresh); });
      refresh();
      return panel;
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
        const v1 = el("span", "dh-gval", "—");
        v1.style.setProperty("--lane-color", cssColor(view.colP));
        const v2 = el("span", "dh-gval dh-gval2", "—");
        v2.style.setProperty("--lane-color", cssColor(view.colC));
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
      if (view.multi) {
        const board = el("div", "dh-laneboard");
        board.appendChild(el("small", "dh-glabel", speedUnit() + " · GEAR · GAP (s)"));
        board.appendChild(el("small", "dh-glabel", "THR % · BRK % · RPM"));
        g.board = view.laps.map(function (lane, i) {
          const row = el("div", "dh-laneboard-row"), top = el("div"), inputs = el("div");
          const badge = DataTabUtils.sessionSuffix(view._dup, lane.d.num, lane.sessionLabel);
          const code = el("span", "dh-laneboard-code", dcode(lane.d) + badge);
          code.style.color = cssColor(view.laneCols[i]);
          const spd = el("span", "dh-laneboard-spd", "—");
          const dl = el("span", "dh-laneboard-dl", i === 0 ? "REF" : "—");
          function gauge(parent, key, color) {
            const cell = el("span"), value = el("span", null, "—");
            value.setAttribute("data-gauge", key); value.title = key;
            cell.appendChild(value); parent.appendChild(cell);
            if (!color) return value;
            const track = el("span", "dh-gbar"), fill = el("span", "dh-gfill");
            fill.style.background = color; track.appendChild(fill); cell.appendChild(track);
            return { value, fill };
          }
          top.append(code, spd);
          const gear = gauge(top, "gear");
          top.appendChild(dl);
          const throttle = gauge(inputs, "throttle", "#3fb950"), brake = gauge(inputs, "brake", "#ff4d4d");
          const rpm = gauge(inputs, "rpm", "#c084fc");
          const drs = view.hasDrs ? el("small", "dh-glabel") : null;
          if (drs) top.insertBefore(drs, dl);
          row.append(top, inputs); board.appendChild(row);
          return { row, spd, dl, gear, throttle, brake, rpm, drs, ref: i === 0 };
        });
        card.appendChild(board);
        view.g = g;
        return card;
      }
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
      view.g = g;
      return card;
    }
    // Gauge fills are transform-only: a width write is a layout every frame while playing or scrubbing.
    function setScale(el, f) { const v = "scaleX(" + f + ")"; if (el.style.transform !== v) el.style.transform = v; }
    function updateGauges(view) {
      const g = view.g; if (!g) return;
      const t = view.cursorT === null ? 0 : view.cursorT;
      // Once the reference finishes, its distance and gap clock must stop together.
      const refT = Math.min(t, view.primary.lap && view.primary.lap.lapDuration || view.primary.cum.t[view.primary.cum.t.length - 1]);
      if (g.board) {
        const dRef = distAtT(view.primary.cum, refT);
        view.laps.forEach(function (lane, i) {
          const cell = g.board[i]; if (!cell) return;
          const cc = rowSample(lane.car, t);
          setText(cell.spd, cc ? speedValue(cc.speed) : "—");
          setText(cell.gear, cc?.gear == null ? "—" : cc.gear ? "G" + cc.gear : "N");
          if (cell.drs) setText(cell.drs, cc?.drs != null && drsOpen(cc.drs) ? "DRS" : "");
          for (const key of ["throttle", "brake", "rpm"]) {
            const n = cc?.[key], rpm = key === "rpm";
            setText(cell[key].value, summaryValue(n, rpm ? "" : "%"));
            setScale(cell[key].fill, Number.isFinite(n) ? clamp(n / (rpm ? view.rpmMax || 1 : 100), 0, 1) : 0);
          }
          if (cell.ref) return;
          const dl = timeAtDist(lane.cum, dRef) - refT;   // >0: this lane is behind the ref
          setText(cell.dl, isFinite(dl) ? signed(dl, 2) : "—");
          cell.dl.classList.toggle("dh-pos", dl > 0.02);
          cell.dl.classList.toggle("dh-neg", dl < -0.02);
        });
        return;
      }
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
      if (g.delta && view.compare) {
        const dP = distAtT(view.primary.cum, refT);
        const delta = timeAtDist(view.compare.cum, dP) - refT;   // >0: compare is behind
        setText(g.delta, isFinite(delta) ? signed(delta, 2) + "s" : "—");
        g.delta.classList.toggle("dh-pos", delta > 0.02);
        g.delta.classList.toggle("dh-neg", delta < -0.02);
      }

    }

    // Walk the reference feed, including its clipped lap boundaries. Beyond
    // its finish use the longest lane so the slower lap can still be studied.
    function seekChart(view, key) {
      const t = view.cursorT || 0, ref = view.primary.car;
      const forward = key === "ArrowRight" || key === "ArrowUp";
      let next = key === "Home" ? 0 : view.tMax;
      if (key !== "Home" && key !== "End") {
        const finish = ref[ref.length - 1].t;
        const car = t > finish || (forward && t === finish)
          ? view.laps.find(l => l.car[l.car.length - 1].t === view.tMax)?.car || ref : ref;
        const i = DataTelemetryModel.bracket(0, car.length, m => forward ? car[m].t <= t : car[m].t < t);
        next = forward ? car[i]?.t ?? view.tMax : Math.max(t > finish ? finish : 0, car[i - 1]?.t ?? 0);
      }
      view.cursorT = next;
      pauseAnim(view);
      paintFrame(view);
      view.updateSummary?.();
    }

    function chartSeek(view) {
      const row = el("div");
      row.setAttribute("data-chart-seek", "");
      function step(label, icon, key) {
        const button = el("button", "dh-tbtn", icon);
        button.type = "button"; button.title = label;
        button.setAttribute("aria-label", label);
        button.addEventListener("click", () => seekChart(view, key));
        row.appendChild(button);
        return button;
      }
      view.previousSample = step("Previous sample", "‹", "ArrowLeft");
      view.chartTime = el("span", null, summaryTime(0));
      view.chartTime.setAttribute("data-chart-time", "");
      row.appendChild(view.chartTime);
      step("Next sample", "›", "ArrowRight");
      return row;
    }

    // drag the trace chart to scrub (pauses playback)
    function attachScrub(canvas, view) {
      let srect = null;   // measured once per drag: the canvas is pointer-captured, it cannot move mid-gesture
      canvas.tabIndex = 0;
      canvas.setAttribute("aria-keyshortcuts", "ArrowLeft ArrowRight Home End");
      canvas.addEventListener("keydown", (ev) => {
        if (ev.altKey || ev.ctrlKey || ev.metaKey || pid !== null) return;
        if (!["Home", "End", "ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(ev.key)) return;
        ev.preventDefault();
        // MenuNav leaves all canvas keys to us. The pad has no Tab to leave.
        if (ev.isTrusted === false && (ev.key === "ArrowUp" || ev.key === "ArrowDown")) {
          (ev.key === "ArrowUp" ? view.playBtn : view.previousSample)?.focus();
          return;
        }
        seekChart(view, ev.key);
      });
      function at(ev) {
        const r = srect || (window.CssZoom && CssZoom.viewportRect(canvas)) || canvas.getBoundingClientRect();
        // map into bitmap px, then invert the plot-area (axis gutter) transform
        // view.cw, NOT canvas.width: the buffer is layout x ratio now, while
        // chartLeft, PADR and chartX speak layout px. Chart and delta share one width.
        const bx = (ev.clientX - r.left) / (r.width || 1) * view.cw;
        const left = chartLeft(view);
        view.cursorT = clamp((bx - left) / ((view.cw - left - PADR) || 1), 0, 1) * view.tMax;
        paintFrame(view);
      }
      // Tall Rows charts allow native vertical scrolling. Wait for a tap or
      // horizontal drag before pausing, since scrolling can end in pointercancel.
      let pid = null, pending = null;
      function scrub(ev) {
        if (ev.pointerId !== pid) return;
        if (pending) {
          const dx = Math.abs(ev.clientX - pending.x), dy = Math.abs(ev.clientY - pending.y);
          if (Math.max(dx, dy) < 8) {
            if (ev.type !== "pointerup") return;
          } else if (dy >= dx) pending.scrolling = true;
          if (pending.scrolling) return;
          pending = null;
          pauseAnim(view);
        }
        at(ev);
      }
      canvas.addEventListener("pointerdown", function (ev) {
        if (pid !== null) return;
        pid = ev.pointerId;
        try { canvas.setPointerCapture && canvas.setPointerCapture(pid); } catch (e) {}
        srect = (window.CssZoom && CssZoom.viewportRect(canvas)) || canvas.getBoundingClientRect();
        if (canvas.style.touchAction === "pan-y" && ev.pointerType === "touch") {
          pending = { x: ev.clientX, y: ev.clientY, scrolling: false };
          return;
        }
        pauseAnim(view);
        at(ev);
      });
      canvas.addEventListener("pointermove", scrub);
      function endScrub(ev) {
        if (pid === null || ev.pointerId !== pid) return;
        if (ev.type === "pointerup" && Number.isFinite(ev.clientX)) scrub(ev);
        try { canvas.releasePointerCapture && canvas.releasePointerCapture(pid); } catch (e) {}
        pid = null; srect = null;
        if (!pending) view.updateSummary?.();
        pending = null;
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
          // A main-thread stall (GC, a long task) is not playback time: clamp the
          // step so the cursor cannot leap seconds ahead or past the lap end (#13140 m1).
          const dt = view._last ? Math.min(MAX_STEP, Math.max(0, (ts - view._last) / 1000)) : 0;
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

  return { create, MAX_STEP };
})();
Object.freeze(DataTelemetryPlayer);
