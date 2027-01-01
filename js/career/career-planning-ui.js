/* Read-only Career planning cards and explicit local save recovery actions. */
const CareerPlanningUI = (function () {
  "use strict";
  // The longer offer fills the slot; the next sponsor cannot start inside it, so the shorter one
  // leaves its last rounds uncovered (#14110). Finale-cut offers arrive already shortened.
  function openNote(offers, start) {
    const lens = offers.map((o) => o.window), short = Math.min(...lens), long = Math.max(...lens);
    if (short === long) return "Choose before the first weekend; both offers use the same window.";
    const from = start + short + 1, to = start + long;
    return `Choose before the first weekend. The ${short}-round offer leaves ${from === to ? `round ${from}` : `rounds ${from}–${to}`} without a sponsor.`;
  }
  function append({ left, objective, factory, rebuild, onReload, el, row, saveRefused }) {
    const refused = () => { if (typeof saveRefused === "function") saveRefused(); };
    // A swapped save (Reload, Adopt) can change the round: re-enter through openCareer so the game's
    // season/trackIdx aliases follow it; a bare rebuild only repaints the hub (#11282 H1).
    const reenter = typeof onReload === "function" ? onReload : rebuild;
    const p = Career.planning();
    if (!p) return;
    const card = (title) => { const n = el("div", "cr-card"); n.appendChild(el("h3", "sel-label", title)); return n; };
    const note = (n, text) => n.appendChild(el("p", "cr-note", text));
    const button = (n, label, action, disabled) => {
      const b = el("button", "cr-obj-pick", label); b.type = "button"; b.disabled = !!disabled;
      b.onclick = action; n.appendChild(b); return b;
    };
    function download(text, name) {
      const blob = new Blob([text], { type: "application/json" });
      // Native path first (plain Safari lacks the click rescue); a native failure stays a failure.
      if (typeof NativeDownload !== "undefined" && NativeDownload.viable && NativeDownload.viable()
          && typeof NativeDownload.saveBlob === "function") { NativeDownload.saveBlob(blob, name).catch((e) => NativeDownload.reportFailure(e, name)); return; }
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a"); a.href = url; a.download = name;
      document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 10000);
    }
    const protection = p.protection();
    if (protection || Career.conflicted()) {
      const n = card(protection ? "SAVE PRESERVED — CALENDAR UNAVAILABLE" : "COMPARE SAVE CONFLICT");
      const cmp = p.comparison();
      if (protection) note(n, "This save is read-only. Missing or invalid circuits: " + (protection.missing.join(", ") || "unsupported save/calendar") + ". Racing and spending are paused; the original saved JSON remains available.");
      for (const [label, summary] of [["This tab", cmp.localSummary], ["Stored save", cmp.storedSummary]])
        note(n, label + ": " + (summary ? `${summary.year} · ${summary.team} · round ${summary.round + 1} · ${I18n.n(summary.money)} cr · ${summary.rep} reputation · ${summary.results} results` : "Unavailable"));
      button(n, protection ? "Download original saved JSON" : "Download this tab's JSON", () => download(cmp.rawLocal, "apex26-career-local.json"));
      if (cmp.rawStored != null) button(n, "Download stored JSON", () => download(cmp.rawStored, "apex26-career-stored.json"));
      button(n, "Reload stored save", () => { Career.load(); reenter(); });
      if (protection) {
        let armed = false;
        const b = button(n, "Adopt available calendar…", () => {
          if (!armed) { armed = true; b.textContent = "Confirm adoption and removed-round data loss";
            note(n, "Adoption removes unavailable circuits, their round results and per-round points. The active brief is recalculated for its remapped round; its locked stake stays locked. If none remain, season progress resets. Download the original first. A changed stored revision refuses adoption."); return; }
          if (!p.adopt()) note(n, "Adoption refused or could not be stored durably. Original remains protected.");
          else reenter();
        });
      }
      left.appendChild(n);
      return;
    }
    const t = p.transition();
    if (t) {
      const n = card("NEXT REGULATIONS");
      note(n, `${t.name} in ${t.seasons} seasons. Researched inventory stays yours; default substitutions cost 0 cr.`);
      if (!t.changes.length) note(n, "No currently fitted part is affected.");
      for (const x of t.changes) n.appendChild(row(x.category, `${x.from} → ${x.to} · free to fit`));
      left.appendChild(n);
    }
    const sp = Career.sponsor();
    if (sp) {
      const n = card("SPONSOR OPTIONS");
      note(n, sp.possible ? "Current target remains achievable." : "TARGET LOST — remaining rounds cannot meet this target.");
      const locked = Career.objectiveLocked() || Career.round() !== sp.start;
      const offers = p.sponsorOffers();
      for (const offer of offers) {
        const b = button(n, `${offer.chosen ? "SELECTED · " : ""}${offer.label} · ${offer.pay} cr`, () => { if (p.chooseSponsor(offer.i)) rebuild(); else refused(); }, locked);
        Dom.paintPressed(b, offer.chosen);
      }
      note(n, locked ? "Sponsor choice is locked for this window." : openNote(offers, sp.start));
      left.appendChild(n);
    }
    const last = p.lastSponsor();
    if (last) { const n = card(last.met ? "SPONSOR TARGET MET" : "SPONSOR TARGET MISSED"); note(n, `${last.label} · ${last.done}/${last.need} · ${last.met ? last.pay : 0} cr`); left.appendChild(n); }
    if (objective) {
      const committed = p.stake(Career.round()) > 0;
      const bonus = Career.OBJ_BONUS;
      const stakeAmt = CareerPlanning.STAKE;
      // UNLIMITED funds take no stake, so nothing comes back on success (#7366, #7750).
      // Once escrowed, what was taken decides, not the live switch (#14944).
      const held = committed && Career.data().briefStake.escrow === stakeAmt;
      const back = held ? p.refund(Career.round()) : Career.freeMoney() ? 0 : stakeAmt;
      note(objective, `Standard: +${bonus} cr when met. Committed: lock ${stakeAmt} game credits at weekend start; success pays ${bonus + stakeAmt + back} cr, failure loses only that ${stakeAmt}. Reputation and race prizes follow the usual rules.`);
      // A stake the balance cannot cover is refused by chooseStake(): say so on the button, never a dead tap.
      const short = p.stakeShort();
      for (const [value, label] of [[false, "Standard"], [true, short ? `Committed · need ${stakeAmt} cr` : `Committed · ${stakeAmt} cr stake`]]) {
        const b = button(objective, label, () => { if (p.chooseStake(value)) rebuild(); else refused(); }, Career.objectiveLocked() || (value && short));
        Dom.paintPressed(b, value === committed);
      }
    }
    const f = p.factory();
    if (factory && f) {
      note(factory, `${I18n.n(f.savings)} cr estimated savings across ${f.count} legal unowned catalog parts.${f.count ? (p.excludesFutureInventory?.() !== false ? " Future regulation inventory excluded." : "") : " No remaining catalog savings."}`);
      appendCash(factory, Career.facilityCost());
    }
    function appendCash(n, price, proposedWages) {
      const cash = p.cash(price, proposedWages);
      if (!cash) return;
      note(n, cash.unlimited ? "Unlimited funds mode — spending does not reduce the balance." :
        cash.afterPurchase < 0 ? `SHORT ${I18n.n(-cash.afterPurchase)} cr · ${I18n.n(cash.wages)} cr upcoming wages. Sponsor income is not guaranteed.` :
        `${I18n.n(cash.afterPurchase)} cr after purchase · ${I18n.n(cash.wages)} cr upcoming wages · ${stakeNote(cash)}next-round balance ${I18n.n(cash.low)}–${I18n.n(cash.high)} cr before salary/bonus. Sponsor income is not guaranteed. The balance floors at zero; this estimate never blocks a purchase.`);
    }
    const n = card("NEXT-ROUND CASH"); appendCash(n, 0); left.appendChild(n);
  }
  const stakeNote = (cash) => (cash.stake ? `${I18n.n(cash.stake)} cr brief stake · ` : "");
  function cashNote(n, price, wages) {
    const p = Career.planning(); if (!p) return;
    const cash = p.cash(price, wages); if (!cash) return;
    n.appendChild(Dom.el("span", "cr-note", cash.unlimited ? "Unlimited funds" :
      `${I18n.n(cash.afterPurchase)} cr after purchase · ${I18n.n(cash.wages)} cr / round wages · ${stakeNote(cash)}conservative next balance ${I18n.n(cash.low)} cr (before income; floors at zero)`));
  }
  return { append, cashNote };
})();
Object.freeze(CareerPlanningUI);
