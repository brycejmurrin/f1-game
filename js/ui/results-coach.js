/* Apex 26 — ResultsCoach: stewards report, incidents timeline and coach insight on the results sheet (#7923 m9b, #13575).
 * LAZY_RESULTS_SHEET, ahead of results-sheet.js, which destructures it at eval (LAZY_RESULTS_SHEET_EDGES).
 * The sheet hands in its own translators so the cards read the catalogue the sheet does. */
const ResultsCoach = (function () {
  "use strict";

  function card(id) {
    const el = document.createElement("div"); el.className = "res-personal";
    if (id) el.id = id;
    return el;
  }

  function appendStewardsCard(table, rows, tr, trN) {
    const el = card("res-stewards");
    const heading = document.createElement("strong");
    heading.textContent = tr("results.stewards", null, "STEWARDS");
    el.appendChild(heading);
    if (!rows.length) {
      const none = document.createElement("span");
      none.textContent = tr("results.noIncidents", null, "No incidents");
      el.appendChild(none);
    } else {
      const list = document.createElement("div");
      list.className = "res-stewards-list";
      for (const r of rows) {
        const line = document.createElement("div");
        line.className = "res-stewards-row";
        const lap = tr("results.lapN", { lap: trN(r.lap) }, "LAP {lap}");
        const where = r.location ? r.location + " · " : "";
        line.textContent = lap + " · " + where + r.rule + " — " + r.outcome;
        list.appendChild(line);
      }
      el.appendChild(list);
    }
    table.appendChild(el);
  }

  function appendFriendStewards(table, order, opts, tr) {
    const { sourceOf, dnfOf } = opts;
    const humans = order.filter((c) => c && (c.human || c.local));
    if (humans.length < 2) return;
    const el = card("res-stewards-friend");
    const heading = document.createElement("strong");
    heading.textContent = tr("results.stewardsByDriver", null, "STEWARDS — BY DRIVER");
    el.appendChild(heading);
    const list = document.createElement("div");
    list.className = "res-stewards-list";
    for (const c of humans) {
      const data = sourceOf(c) || c;
      const lines = StewardsReport.driverSummary(data, dnfOf(c));
      const row = document.createElement("div");
      row.className = "res-stewards-row";
      const who = (c.code || "") + (c.name ? " " + c.name : "");
      row.textContent = who.trim() + " — " + (lines.length
        ? lines.join(" · ")
        : tr("results.noIncidents", null, "No incidents"));
      list.appendChild(row);
    }
    el.appendChild(list);
    table.appendChild(el);
  }

  // Appends steward + coach cards to `table`; a watched race gets no steward card.
  function appendCoachCards(G, table, watched, tr, trN, ctx) {
    const journal = G.coach && G.coach.insights && !watched ? G.coach.insights.settle() : [];
    const rows = StewardsReport.stewardRows(journal);
    if (!watched) appendStewardsCard(table, rows, tr, trN);
    const friend = ctx && ctx.friend;
    if (friend && ctx.order && ctx.sourceOf && !watched)
      appendFriendStewards(table, ctx.order, { sourceOf: ctx.sourceOf, dnfOf: ctx.dnfOf || (() => null) }, tr);
    const coaching = G.coach && G.coach.feedback && G.coach.feedback();
    if (coaching && coaching.enabled && coaching.latest) {
      const el = card();
      const heading = document.createElement("strong"); heading.textContent = tr("results.coach", null, "COACH INSIGHT");
      const detail = document.createElement("span");
      detail.textContent = (coaching.latest.turn ? tr("results.turnN", { turn: trN(coaching.latest.turn) }, "Turn {turn}") + " · " : "") + coaching.latest.detail;
      const more = document.createElement("button"); more.type = "button";
      more.textContent = tr("results.viewCoach", null, "VIEW IN DRIVING SETTINGS");
      more.onclick = () => { if (G.openCoachDetails) G.openCoachDetails(); };
      el.append(heading, detail, more); table.appendChild(el);
    }
  }

  return Object.freeze({ appendCoachCards });
})();
Object.freeze(ResultsCoach);