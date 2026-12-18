/* Apex 26 — stewards rows for the results sheet and the career clean-racing tally (#13575).
 * Pure over journal entries and stored career results; RaceInsights logs the journal. */
"use strict";
const StewardsReport = (function () {
  const STEWARD_KINDS = Object.freeze(["penalty", "limits", "invalid", "contact", "retirement", "surface"]);

  const RULE_OF = Object.freeze({
    penalty: "Time penalty",
    limits: "Track limits",
    invalid: "Invalid lap",
    contact: "Car contact",
    retirement: "Retirement",
    surface: "Leaving the track",
  });

  function lapOf(entry) {
    return Math.max(1, entry && entry.lap | 0);
  }

  function locationOf(entry) {
    if (!entry) return "";
    if (typeof entry.sector === "number" && entry.sector >= 0 && entry.sector <= 2)
      return "Sector " + (entry.sector + 1);
    if (typeof entry.turn === "number" && entry.turn > 0)
      return "Turn " + entry.turn;
    return "";
  }

  function outcomeOf(entry) {
    const text = entry && typeof entry.text === "string" ? entry.text.trim() : "";
    if (!text) return "";
    if (entry.kind === "limits") {
      const m = /warning\s+(\d+)/i.exec(text);
      return m ? "Warning " + m[1] : text;
    }
    if (entry.kind === "invalid") {
      const m = /^Lap invalidated:\s*(.+)$/i.exec(text);
      return m ? m[1] : text;
    }
    return text;
  }

  /** One row per steward journal entry, in seq order. */
  function stewardRows(journal) {
    if (!Array.isArray(journal)) return [];
    return journal.filter((e) => e && STEWARD_KINDS.includes(e.kind)).map((e) => ({
      lap: lapOf(e),
      location: locationOf(e),
      rule: RULE_OF[e.kind] || e.kind,
      outcome: outcomeOf(e),
    }));
  }

  /** Short summary for a car on the classification (friend races use the host's fields). */
  function driverSummary(car, dnfLabel) {
    if (!car) return [];
    const out = [];
    const cuts = car.cuts | 0;
    if (cuts > 0) out.push("Track limits ×" + cuts);
    const pen = car.penalty || 0;
    if (pen > 0) {
      let line = "+" + pen + "s";
      if (car.penaltyWhy) line += " — " + car.penaltyWhy;
      out.push(line);
    }
    if (car.dsq) out.push("DSQ — " + car.dsq);
    else if (dnfLabel || car.retired) out.push(dnfLabel || (car.dnf ? String(car.dnf) : "Retired"));
    return out;
  }

  return Object.freeze({ stewardRows, driverSummary, STEWARD_KINDS, lapOf, locationOf });
})();
Object.freeze(StewardsReport);