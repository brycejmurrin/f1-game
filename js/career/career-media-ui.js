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

  function append(G, table, tr) {
    if (!CareerMedia || !Career || !G.careerSettlement || !G.player) return null;
    const career = Career.data();
    if (!CareerMedia.shouldOffer(career, G.careerSettlement, G.player)) return null;
    const rnd = (a, b, c) => Career.rnd(a, b, c);
    const offer = CareerMedia.packageOffer(career, G.careerSettlement, G.player, rnd);
    if (!offer) return null;

    const card = document.createElement("div");
    card.className = "res-personal cr-media-card";
    card.id = "res-media";
    card.setAttribute("data-results-part", "media");
    const head = document.createElement("strong");
    head.textContent = tr("results.mediaHead", null, "PRESS");
    const prompt = document.createElement("p");
    prompt.className = "cr-media-q";
    prompt.textContent = offer.question.question;
    const actions = document.createElement("div");
    actions.className = "cr-media-actions";

    const feedback = document.createElement("span");
    feedback.className = "cr-media-feedback";
    feedback.hidden = true;

    const persist = () => { if (Career.save) Career.save(); };

    const finish = (key) => {
      const result = CareerMedia.resolve(career, offer, key, persist);
      for (const b of actions.querySelectorAll("button")) b.disabled = true;
      if (result && !result.duplicate) {
        const line = effectLine(result.delta || {}, tr);
        feedback.hidden = false;
        feedback.textContent = key === "skip"
          ? tr("results.mediaSkipped", null, "Skipped — no comment.")
          : line || tr("results.mediaDone", null, "Noted.");
      }
    };

    const addBtn = (key, label) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "cr-media-btn";
      btn.textContent = label;
      btn.onclick = () => finish(key);
      actions.appendChild(btn);
    };

    addBtn("measured", offer.question.answers.measured.label);
    addBtn("bold", offer.question.answers.bold.label);
    addBtn("deflect", offer.question.answers.deflect.label);
    const skip = document.createElement("button");
    skip.type = "button";
    skip.className = "cr-media-btn cr-media-skip";
    skip.textContent = tr("results.mediaSkip", null, "SKIP");
    skip.onclick = () => finish("skip");
    actions.append(skip);

    card.append(head, prompt, actions, feedback);
    table.appendChild(card);
    return card;
  }

  return Object.freeze({ append });
})();