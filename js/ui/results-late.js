/* Apex 26 — ResultsLate: a guest's results sheet that opened before the host's classification arrived (#16372 n2).
 * The sheet says PROVISIONAL and is redrawn ONCE, when the host's result arrives or the link ends. endRace never runs
 * again: the redraw works on COPIES taken at the flag, because the real cars drive on behind the sheet. The licence
 * badges wait for that moment too (they are never taken back). LAZY_RESULTS_SHEET; results-sheet.js calls it. */
const ResultsLate = (function () {
  "use strict";

  const copy = (c) => Object.assign({}, c, c.tyreLog ? { tyreLog: c.tyreLog.map((s) => Object.assign({}, s)) } : null);

  /** buildResults' question: is this sheet provisional? True arms the one later redraw.
   *  `award(order)` gives the badges and returns the new ids; `redraw(order, late)` paints the sheet again. */
  function watch(G, order, { award, redraw }) {
    const np = G.netPlay;
    const atFlag = order.map(copy);
    let given = null;
    const give = (o) => given || (given = award(o));   // once, whoever asks first
    const leaving = () => give(atFlag);                // the page is closed on a provisional sheet: no later moment comes
    const armed = np.onLateResult((rows, why) => {
      removeEventListener("pagehide", leaving);
      const sorted = rows && np.applyVerdict(rows, atFlag);
      const final = sorted || atFlag;
      const badges = give(final);   // first: a player who left still keeps them
      if (why === "local" || G.state !== "results" || G.els.results?.dataset.resultsView !== "race") return;
      if (sorted) {
        const place = new Map(sorted.map((c, i) => [c.driverId, i + 1]));
        sorted.forEach((c, i) => { c.finPos = i + 1; });
        for (const c of G.cars) c.finPos = place.get(c.driverId) ?? c.finPos;   // the results camera looks for the winner
      }
      const table = G.els.resultsTable, top = table.scrollTop, held = !!table.contains?.(document.activeElement);
      redraw(final, { shared: !!sorted, badges });
      table.scrollTop = top;
      if (held) G.els.resNext?.focus?.();   // the focused row or button went with the old sheet
    });
    if (armed) addEventListener("pagehide", leaving, { once: true });
    return armed;
  }

  /** The card at the top: provisional (`late` null), or the host never answered. A shared result needs none. */
  function label(table, late, tr) {
    if (late && late.shared) return;
    const card = document.createElement("div"); card.className = "res-personal"; card.id = "res-provisional";
    card.setAttribute("data-say", "");
    const head = document.createElement("strong"), note = document.createElement("span");
    head.textContent = late ? tr("results.notShared", null, "NOT SHARED WITH YOUR FRIEND") : tr("results.provisional", null, "PROVISIONAL");
    note.textContent = late ? tr("results.notSharedNote", null, "The connection ended before the host's result arrived. This is your phone's own order.")
      : tr("results.provisionalNote", null, "Waiting for the host's result. The order can still change.");
    card.append(head, note);
    table.appendChild(card);
  }

  return { watch, label };
})();
Object.freeze(ResultsLate);
