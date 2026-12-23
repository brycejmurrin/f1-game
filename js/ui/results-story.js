/* Apex 26 — ResultsStory: a short classification reveal from the SAME canonical
 * verdict and points rules as GameResults. No timers, save writes or guessed gaps. */
const ResultsStory = (function () {
  "use strict";

  function part(tag, name) {
    const node = Dom.el(tag); node.setAttribute("data-results-part", name); return node;
  }

  // A raw cause reads DNF/DSQ, as results-sheet's outLabel (#13111).
  const outLabel = (why) => (why === "NC" ? "NC" : String(why).indexOf("DSQ") === 0 ? "DSQ" : "DNF");

  // LAST OUT (js/race/last-out.js): an elimination is the place the car earned, not a failure. Null for any other
  // stop, a classified mechanical DNF included (#4931).
  const placeLabel = (c, why, pos) => (why === "eliminated" && c.classified && !c.dsq ? "P" + pos + " · ELIMINATED" : null);

  // Podium bar >= 3:1 on --carbon (#14016)
  const podiumBar = (t) => t && t.color ? [t.color, t.color2].find((c) => c && .21 * c[0] ** 2.2 + .72 * c[1] ** 2.2 + .07 * c[2] ** 2.2 > .13) || [1, 1, 1] : null;

  function summary(order, options) {
    const o = options || {}, out = o.dnfOf || ((c) => c.dsq ? "DSQ" : c.retired ? c.dnf || "DNF" : null);
    const points = o.points || [];
    const ok = (c) => c.classified !== false && (!out(c) || (c.classified && !c.dsq));
    const scored = (c, i) => ok(c) ? (points[i] || 0)
      + (!out(c) && o.fastestLap === c.driverId ? 1 : 0) : 0;
    const self = order.findIndex((c) => c.isPlayer);
    return { podium: order.slice(0, 3).filter(ok).map((c) => ({ car: c, pos: order.indexOf(c) + 1 })),
      player: self >= 0 ? { car: order[self], pos: self + 1,
        out: out(order[self]) || (order[self].classified === false ? "NC" : null), points: scored(order[self], self) } : null };
  }

  function render(G, order, options) {
    if (!order.length) return null;
    const el = Dom.el, o = options || {}, data = summary(order, o);
    const story = part("section", "story");
    story.setAttribute("aria-label", o.watched ? "Race classification" : G.practice ? "Practice session result" : "Your race story");
    const head = part("div", "head");
    if (G.practice && !o.watched) {
      head.appendChild(el("strong", "", "Practice complete"));
      const p = data.player;
      head.appendChild(el("span", "", "Unscored session" + (p ? " · " + (p.out || "P" + p.pos) : "")));
    } else if (data.player && !o.watched) {
      const p = data.player, placed = placeLabel(p.car, p.out, p.pos), pt = " · " + p.points + " point" + (p.points === 1 ? "" : "s");
      head.append(el("strong", "", p.out && !(placed && p.pos <= 3) ? "A tough finish" : p.pos === 1 ? "Race winner" : p.pos <= 3 ? "On the podium" : "Across the line"),
        el("span", "", p.out === "NC" ? "NC · 0 points" : placed ? placed + pt : p.out ? outLabel(p.out) + (p.points ? pt : "") : "P" + p.pos + pt));
      if (G.careerSettlement && G.careerSettlement.obj) head.appendChild(el("span", "", G.careerSettlement.obj.done
        ? "Round objective achieved" : "Round objective missed"));
    } else head.appendChild(el("strong", "", "At the chequered flag"));
    story.appendChild(head);
    // A duel is a benchmark; practice carries no scored podium.
    if (order.length >= 3 && !o.duel && !G.practice && data.podium.length) {
      const podium = part("ol", "podium");
      podium.setAttribute("aria-label", "Podium classification");
      for (const p of data.podium) {
        const car = p.car, tile = el("li");
        tile.style.setProperty("--podium-place", String(p.pos));
        if (car.team && car.team.color) tile.style.setProperty("--career-team", G.cssCol(podiumBar(car.team)));
        tile.append(el("span", "", "P" + p.pos), el("strong", "", car.code || car.name),
          el("span", "", car.name || ""), el("small", "", car.team ? car.team.name || "" : ""));
        podium.appendChild(tile);
      }
      story.appendChild(podium);
    }
    return story;
  }

  return { summary, render, outLabel, placeLabel, podiumBar };
})();
Object.freeze(ResultsStory);
