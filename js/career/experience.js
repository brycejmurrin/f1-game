/* Apex 26 — CareerExperience: race brief, real season story and management
 * navigation. Presentation only: reads the active career, never writes a save. */
const CareerExperience = (function () {
  "use strict";

  function part(tag, name) {
    const node = Dom.el(tag); node.setAttribute("data-career-part", name); return node;
  }

  // Cumulative, from c.tally: c.history is only the last HISTORY_MAX seasons.
  // A career without one (a hand-built object) sums what history it has.
  // That sum is Career.tallyOf, read at call time. A VM that loads this file
  // without Career (career-experience.test.mjs boots dom.js + this file +
  // results-story.js, and stubs Career without tallyOf) keeps the same inline sum.
  function historyTally(history) {
    return {
      seasons: history.length,
      wins: history.reduce((n, h) => n + (h.wins || 0), 0),
      podiums: history.reduce((n, h) => n + (h.podiums || 0), 0),
      titles: history.filter((h) => h.pos === 1).length,
      cTitles: history.filter((h) => h.cPos === 1).length,
    };
  }
  function totals(c) {
    const history = c && Array.isArray(c.history) ? c.history : [];
    const results = c && Array.isArray(c.results) ? c.results : [];
    const tally = c && c.tally && typeof c.tally === "object" ? c.tally
      : (c && typeof Career !== "undefined" && Career.tallyOf ? Career.tallyOf(c) : historyTally(history));
    // A partial tally counts a missing or non-number field as 0, never NaN (#10290 C8).
    const n = (k) => (Number.isFinite(tally[k]) ? tally[k] : 0);
    return {
      wins: results.filter((r) => r.p === 1).length + n("wins"),
      podiums: results.filter((r) => r.p > 0 && r.p <= 3).length + n("podiums"),
      titles: n("titles"),
      teamTitles: n("cTitles"),
      // Rollover counted an ended career's last season (G253).
      seasons: n("seasons") + (c && !(c.ended && !results.length) ? 1 : 0),
    };
  }

  const GARAGE_IDLE = Object.freeze({ active: false });
  function garageMetadata() {
    if (typeof Career === "undefined" || !Career.inCareer()) return GARAGE_IDLE;
    const c = Career.data(), st = Career.state();
    if (!c || !st) return GARAGE_IDLE;
    return Object.assign({ active: true, teamId: c.team, year: c.year,
      facility: st.facility, facilityMax: Career.FACILITY_MAX,
      discount: st.facilityDiscount, points: c.season.pts[c.team + ":" + c.seat] || 0,
    }, totals(c));
  }

  function calendar(c, tracks) {
    const results = new Map(((c && c.results) || []).map((r) => [r.r, r]));
    const round = c && c.season ? c.season.round : 0;
    return (tracks || []).map((t, i) => ({ track: t, round: i + 1,
      state: i < round ? "complete" : i === round ? "next" : "future",
      result: results.get(i) || null,
    }));
  }

  // The calendar the career STAMPED at its season start (Career.calendar), else the shipped one.
  function seasonCal() { return typeof Career !== "undefined" && Career.calendar ? Career.calendar() : Tracks.SEASON; }

  function raceBrief(G, c, st, team) {
    const el = Dom.el, t = seasonCal()[c.season.round];
    const card = el("section", "cr-card cr-nextrace");
    card.id = "cr-nextrace";
    if (!t) return card;
    if (team) card.style.setProperty("--career-team", G.cssCol(team.color));
    const image = el("img");
    image.src = "assets/stills/" + t.id + ".webp";
    image.alt = (t.name || t.id || "Next race") + " circuit";
    image.loading = "lazy"; image.decoding = "async";
    image.onerror = () => { image.hidden = true; };
    const body = el("div");
    body.append(el("div", "cr-nr-round", "ROUND " + (c.season.round + 1) + " OF " + st.rounds),
      el("h3", "cr-nr-name", t.name), el("p", "cr-nr-country", (typeof SeasonCal !== "undefined" && SeasonCal.gpName ? SeasonCal.gpName(t, seasonCal().map((x) => x.id)) : t.gp) || t.country || ""));
    // A " · " ends each fact but the last, so the row reads as separate facts in copy and to a screen
    // reader, not "5.3 km Australia Alpine" (#14164). It rides inside the fact, not a span of its own:
    // a separate item would take the flex gap on both sides and could wrap alone onto a phone row.
    const facts = part("div", "facts");
    const fact = (text) => {
      const prev = facts.children[facts.children.length - 1];
      if (prev) prev.textContent += " · ";
      facts.appendChild(el("span", "", text));
    };
    if (t.lengthKm) fact(t.lengthKm + " km");
    if (t.country) fact(t.country);
    fact("Your team · " + (team ? team.name : c.team));
    const objective = st.obj;
    if (objective) {
      const brief = part("p", "objective");
      brief.append(el("strong", "", "Objective"), el("span", "", Career.objectiveLabel(objective)));
      body.appendChild(brief);
      if (Career.objectiveLocked()) {
        body.appendChild(el("p", "cr-note", "Locked for this weekend"));
      } else {
        const change = el("button", "sel-chip", "CHANGE OBJECTIVE");
        change.type = "button";
        change.setAttribute("aria-controls", "cr-objective-choices");
        change.onclick = () => {
          const choices = G.$("cr-objective-choices");
          (choices?.querySelector('[aria-pressed="true"]') || choices)?.focus();
        };
        body.appendChild(change);
      }
    }
    body.appendChild(facts);
    card.append(body, image);
    return card;
  }

  // THE ROUND'S BRIEF, LIVE, for the pause card (js/ui/experience.js raceBrief):
  // "OBJECTIVE · TARGET P6 · NOW P8". The verdict is Career.objectiveMet on the
  // ctx settleRound builds — the live order for the finish order — so the card
  // and the results sheet cannot disagree about what the brief asks. A points
  // brief reads the full points table (a shortened race pays SeasonCal's).
  // objectiveFor(round) is the pure draw (no save write), and "" outside a
  // career race, quali reading the brief alone.
  //
  // Mid-race G.ranked drops retirements (game.js). Settlement uses
  // RaceControl.classify, which keeps classified DNFs in the order by laps.
  // When anyone has retired, sort the full field by progress (frozen at park)
  // so a DNF mate ahead of the player is not "last by absence" (beatMate would
  // read ON TARGET the moment they park). With no retirements keep G.ranked's
  // stable insertion order.
  function raceOrder(G) {
    const ranked = G.ranked || [], cars = G.cars || [];
    if (!cars.length) return ranked.slice();
    let anyRetired = false;
    for (let i = 0; i < cars.length; i++) if (cars[i] && cars[i].retired) { anyRetired = true; break; }
    if (!anyRetired && ranked.length) return ranked.slice();
    return cars.slice().sort((a, b) => (b.prog || 0) - (a.prog || 0) || (b.lap || 0) - (a.lap || 0));
  }
  function objectiveStatus(G) {
    if (typeof Career === "undefined" || !Career.inCareer() || !Career.objectiveMet) return "";
    const c = Career.data(), p = G.player;
    if (!c || !c.season || !p || G.timeTrial || G.practice) return "";
    const o = Career.objectiveFor(c.season.round), label = o ? Career.objectiveLabel(o).toUpperCase() : "";
    if (!label) return "";
    if (G.session !== "race") return "OBJECTIVE · " + label;
    const order = raceOrder(G), at = (car) => order.indexOf(car) + 1 || order.length + 1;
    const pos = at(p), mate = (G.cars || []).find((car) => car !== p && car.team && car.team.id === c.team);
    // Same scored gate as settleRound: a stamped classified DNF keeps points;
    // mid-race (classified unset) a retirement scores nothing. The live
    // projection reads the FULL table (run = null): shortRun mid-race pays
    // nothing under 2 laps and a reduced column up to 75 %, so a P1 on lap 1
    // would read NOT YET. Settlement (scoreRound) still uses the short table.
    const run = null;
    const base = (typeof Teams !== "undefined" && Teams.POINTS) || [];
    const table = (typeof SeasonCal !== "undefined" && SeasonCal.payTable)
      ? SeasonCal.payTable(base, "race", run) : base;
    const pts = Career.scored(p) ? (table[pos - 1] || 0) : 0;
    const met = Career.objectiveMet(o, { pos, pts, player: p, mate, matePos: mate ? at(mate) : 0 });
    if (o.type === "finish") return "OBJECTIVE · TARGET P" + o.value + " · NOW P" + pos + (met ? " ✓" : "");
    if (o.type === "clean") return "OBJECTIVE · " + label + (met ? " · CLEAN SO FAR" : " · MISSED");
    if (o.type === "outQualMate") return "OBJECTIVE · " + label + (met ? " ✓" : " · MISSED");
    return "OBJECTIVE · " + label + (met ? " · ON TARGET" : " · NOT YET");
  }

  function seasonStory(G, c, st, team) {
    const el = Dom.el, story = part("section", "story");
    story.setAttribute("aria-label", "Your season story");
    if (team) story.style.setProperty("--career-team", G.cssCol(team.color));
    story.appendChild(el("h3", "sel-label", c.year + " SEASON STORY"));
    const cal = seasonCal();
    const completed = Math.min(c.season.round, cal.length);
    story.appendChild(el("p", "cr-note", completed + " of " + cal.length + " rounds complete"));
    const rail = part("ol", "calendar");
    rail.setAttribute("aria-label", "Season calendar and results");
    for (const item of calendar(c, cal)) {
      const tile = el("li");
      tile.dataset.stage = item.state;
      if (item.state === "next") tile.setAttribute("aria-current", "step");
      tile.append(el("span", "", "R" + item.round), el("strong", "", item.track.name));
      const r = item.result;
      tile.appendChild(el("span", "", r ? (r.dnf ? "DNF" : "P" + r.p) + " · " + (r.pts || 0) + " pts"
        : item.state === "next" ? "NEXT RACE" : item.state === "complete" ? "Complete" : "Upcoming"));
      rail.appendChild(tile);
    }
    story.appendChild(rail);
    const milestones = part("div", "milestones");
    // MY TEAM has no contract to run down.
    if (c.deal && c.flavour !== "myteam") {
      const contract = el("div");
      contract.append(el("strong", "", "Contract"), el("span", "", Career.goalLabel(c.deal.goal)),
        el("small", "", c.deal.left + (c.deal.left === 1 ? " season remaining" : " seasons remaining")));
      milestones.appendChild(contract);
    }
    if (st.era) {
      const rules = el("div");
      const categories = st.era.cats.map((id) => {
        const cat = typeof Parts !== "undefined" ? Parts.CATALOG.find((p) => p.id === id) : null;
        return cat ? cat.label : id;
      });
      rules.append(el("strong", "", st.era.name), el("span", "", categories.length
        ? "Regulated: " + categories.join(", ") : "No restricted categories"),
        el("small", "", st.era.left + (st.era.left === 1 ? " season until the next regulations" : " seasons until the next regulations")));
      milestones.appendChild(rules);
    }
    story.appendChild(milestones);
    return story;
  }

  function clear(G) {
    const nav = G.$("cr-header").querySelector("[data-career-nav]");
    if (nav) nav.remove();
  }

  function mount(G, c, st, team) {
    const el = Dom.el, left = G.$("cr-left"), right = G.$("cr-right");
    right.insertBefore(seasonStory(G, c, st, team), right.firstChild);
    clear(G);
    const nav = part("nav", "nav");
    nav.setAttribute("data-career-nav", "");
    nav.setAttribute("aria-label", "Career management");
    const heading = (text) => [left, right].flatMap((p) => Array.from(p.querySelectorAll("h3")))
      .find((h) => h.textContent === text);
    const destinations = [
      ["Race brief", G.$("cr-nextrace") || heading("THIS ROUND")],
      ["Calendar", right.querySelector("[data-career-part=story]")],
      ["Development", heading("THE CAR")],
      ["Team & contract", heading(c.flavour === "myteam" ? "THE TEAM" : "CONTRACT")],
      ["Career record", heading("CAREER RECORD")],
    ];
    for (const [label, target] of destinations) {
      if (!target) continue;
      const button = el("button", "sel-chip", label);
      button.type = "button";
      button.onclick = () => {
        for (const sibling of nav.children) sibling.removeAttribute("aria-current");
        button.setAttribute("aria-current", "location");
        // The panes have independent scroll ownership. scrollIntoView resolves
        // the owning pane, works when stacked, and never steals keyboard focus.
        target.scrollIntoView({ block: "start", behavior: "instant" });
        if (typeof ScrollFade !== "undefined") ScrollFade.refresh();
      };
      nav.appendChild(button);
    }
    G.$("cr-header").appendChild(nav);
  }

  return { totals, calendar, garageMetadata, raceBrief, objectiveStatus, mount, clear };
})();
Object.freeze(CareerExperience);
