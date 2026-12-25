/* Apex 26 — the career guide's COPY (LAZY_CAREER_UI, #9277 m1): HOW CAREER WORKS and HOW MY TEAM WORKS, and the
 * two modes-screen cards that open them. Data only — sections are { title, paras } (a string is a paragraph, a
 * [key, value] pair a row); CareerScreen (career-ui.js) builds the folds. Carved verbatim out of career-ui.js.
 * Every figure is read from the rules at call time, so no eval-time edge. */
const CareerGuide = (function () {
  "use strict";

  // The modes-screen card under each mode's slots: its line and the guide it opens.
  const CARD = Object.freeze({
    driver: Object.freeze({ line: "Contracts, money, upgrades and the climb", cta: "HOW CAREER WORKS" }),
    myteam: Object.freeze({ line: "Money, the hire, the car you build", cta: "HOW MY TEAM WORKS" }),
  });

  // TWO documents, not one with caveats. A driver career and MY TEAM share a
  // core but are different games — you are paid or you pay, you are hired or you
  // hire — and a guide that hedged between them would describe neither.
  //
  // Every figure below is READ FROM THE RULES (Career.PRIZE, RESEARCH_MULT,
  // BUDGET_MULT, OBJ_BONUS, Career.SLOTS, the free-agent asks, the grid from Teams.LIST and the
  // cap rungs from Career.state().budgetMax), never typed out.
  // A guide that quotes the economy is a guide that goes stale the first time
  // the economy is tuned, and a wrong number here is worse than no number.
  const guideSection = (title, paras) => ({ title, paras });

  const cr = (n) => `${I18n.n(n)} cr`;

  // The grid and the cap, read at call time (#12467 D2). A driver takes a seat on a real team; MY TEAM adds one.
  const ONES = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven",
    "twelve", "thirteen", "fourteen", "fifteen", "sixteen", "seventeen", "eighteen", "nineteen"];
  const TENS = ["", "", "twenty", "thirty", "forty", "fifty", "sixty", "seventy", "eighty", "ninety"];
  const words = (n) => (n < 20 ? ONES[n] : n < 100 ? TENS[Math.floor(n / 10)] + (n % 10 ? "-" + ONES[n % 10] : "") : String(n));
  const ORD = { one: "first", two: "second", three: "third", five: "fifth", eight: "eighth", nine: "ninth", twelve: "twelfth" };
  const nth = (n) => words(n).replace(/([a-z]+)$/, (w) => ORD[w] || (w.endsWith("y") ? w.slice(0, -1) + "ieth" : w + "th"));
  const realTeams = () => Teams.LIST.filter(Teams.isReal).length;
  // MY TEAM is the grid slot after every real team; shared by the guide and the mode blurbs (#12869 R8).
  function customTeamOrdinal() { return nth(realTeams() + 1); }
  const gridLen = (my) => 2 * (realTeams() + (my ? 1 : 0));
  // Career.state().budgetMax: the RAISE THE CAP rungs; null outside a career, and the copy then states no count.
  const capRaises = () => { const st = Career.state(); return st && Number.isFinite(st.budgetMax) ? st.budgetMax : null; };
  const raiseRow = () => { const k = capRaises(); return k == null ? "from the hub" : `${words(k)}, from the hub`; };
  const raiseTimes = () => { const k = capRaises(); return k == null ? "" : ` ${k === 1 ? "once" : words(k) + " times"}`; };

  function sharedSections(my) {
    const out = [];
    out.push(guideSection("QUALIFYING", [
      "Every championship round qualifies before it races, and the sheet IS the "
      + "grid — there is no fixed starting slot to climb from.",
      "DRIVE MY LAP gives you one out-lap and one flying lap, alone on track, "
      + "with nothing to overtake and nothing to avoid. SIMULATE takes the time "
      + "the model gives you and goes straight to the grid.",
      "The rest of the field is not driven, it is modelled — the same grip, "
      + "acceleration and braking your own car obeys, over the same corners. So a "
      + "lap you drive and a lap they are given are on one scale, and a good lap "
      + "genuinely gains you places.",
      "A driver who is not consistent is not slower on average — they are less "
      + "likely to put the whole lap together on the one run that counts.",
    ]));
    out.push(guideSection("THE GRID YOU RACE", [
      `The ${words(gridLen(my) - 1)} other drivers are not interchangeable. Each has five `
      + `ratings — ${DriverRatings.AXES.join(", ")} — and they decide who is `
      + "quick, who defends well, who keeps it clean, and who is repeatable.",
      "CONSISTENCY is a spread, not a speed. A rookie is not slower than a "
      + "veteran of the same pace, just harder to predict.",
      "The CAR still matters more than the driver, as it does in the sport. But "
      + "the gap between the best and worst driver is real enough that a good one "
      + "in a midfield car can beat a poor one in a better car.",
      "Ratings drift over a career. Young drivers improve, veterans slip, and a "
      + "season that beat what the car deserved counts for more than a title in "
      + "the best car on the grid.",
    ]));
    out.push(guideSection("POINTS AND THE SEASON", [
      ["Rounds in a season", String(Career.roundsTotal ? Career.roundsTotal() : Tracks.SEASON.length)],
      [`Points, P1 down to P${Teams.POINTS.length}`, Teams.POINTS.join(" · ")],
      "Two championships run at once: the DRIVERS', which is you, and the "
      + "CONSTRUCTORS', which is both of your team's cars added together.",
      "When the calendar runs out the year is closed off, the grid develops over "
      + "the winter, and the next season opens. Everything you own and everything "
      + "you have earned carries over — that is the long arc.",
    ]));
    out.push(guideSection("RELIABILITY", [
      "A race setting, and it ships OFF. Turn it on and cars stop — "
      + (Reliability.REASONS.filter((r, i, a2) => a2.indexOf(r) === i)
          .map((r) => (/^[aeiou]/i.test(r) ? "an " : "a ") + r).join(", ")) + ".",
      ["Risk per race, best car to worst",
        `${Math.round(Reliability.TIER_RISK[0] * 100)}% – `
        + `${Math.round(Reliability.TIER_RISK[Reliability.TIER_RISK.length - 1] * 100)}%`],
      ["LOW", "half those odds"],
      "Two things buy the risk down: developing the team, and what you have spent "
      + "on the ENGINE and GEARBOX. So money buys finishes as well as lap time.",
      "A retirement short of 90% of the winner's laps is not classified and scores "
      + "nothing; a late one is classified on laps completed and paid its place. Either "
      + "way it fails a CLEAN RACE brief — a car in the barriers on lap "
      + "two has not completed anything.",
      "Whether a car stops is decided at the green light, not while you drive, so "
      + "it is never a reaction to how your race is going.",
    ]));
    out.push(guideSection("RACE SETTINGS", [
      "Reachable on the way to every weekend. Race length, weather, time of day, "
      + `AI difficulty (${Object.keys(PhysicsConsts.DIFF).join(" / ")}) and `
      + "reliability.",
      "They change the weekend, never the economy: prize money is paid on where "
      + "you finished, whatever length or weather you chose to finish in.",
    ]));
    return out;
  }

  function driverGuide() {
    const out = [];
    out.push(guideSection("THE IDEA", [
      "You are a driver, not a team. You sign for whoever will have you — which "
      + "at the start is the back half of the grid — and the whole mode is the "
      + "climb out of it.",
      "Every round pays, and every round is scored against what your CAR should "
      + "have managed. Beating a bad one counts for more than cruising in a good "
      + "one.",
    ]));
    out.push(guideSection("A WEEKEND", [
      "The calendar decides where you race, so there is no track to pick — press "
      + "GO RACING and the weekend starts.",
      "QUALIFYING comes first. Drive the flying lap yourself, or take the "
      + "simulated time and go straight to the grid. Either way the sheet IS the "
      + "grid: no more starting twelfth every time.",
      "Then the race. Afterwards the results screen shows exactly what the round "
      + "paid — every figure, and the balance it leaves you on.",
    ]));
    out.push(guideSection("MONEY", [
      "Credits are the same units the garage prices parts in, so a result "
      + "converts straight into most of a new front wing.",
      ["Win a race", cr(Career.PRIZE[0])],
      ["Podium", `${cr(Career.PRIZE[2])} – ${cr(Career.PRIZE[1])}`],
      ["Last place", cr(Career.prizeFor(gridLen(false)))],
      ["Meet the round's brief", `+${cr(Career.OBJ_BONUS)}`],
      ["Salary, per round", "your contract"],
      "Finishing last still pays. A career that can go bankrupt in one bad "
      + "weekend stops being worth playing.",
      "A worse car pays you MORE to sign it. That is the mechanism that stops a "
      + "first season being unwinnable: the seat you can actually get is also the "
      + "one that funds your first upgrades.",
    ]));
    out.push(guideSection("UPGRADING THE CAR", [
      "The garage is the R&D tree. Every part you do not own yet shows a RESEARCH "
      + "price; buy it once and it is yours for good, free to fit and unfit from "
      + "then on.",
      ["Research costs", `${Career.RESEARCH_MULT}x the part's price`],
      ["You may FIT", "your team's own works car, at level 0"],
      ["Cap upgrades", raiseRow()],
      "Two limits, on purpose. Your BALANCE is what you can spend; the FITTED CAP "
      + "is what you may run at once. You will own more than you can fit, so "
      + `every weekend is a choice about which car to bring. RAISE THE CAP${raiseTimes()} `
      + "to widen that choice — it is the only way a fully researched "
      + "garage turns into lap time.",
    ]));
    out.push(guideSection("THE FACTORY", [
      "The one upgrade that never runs out. Each level permanently cuts what "
      + "every future part costs to research, so money still buys progress long "
      + "after you own the parts you actually wanted.",
      ["Levels", String(Career.FACILITY_MAX)],
      ["At the top", `−${Math.round(Career.FACILITY_DISCOUNT_MAX * 100)}% on all research`],
    ]));
    out.push(guideSection("YOUR SEAT AND YOUR TEAM-MATE", [
      "You replace one of your team's two real drivers. The other one stays, and "
      + "they are the benchmark the whole mode measures you against — most race "
      + "briefs are about beating them, and a contract is easier to earn from the "
      + "seat that is beating the one next to it.",
      "The LEAD seat and the SECOND seat are the same car. What differs is who "
      + "you are being compared with.",
      "You can change teams at the end of a season, never during one. A contract "
      + "is a contract.",
    ]));
    out.push(guideSection("THE BRIEF", [
      "One objective a round — finish above a position, beat your team-mate, "
      + "out-qualify them, score points, or keep it clean. It pays, and it moves "
      + "your reputation either way.",
      "The brief is fixed for the round. It cannot be rerolled by leaving and "
      + "coming back.",
    ]));
    out.push(guideSection("REPUTATION AND CONTRACTS", [
      "Reputation is what the paddock thinks. It rises when you beat what the car "
      + "should have done and when you hit your briefs, and it falls when you do "
      + "not.",
      "WHO WOULD SIGN YOU on the hub is the ladder: every tier of team, and what "
      + "each of them wants to see before they will talk to you. Clear a bar and "
      + "that tier makes an offer at the end of the year.",
      "MOVING re-seeds your garage from the new team's car: you do not take your "
      + "parts with you. RENEWING keeps everything you built. Loyalty is not "
      + "punished.",
    ]));
    out.push(guideSection("YOUR PROMISE", [
      "When you sign, you say where you will finish. The middle option is the "
      + "finish the team expects from that car; you can promise less and be "
      + "judged gently, or promise more and be judged hard.",
      "It pays in reputation, not money — which is the currency that decides "
      + "which seats open next winter. Miss an ambitious promise and you fall "
      + "further down the ladder than you would have from a modest one.",
      "The promise is fixed for the life of the contract. Changing the picker "
      + "sets what your NEXT deal is signed at.",
    ].concat(Career.AMBITION.map((a) => [
      a.name,
      (a.delta === 0 ? "the expected finish"
        : a.delta < 0 ? `${-a.delta} better` : `${a.delta} softer`)
      + ` · \u00b1${a.rep} REP · −${a.mv} value if missed`,
    ]))));
    out.push(guideSection("THE WINTER", [
      "Drivers develop. Young ones get quicker, veterans slip, and a season that "
      + "beat the car counts for more than a title in the best one.",
      "Teams move too — the order you learned last year will not be this year's. "
      + "A team that gets ahead does not stay ahead for free.",
      "A seat or two changes hands, and the end-of-season sheet tells you which. "
      + "Enough that the grid feels alive; few enough that it is still the grid "
      + "you know.",
    ]));
    return out.concat(sharedSections(false));
  }

  function myTeamGuide() {
    const asks = Career.freeAgents().map((a) => a.ask);
    const lo = Math.min(...asks), hi = Math.max(...asks);
    const kinds = Career.SPONSOR_KINDS;
    const payHi = Math.max(...kinds.map((k) => k.pay));
    const payLo = Math.min(...kinds.map((k) => Math.round(k.pay / k.window)));
    const out = [];
    out.push(guideSection("THE IDEA", [
      `You own the ${customTeamOrdinal()} team, and you drive one of its two cars. The other `
      + "seat is a driver you hire and pay.",
      "So there are two championships in play at once: yours, and the "
      + "constructors' — which your team-mate scores in as well as you.",
    ]));
    out.push(guideSection("A WEEKEND", [
      "The same as any other: qualifying, then the race. Your team-mate qualifies "
      + "and races alongside you, and their result is yours too.",
      "Afterwards the results screen breaks down exactly what the round paid — "
      + "prize money for both cars, your sponsor, and the wages going out.",
    ]));
    out.push(guideSection("MONEY", [
      "You start with more than a driver does, and it has to go further: the car "
      + "is yours to build and the wage bill is yours to pay.",
      ["Starting balance", cr(Career.START_MONEY.myteam)],
      ["Win a race", cr(Career.PRIZE[0])],
      ["Meet the round's brief", "+" + cr(Career.OBJ_BONUS)],
      ["Your driver's wage (new signing), per round", cr(lo) + " – " + cr(hi)],
      "Prize money counts every finish, not just yours — two cars in the points "
      + "is two payments.",
    ]));
    out.push(guideSection("SPONSORS", [
      "A driver is paid a salary. An owner is paid by sponsors, and that is the "
      + "income the two modes do not share.",
      "A sponsor is a brief over SEVERAL rounds rather than one — score this many "
      + "points across five weekends, get both cars home in the points, keep the "
      + "season clean. The round brief asks how a weekend went; a sponsor asks "
      + "how the season is going, which is what a team principal is judged on.",
      ["Each deal pays", cr(payLo) + " – " + cr(payHi)],
      "Meet the target across the window — on the usual points deal a mid-table "
      + "team needs ten. When the finale cuts a window short, the ask and the "
      + "payout shrink with it. The hub shows the deal you are on and how far "
      + "through it you are.",
    ]));
    out.push(guideSection("THE DRIVER YOU HIRE", [
      "This is the choice the mode is built on. A quick driver scores "
      + "constructors' points you keep and pushes you every weekend; a cheap one "
      + "leaves you the money to build a better car.",
      ["Cheapest on the market", cr(lo) + " a round"],
      ["Dearest", cr(hi) + " a round"],
      "The wage comes off your BALANCE, never off the cap on what you may fit. "
      + "So hiring well costs you upgrades — not legality.",
    ]));
    out.push(guideSection("THEIR CONTRACT RUNS OUT", [
      "At the end of a season your driver's deal expires and they tell you what "
      + "they want for the next one. A season that beat the car costs you more; a "
      + "season that did not costs you less.",
      "Take it, or let them go and sign somebody else from the market — the seat "
      + "is yours either way.",
      "And occasionally you lose them. A driver who was genuinely quicker than "
      + "your car deserved gets looked at by the rest of the grid, and sometimes "
      + "simply goes. That only ever happens to a driver who OUTPERFORMED.",
      "The season cannot start with an empty car, so this is settled before you "
      + "go racing.",
    ]));
    out.push(guideSection("BUILDING THE CAR", [
      "You start with a startup team's car, not a works one: slower than the "
      + "grid, and entirely yours to fix.",
      ["Research costs", Career.RESEARCH_MULT + "x the part's price"],
      ["Your fitted cap", "your team's own works car, at level 0"],
      ["Cap upgrades", raiseRow()],
      "Buy a part once and it is yours for good. You will own more than you can "
      + "fit at one time, which is the point: the car you bring to a circuit is a "
      + `decision, not an inventory. RAISE THE CAP${raiseTimes()} to widen it.`,
      "Both cars run your build.",
    ]));
    out.push(guideSection("THE FACTORY", [
      "The one upgrade that never runs out. Each level permanently cuts what "
      + "every future part costs to research, so a well-run team keeps converting "
      + "money into progress long after the obvious parts are bought.",
      ["Levels", String(Career.FACILITY_MAX)],
      ["At the top", `−${Math.round(Career.FACILITY_DISCOUNT_MAX * 100)}% on all research`],
    ]));
    out.push(guideSection("DEVELOPING THE TEAM", [
      "The team itself has a level, separate from the car you bolt together. It "
      + "moves with results across a whole season, not with one weekend.",
      "A team that finishes above what its car should manage climbs; one that "
      + "finishes below slides back. Half of whatever you have gained evaporates "
      + "every winter, so nothing you build stays built for free.",
      "Team development is also what buys down your retirement risk once "
      + "RELIABILITY is on — a better-run team stops breaking.",
      "THE CAR card on the hub shows where you stand.",
    ]));
    out.push(guideSection("NOBODY CAN SIGN YOU", [
      "You own the constructor, so no team offers you a seat and no contract runs "
      + "out from under you. The only way out is to start a different career.",
      "What does change is the team itself: develop it and it climbs, neglect it "
      + "and it slides back toward where it started.",
    ]));
    return out.concat(sharedSections(true));
  }

  // The two shared rules, said once at the foot of both.
  function goodToKnow() {
    return guideSection("GOOD TO KNOW", [
      ["Save slots", Career.SLOTS + " for this mode, " + (Career.SLOTS * Career.FLAVOURS.length) + " in all"],
      ["Progress saves", "after every round"],
      "The two modes keep SEPARATE slots, so a driver career and a team can run "
      + "side by side and neither costs the other room.",
      // No count here: the row above states it from Career.SLOTS (#11282 H2).
      "SAVE CAREER FILE on the CAREER MODES screen backs up every slot of both "
      + "modes and which one is live. Settings and garage builds stay in their own files.",
      "EXTRA FUNDS on the hub is a deliberate cheat, off unless you turn it on. It "
      + "stops money being the constraint — but it does NOT raise the cap on what "
      + "you may fit, so the car is still a choice.",
      "Your career car and your free-play car are separate builds. Nothing you do "
      + "here changes a Grand Prix or a Time Trial, and nothing there changes this.",
    ]);
  }

  // The whole guide for one flavour, in reading order.
  function sections(flavour) {
    return (flavour === "myteam" ? myTeamGuide() : driverGuide()).concat(goodToKnow());
  }

  return Object.freeze({ CARD, sections, customTeamOrdinal });
})();
