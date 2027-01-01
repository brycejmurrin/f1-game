/* Apex 26 — the data hub's RESULTS tab: classification for ANY session of any 2023+ weekend (practice, qualifying, sprint, race), not just the latest Grand Prix. */
const DataResults = (function () {
  "use strict";

  // Practice, race and sprint report one scalar; qualifying reports the
  // [Q1,Q2,Q3] triple. The SHAPE of `duration` is what picks the columns —
  // session_name is free text ("Sprint Qualifying", "Practice 2") and the
  // OpenF1 session_type collapses Sprint into "Race", so neither is enough
  // on its own.
  function kindOf(meta) {
    const t = (String((meta && meta.name) || "") + " " +
               String((meta && meta.type) || "")).toLowerCase();
    if (t.indexOf("qual") !== -1) return "qualifying";
    if (t.indexOf("practice") !== -1) return "practice";
    return "race";                       // Race and Sprint both classify on points
  }

  // A sprint weekend's shootout runs SQ1/SQ2/SQ3, and calling those Q1-Q3 on
  // screen is simply the wrong name for the session the player picked.
  function qLabel(meta, i) {
    const t = String((meta && meta.name) || "").toLowerCase();
    return (t.indexOf("sprint") !== -1 ? "SQ" : "Q") + (i + 1);
  }

  // Lap time: 1:21.163, or 58.402 under the minute; null when there is none
  // (a blank cell — the callers add their own "—" where a dash is wanted).
  const fmtLap = (s) => Dom.fmtLap(s, null);

  // Race distance: 2:04:44.859 (an hour is not guaranteed — a red-flagged
  // sprint can come in under one).
  // Dom.fmtRaceClock rounds BEFORE it splits: this split first and printed
  // 3599.9996 as "59:60.000".
  function fmtClock(s) {
    if (typeof s !== "number" || !isFinite(s) || s <= 0) return null;
    return Dom.fmtRaceClock(s);
  }

  function statusOf(r) {
    if (r.dsq) return "DSQ";
    if (r.dns) return "DNS";
    if (r.dnf) return "DNF";
    return null;
  }

  // Qualifying's arrays are [Q1,Q2,Q3]; anything else reads the scalar.
  function qSlot(r, i) {
    const v = Array.isArray(r.duration) ? r.duration[i] : null;
    return (typeof v === "number" && isFinite(v) && v > 0) ? v : null;
  }
  function qGap(r, i) {
    const v = Array.isArray(r.gap) ? r.gap[i] : null;
    return (typeof v === "number" && isFinite(v)) ? v : null;
  }

  // The last round this driver set a time in: 2 = reached Q3, 1 = knocked out
  // in Q2, 0 = knocked out in Q1, -1 = never set a time.
  function deepest(r) {
    for (let i = 2; i >= 0; i--) if (qSlot(r, i) !== null) return i;
    return -1;
  }

  // WHICH ROUNDS ACTUALLY RAN, read from the data — never a count. A 2026
  // qualifying keeps 16 through Q1 and 10 through Q2, the 2025 one kept 15 and
  // 10, and a session abandoned under red flags may never reach Q3 at all. Any
  // hardcoded cutoff is a lie waiting for the next regulation change.
  function roundsRan(rows) {
    const out = [];
    for (let i = 0; i < 3; i++) {
      if (rows.some(function (r) { return qSlot(r, i) !== null; })) out.push(i);
    }
    return out;
  }

  const FETCH_FAIL_MSG = "Couldn't load this session's classification. " +
    "Pick it again in a moment — the free F1 API rate-limits hard.";

  function create({ el, clear, emptyMsg, spinner, sel, ensureSession, buildPicker,
                    invalidateOther, teamChip, fmtDateTime, NO_RESULT_MSG, onOutcome }) {
    let bodyGen = 0;

    function showPickerState(body, wrap, status, message) {
      ++bodyGen;
      clear(body);
      body.appendChild(message ? emptyMsg(message) : spinner());
      wrap.tabOutcome = { status, error: null, at: Date.now(), dataAt: null, offlineCopy: false, hasData: false };
      if (onOutcome) onOutcome(wrap);
    }

    function loadResults() {
      return ensureSession(false).then(function () {
        const wrap = el("div", "dh-tabbody");
        const body = el("div", "dh-res-body");
        const picker = wrap.appendChild(buildPicker(function (meta) {
          renderBody(meta, body, wrap);
          invalidateOther("results");
        }, null,
          () => showPickerState(body, wrap, "unavailable", "Couldn't load results. Check your connection and retry."),
          (changed) => {
            if (changed) invalidateOther("results");
            if (sel.sessionKey === null) showPickerState(body, wrap, "loading");
          }));
        wrap.appendChild(body);
        // No session yet: the picker is still loading its first lists, and answers through onPick or onFail.
        let waiting = null;
        if (sel.sessionKey === null) {
          showPickerState(body, wrap, "loading");
          waiting = body.firstChild;
        } else renderBody(sel.meta, body, wrap);
        // The lists can answer after the player left, and the picker paints only an attached box:
        // a node still on its first spinner then is stale, so the hub rebuilds it on return (as LIVE).
        Object.defineProperty(wrap, "nextFlipAt", { get: () => wrap.cancelledLoad || (waiting && body.firstChild === waiting
          && (sel.sessionKey !== null || picker.textContent.includes("no data"))) ? 0 : undefined });
        return wrap;
      });
    }

    // Async and re-entrant: every pick in the picker lands here, so an
    // in-flight fetch for the session the player just moved off must not
    // paint over the newer one.
    function renderBody(meta, body, wrap) {
      const myGen = ++bodyGen;
      const stale = DataTabUtils.staleTracker();
      function publish(status, error) {
        const dataAt = (status === "ready" || status === "empty") ? stale.since() : null;
        wrap.tabOutcome = { status, error: error || null, at: Date.now(), dataAt, offlineCopy: dataAt != null,
          hasData: status === "ready" };
        if (onOutcome) onOutcome(wrap);
      }
      clear(body);
      if (!meta || meta.sessionKey == null) {
        showPickerState(body, wrap, "unavailable", "No sessions available for this selection.");
        return;
      }
      body.appendChild(header(meta));
      const slot = el("div");
      slot.appendChild(spinner());
      body.appendChild(slot);
      publish("loading");

      const key = meta.sessionKey;
      // The driver list is a nicety (names, teams, colours) — a session whose
      // /drivers has not been published still classifies by car number.
      Promise.all([
        F1API.sessionResult(key),
        F1API.sessionDrivers(key).then(null, function () { return null; })
      ]).then(function (both) {
        if (myGen !== bodyGen) return;
        paint(meta, both[0] || [], both[1] || [], slot);
        publish(both[0] && both[0].length ? "ready" : "empty");
      }).catch(function (err) {
        // NOT the empty-tab copy. "Nothing published yet" and "OpenF1 rate-limited
        // that request" look identical to a player, and only one of them is worth
        // pressing the tab again for — api.js resolves the unpublished case with
        // an empty list, so a REJECTION here means the fetch failed, or a malformed
        // row threw in paint (#9045 C3: that left a cleared slot on "loading").
        if (myGen !== bodyGen) return;
        // F1API.cancelAll() is global: another tab (Race, Telemetry) or the hub
        // closing rejects this fetch with {cancelled:true}. Nothing failed, so
        // paint no failure: expire the node so the next show rebuilds it (#11370 D1).
        if (err && err.cancelled) { wrap.cancelledLoad = true; publish("loading"); return; }
        clear(slot);
        slot.appendChild(emptyMsg(FETCH_FAIL_MSG));
        publish("failed", err);
      });
    }

    function paint(meta, rows, drivers, slot) {
      clear(slot);
      if (!rows.length) { slot.appendChild(emptyMsg(NO_RESULT_MSG)); return; }
      const byNum = DataTabUtils.driverIndex(drivers);

      if (kindOf(meta) === "qualifying") {
        const ran = roundsRan(rows);
        let table = qualiTable(meta, rows, byNum);
        if (ran.length > 1) {
          // Sort the data already in hand and swap only the table so the
          // round buttons stay focused and in the same Tab order.
          slot.appendChild(rounds(meta, ran, function (round) {
            const next = round === "all" ? qualiTable(meta, rows, byNum)
                                       : roundTable(meta, rows, byNum, round);
            slot.replaceChild(next, table);
            table = next;
          }));
        }
        slot.appendChild(table);
        return;
      }
      slot.appendChild(flatTable(meta, rows, byNum));
    }

    function header(meta) {
      const head = el("div");
      head.id = "dh-lr-head";
      head.appendChild(el("div", "dh-lr-name", meta.name || meta.type || "Session"));
      const parts = [];
      const place = F1API.placeLabel(meta.circuit, meta.country);
      if (place) parts.push(place);
      if (meta.dateStart) parts.push(fmtDateTime(meta.dateStart));
      head.appendChild(el("div", "dh-lr-meta", parts.join(" · ")));
      return head;
    }

    function rounds(meta, ran, onPick) {
      const box = el("div", "dh-rounds");
      let selected;
      const opts = [["all", "OVERALL"]].concat(ran.map(function (i) {
        return [i, qLabel(meta, i)];
      }));
      opts.forEach(function (o) {
        const b = el("button", "dh-pill", o[1]);
        b.type = "button";
        if (o[0] === "all") selected = b;
        paintRoundButton(b, b === selected);
        b.addEventListener("click", function () {
          if (b === selected) return;
          onPick(o[0]);
          paintRoundButton(selected, false);
          paintRoundButton(b, true);
          selected = b;
        });
        box.appendChild(b);
      });
      return box;
    }

    function paintRoundButton(button, selected) {
      button.classList.toggle("active", selected);
      Dom.paintPressed(button, selected);
    }

    // #14167 f13: a th carries data-col="<col>", sized beside its .dh-td-<col> in data.css — table-layout:fixed
    // sizes columns from the header row. An attribute, not the td class, keeps `.dh-td-*` meaning body cells.
    function tableHead(cols) {
      const thead = el("thead");
      const hr = el("tr");
      cols.forEach(function (h) {
        const th = el("th", null, h[0]);
        if (h[1]) th.setAttribute("data-col", h[1]);
        if (h[2]) th.setAttribute("data-align", h[2]);
        if (h[3]) th.style.width = h[3];
        hr.appendChild(th);
      });
      thead.appendChild(hr);
      return thead;
    }

    // Every table renders as one bare <div> wrapper around its <table> — the
    // wrapper is what the caller (paint) swaps on a re-sort.
    // The scrollport, not the table: a classification is a data table, so a
    // sideways scroll is the reflow exception (WCAG 1.4.10) instead of crushing
    // POS / DRIVER / TIME until the surname wraps into the gap. Keyboard users
    // reach that scroll with the region itself.
    function tableWrap(t) {
      const wrap = el("div");
      wrap.tabIndex = 0;
      wrap.setAttribute("role", "region");
      wrap.setAttribute("aria-label", "Classification");
      wrap.setAttribute("data-xscroll", "");
      wrap.appendChild(t);
      return wrap;
    }

    // A full-width band between two groups of rows: "eliminated in Q1".
    function cutRow(span, text) {
      const tr = el("tr", "dh-cut");
      const td = el("td", null, text);
      td.colSpan = span;
      tr.appendChild(td);
      return tr;
    }

    function driverTag(r, byNum) {
      const d = byNum[r.num] || {};
      return DataTabUtils.driverLabel(d, r.num);
    }

    function driverCells(tr, r, byNum) {
      const d = byNum[r.num] || {};
      const who = d.name || (r.num !== null ? "Car " + r.num : "—");
      const tdDrv = el("td", "dh-td-driver");
      tdDrv.appendChild(teamChip(DataTabUtils.driverLabel(d, r.num), d.team));
      tdDrv.appendChild(el("span", "dh-name", who));
      // Qualifying is three time columns wide, so the fixed table layout can
      // ellipsize a long name — the same `title` fallback the schedule rows use.
      tdDrv.title = who;
      tr.appendChild(tdDrv);
      const tdTeam = el("td", "dh-td-team", d.team || "—");
      tdTeam.title = d.team || "";
      tr.appendChild(tdTeam);
    }

    function podium(tr, pos) {
      if (pos === 1) tr.classList.add("dh-lr-p1");
      else if (pos === 2) tr.classList.add("dh-lr-p2");
      else if (pos === 3) tr.classList.add("dh-lr-p3");
    }

    // A disqualified car reads DSQ in place of any position the feed kept,
    // and the column widens so the word clears the driver chip.
    function posText(r) {
      return r.dsq ? "DSQ" : r.pos !== null ? r.pos : "—";
    }

    function dsqPosWidth(rows) {
      return rows.some(function (r) { return r.dsq; }) ? "calc(var(--fs-3) * 2.2 + var(--gap))" : null;
    }

    // A null position is "not classified" (retired, withdrawn). Those sort
    // to the bottom in the order OpenF1 sent them, which is furthest-first.
    function byPos(rows) {
      return rows.slice().sort(function (a, b) {
        if (a.pos === b.pos) return 0;
        if (a.pos === null) return 1;
        if (b.pos === null) return -1;
        return a.pos - b.pos;
      });
    }

    function flatTable(meta, rows, byNum) {
      const kind = kindOf(meta);
      const cols = [["POS", "pos", null, dsqPosWidth(rows)], ["DRIVER", "driver"], ["TEAM", "team"],
                    ["LAPS", "grid"]];
      cols.push(kind === "practice" ? ["BEST", "time"] : ["TIME", "time"]);
      cols.push(["GAP", "time"]);
      if (kind === "race") cols.push(["PTS", "pts"]);

      const t = el("table", "dh-table");
      t.appendChild(tableHead(cols));
      const tbody = el("tbody");
      byPos(rows).forEach(function (r) {
        const tr = el("tr");
        if (!r.dsq) podium(tr, r.pos);
        tr.appendChild(el("td", "dh-td-pos", posText(r)));
        driverCells(tr, r, byNum);
        tr.appendChild(el("td", "dh-td-grid", r.laps !== null ? r.laps : "—"));
        const status = statusOf(r);
        const time = kind === "practice" ? fmtLap(r.duration) : fmtClock(r.duration);
        // A retirement has no duration: the status takes the TIME cell so
        // the row still says WHY, and the gap column stays empty. The status
        // wins even when the provider kept a duration (a DSQ keeps the time
        // the car completed), or the row reads as an ordinary finish.
        tr.appendChild(el("td", "dh-td-time", status || time || "—"));
        // A lapped finisher has no duration but a "+1 LAP" label: the label
        // is the whole gap, so it must not wait on the time.
        const gap = status ? "—" : (typeof r.gap === "string" && r.gap) ? r.gap : (time && Dom.fmtGap(r.gap)) || "—";
        tr.appendChild(el("td", "dh-td-time", gap));
        if (kind === "race") tr.appendChild(el("td", "dh-td-pts", r.points !== null ? r.points : ""));
        tbody.appendChild(tr);
      });
      t.appendChild(tbody);
      return tableWrap(t);
    }

    // OVERALL: the classification, with a band wherever the field thinned.
    function qualiTable(meta, rows, byNum) {
      const t = el("table", "dh-table");
      // POS is sized for two digits; "DSQ" there runs under the driver chip on a wide screen, so make room for it.
      t.appendChild(tableHead([["POS", "pos", null, dsqPosWidth(rows)], ["DRIVER", "driver"], ["TEAM", "team"],
                          [qLabel(meta, 0), null, "right"], [qLabel(meta, 1), null, "right"], [qLabel(meta, 2), null, "right"]]));
      const tbody = el("tbody");
      let prev = null;
      byPos(rows).forEach(function (r) {
        const dp = deepest(r);
        // The classification already groups the field by how far it got, so a
        // DROP in that depth is exactly where a round's cut fell — no count,
        // no assumption about how many cars each round keeps.
        if (prev !== null && dp < prev) {
          // dp is the last round the group below BELONGS to, and a driver whose
          // deepest round is Q2 was eliminated IN Q2 — not in the Q3 they never
          // reached. Off by one here reads plausibly and is wrong on every row.
          // The provider records no "advanced" flag: a car that went through
          // but set no time in the next round reads exactly like the first car
          // knocked out there. So the lead of the group below is named rather
          // than asserted eliminated, and the band never claims more than the
          // times prove.
          tbody.appendChild(cutRow(6, dp < 0 ? "NO TIME SET"
            : "ELIMINATED IN " + qLabel(meta, dp) + " · " + (r.pos !== null ? "P" + r.pos : "AN UNCLASSIFIED CAR")
              + " MAY HAVE ADVANCED WITHOUT A TIME"));
        }
        prev = dp;
        const tr = el("tr");
        if (!r.dsq) podium(tr, r.pos);
        tr.appendChild(el("td", "dh-td-pos", posText(r)));
        driverCells(tr, r, byNum);
        for (let i = 0; i < 3; i++) {
          tr.appendChild(el("td", "dh-td-time", fmtLap(qSlot(r, i)) || "—"));
        }
        tbody.appendChild(tr);
      });
      t.appendChild(tbody);
      return tableWrap(t);
    }

    // ONE ROUND, on its own terms. This is the view the overall table cannot
    // give: Q1's order is not the classification's order — at Zandvoort 2026
    // the pole-sitter was only third fastest in Q1 — and the gap column is the
    // gap to THAT round's leader, which is what OpenF1's per-round array holds.
    function roundTable(meta, rows, byNum, i) {
      const ran = rows.filter(function (r) { return qSlot(r, i) !== null; })
                      .sort(function (a, b) { return qSlot(a, i) - qSlot(b, i); });
      if (!ran.length) return emptyMsg(NO_RESULT_MSG);

      // The last driver, IN THIS ROUND'S ORDER, who went on to set a time in
      // the next one. Everyone below the band went out here.
      let lastThrough = -1;
      if (i < 2) {
        ran.forEach(function (r, n) { if (qSlot(r, i + 1) !== null) lastThrough = n; });
      }

      const t = el("table", "dh-table");
      t.appendChild(tableHead([["POS", "pos"], ["DRIVER", "driver"], ["TEAM", "team"],
                          [qLabel(meta, i), null, "right"], ["GAP", null, "right"]]));
      const tbody = el("tbody");
      ran.forEach(function (r, n) {
        const tr = el("tr");
        // Keep the recorded pace order, but a retained lap cannot hide a disqualification.
        if (!r.dsq) podium(tr, n + 1);
        tr.appendChild(el("td", "dh-td-pos", n + 1));
        driverCells(tr, r, byNum);
        tr.appendChild(el("td", "dh-td-time", fmtLap(qSlot(r, i))));
        tr.appendChild(el("td", "dh-td-time", r.dsq ? "DSQ" : Dom.fmtGap(qGap(r, i)) || "—"));
        tbody.appendChild(tr);
        if (n === lastThrough) {
          const nx = ran[n + 1];
          tbody.appendChild(cutRow(5, "ELIMINATED IN " + qLabel(meta, i) +
            (nx ? " · " + (driverTag(nx, byNum)) + " MAY HAVE ADVANCED WITHOUT A TIME" : "")));
        }
      });
      t.appendChild(tbody);
      return tableWrap(t);
    }

    return { loadResults };
  }

  return { create };
})();
Object.freeze(DataResults);
