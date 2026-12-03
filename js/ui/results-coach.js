/* Apex 26 — ResultsCoach: the results sheet's INCIDENTS & PENALTIES and COACH INSIGHT cards (#7923 m9b).
 * LAZY_RESULTS_SHEET, ahead of results-sheet.js, which destructures it at eval (LAZY_RESULTS_SHEET_EDGES).
 * The sheet hands in its own translators so the cards read the catalogue the sheet does. */
const ResultsCoach = (function () {
  "use strict";

  function card(id) {
    const el = document.createElement("div"); el.className = "res-personal";
    if (id) el.id = id;
    return el;
  }

  // Appends both cards to `table` (els.resultsTable); a watched race gets no incidents card.
  function appendCoachCards(G, table, watched, tr, trN) {
    const incidents = G.coach && G.coach.insights && !watched ? G.coach.insights.settle() : [];
    if (incidents.length) {
      const el = card("res-incidents");
      const heading = document.createElement("strong"); heading.textContent = tr("results.incidents", null, "INCIDENTS & PENALTIES");
      const detail = document.createElement("span");
      detail.textContent = incidents.slice(-8).map((e) => tr("results.lapN", { lap: trN(Math.max(1, e.lap | 0)) }, "LAP {lap}") + " · " + e.text).join("  ·  ");
      el.append(heading, detail); table.appendChild(el);
    }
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
