/* Apex 26 — CareerMediaUi: post-race press card on the results sheet (#13577). */
"use strict";
const CareerMediaUi = (function () {
  "use strict";

  function effectLine(delta, tr) {
    const bits = [];
    if (delta.rep) bits.push((delta.rep > 0 ? "+" : "\u2212") + Math.abs(delta.rep) + " REP");
    if (delta.rivalHeat) bits.push((delta.rivalHeat > 0 ? "+" : "\u2212") + Math.abs(delta.rivalHeat) + " rival");
    if (delta.mateRel) bits.push((delta.mateRel > 0 ? "+" : "\u2212") + Math.abs(delta.mateRel) + " team-mate");
    if (!bits.length) return "";
    return bits.join(" · ");
  }

  /** Appends into the round settlement box (existing res-settle-* styles; no new CSS). */
  function append(G, settleBox, tr) {
    if (!CareerMedia || !Career || !G.careerSettlement || !G.player || !settleBox) return null;
    const career = Career.data();
    if (!CareerMedia.shouldOffer(career, G.careerSettlement, G.player)) return null;
    const rnd = (a, b, c) => Career.rnd(a, b, c);
    const offer = CareerMedia.packageOffer(career, G.careerSettlement, G.player, rnd);
    if (!offer) return null;

    const head = document.createElement("div");
    head.className = "res-settle-head";
    head.textContent = tr("results.mediaHead", null, "PRESS");
    const row = document.createElement("div");
    row.className = "res-settle-row craft";
    const label = document.createElement("span");
    label.textContent = offer.question.question;
    const val = document.createElement("span");
    val.className = "res-settle-v";
    val.style.display = "flex";
    val.style.flexWrap = "wrap";
    val.style.gap = "var(--gap)";
    val.style.justifyContent = "flex-end";

    const feedback = document.createElement("span");
    feedback.hidden = true;
    // 0, not -1: MenuNav steps only from a FOCUSABLE item, so from a -1 line the
    // next arrow would restart at the screen's default control.
    feedback.tabIndex = 0;
    feedback.style.flexBasis = "100%";
    feedback.style.textAlign = "right";
    feedback.style.fontWeight = "600";
    feedback.style.color = "var(--dim)";

    const persist = () => { if (Career.save) Career.save(); };

    const finish = (key) => {
      const result = CareerMedia.resolve(career, offer, key, persist);
      const held = val.contains(document.activeElement);   // read before disabling drops it
      for (const b of val.querySelectorAll("button")) b.disabled = true;
      if (result) {   // a duplicate too: the spent row needs a line to hold focus
        const line = effectLine(result.delta || {}, tr);
        feedback.hidden = false;
        feedback.textContent = key === "skip"
          ? tr("results.mediaSkipped", null, "Skipped — no comment.")
          : line || tr("results.mediaDone", null, "Noted.");
      }
      if (held) feedback.focus();
    };

    const addBtn = (key, text) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "sel-chip";
      btn.textContent = text;
      btn.onclick = () => finish(key);
      val.appendChild(btn);
    };

    addBtn("measured", offer.question.answers.measured.label);
    addBtn("bold", offer.question.answers.bold.label);
    addBtn("deflect", offer.question.answers.deflect.label);
    addBtn("skip", tr("results.mediaSkip", null, "SKIP"));
    val.appendChild(feedback);
    row.append(label, val);
    settleBox.append(head, row);
    return row;
  }

  return Object.freeze({ append });
})();