/* The announcer's SCRIPT: every line it can say, as pure text (#9273 m1, from js/audio/announcer.js).
 * An object in, {text, prio} rows or strings out; no speech, no timers, no G. js/audio/announcer.js
 * fits these rows to the flyby budget and speaks them. Reads two globals, both at call time:
 * M4.isNight (js/core/mat4.js) and CircuitLore (js/data/circuit-lore.js, typeof-guarded). */
"use strict";
var AnnouncerScript = (function () {
  // ── THE SCRIPT ───────────────────────────────────────────────────────────
  // TWO SOURCES, IN THEIR OWN LANES.
  //
  // DERIVED for anything a measurement gives: length, corners, laps, relief,
  // whether the lights are on. Nothing falls out of step with the def it
  // describes, and a circuit added tomorrow gets those clauses for free.
  //
  // AUTHORED for character (js/data/circuit-lore.js). No measurement yields
  // "Eau Rouge" or "thin air at two thousand metres", and a welcome built from
  // numbers alone says the same shape of thing about fifty-two circuits. The
  // failure this file's first version feared — "written for the six somebody
  // bothered and missing on the rest" — is answered by a test that asserts the
  // lore keys ARE the circuit ids, both ways, rather than by going without.
  //
  // AND THE SESSION. The same paragraph was read before a wet qualifying hour,
  // a duel with a legend and a dry Grand Prix; the only thing that moved was
  // one line about the weather. Every clause below that can change with the
  // session does.

  const ORDINAL_COUNTRY = /^(netherlands|united states|usa|uk|united kingdom|emirates|philippines)$/i;

  /** A def's own string, as a broadcast would say it.
   *
   *  TWO FIXES, AND ONLY ONE IS COSMETIC. Every `gp` in js/circuits/ ends in
   *  "GP" because that is what fits a chip on the picker — and RadioVoice's
   *  speakable() lowercases any token it does not recognise, so "Italian GP"
   *  reached the synth as "italian g p": two letters where the whole point of
   *  the clause is the name of the race. Caught by printing the script live.
   *
   *  Every `name` is ALL CAPS for the same picker. That one is only about the
   *  PRINTED script in the flyby editor — speakable() lowercases it either way,
   *  so the synth never heard the shouting — but an authoring panel that prints
   *  "This is MONZA" reads as a placeholder. Title-cased only when the WHOLE
   *  string is caps, which is what makes "RED BULL RING" work where a
   *  word-length rule would have left it alone. */
  function broadcast(s) {
    let out = String(s == null ? "" : s).trim();
    if (/^[A-Z0-9'\u2019\-. ]+$/.test(out) && /[A-Z]{2}/.test(out)) {
      out = out.replace(/[A-Z]+/g, (w) => w.charAt(0) + w.slice(1).toLowerCase());
    }
    return out.replace(/\bGP\b/g, "Grand Prix");
  }

  /** "Spain" -> "in Spain"; "Netherlands" -> "in the Netherlands". */
  function inCountry(country) {
    if (!country) return "";
    return ORDINAL_COUNTRY.test(country) ? "in the " + country : "in " + country;
  }

  /** One clause about what the lap IS, from numbers the build already has.
   *  Corners per kilometre separates a stop-start circuit from a fast one far
   *  better than corner count alone, which just tracks length. */
  function character(km, turns, relief) {
    const density = km > 0 && turns > 0 ? turns / km : 0;
    const bits = [];
    // THE THRESHOLDS ARE MEASURED OFF THE CALENDAR, not picked round. Corners
    // per kilometre, from the same count the loading card shows: Monza 1.9,
    // Spa 2.7, Bahrain 2.8, Silverstone 3.1, Suzuka 3.1, Jeddah 4.4, Monaco 5.7.
    // 4.0 puts the street circuits on their own and 2.5 keeps Monza out of the
    // middle band — the two cuts the calendar actually has.
    if (density >= 4.0) bits.push("a tight, technical lap");
    else if (density >= 2.5) bits.push("a lap that mixes rhythm with hard braking");
    else if (density > 0) bits.push("a fast, flowing lap");
    if (relief >= 40) bits.push("and it climbs and falls more than " + Math.round(relief / 10) * 10 + " metres on the way round");
    else if (relief >= 15) bits.push("over noticeably rolling ground");
    return bits.join(" ");
  }

  /** The authored row for this circuit, or an empty one. Guarded on the global
   *  because the node suites load this file without js/data/circuit-lore.js. */
  function loreFor(id) {
    try {
      if (typeof CircuitLore !== "undefined" && CircuitLore && CircuitLore.forId) return CircuitLore.forId(id) || {};
    } catch (_) { /* a partial load */ }
    return {};
  }

  /** What the SESSION is, as the last thing said before the lights.
   *
   *  It is the last line on purpose: "Let's go racing" is the cue the player is
   *  waiting for, and a welcome that ends on a fact about tarmac ends on the
   *  wrong beat. Every branch here is a state js/game.js already tracks and
   *  none of it reached this script before — the same paragraph was read for a
   *  qualifying hour, a duel and a Grand Prix. */
  function sessionLine(info, laps) {
    const legend = String(info.duelLegend || "").trim();
    if (info.duel) {
      return legend
        ? "A duel with " + broadcast(legend) + ". Just the two of you, and no one else on the road."
        : "A duel. Just the two of you, and no one else on the road.";
    }
    if (info.session === "tt") return "Time trial. You against the clock, and nothing else counts.";
    if (info.session === "quali") {
      return info.practice
        ? "Qualifying practice. Find the lap, and nothing here goes on the record."
        : "Qualifying. One lap is all you get, and it sets the grid.";
    }
    if (info.practice) return "Practice. Nothing here goes on the record — use it.";
    // A REAL RACE from the Data Hub (js/race/real-race.js intro()): a replay is
    // watched, not raced, and a mid-race join is a rolling start, not a grid.
    const real = info.real;
    if (real && real.watch) return real.reel ? "The highlights. Sit back and watch it unfold." : "Sit back and watch it, exactly as it ran.";
    if (real && real.startLap > 1) return "A rolling start. The car is yours in a few seconds.";
    // A SPRINT runs SeasonCal.lapsFor(raceLaps), not raceLaps: before this the
    // announcer promised the full Grand Prix distance over a sprint grid.
    if (info.sprint) return (laps > 0 ? "The sprint. " + laps + " laps, " : "The sprint, ") + "flat out from the start. Let's go racing.";
    if (laps > 0) return laps + " laps. Let's go racing.";
    return "Let's go racing.";
  }

  /** The conditions clause. `lore.wet` and `lore.night` are what make a wet Spa
   *  and a dry Spa different reads; the generic lines are the floor under a
   *  circuit whose row says nothing about either. */
  function conditionsLine(weather, night, lore) {
    const wx = String(weather || "dry");
    if (wx === "snow") return "Snow on the circuit, and almost no grip.";
    if (wx === "rain" || wx === "storm") return lore.wet || "Heavy rain, and it is going to decide this one.";
    if (wx === "wet") return lore.wet || "A wet track, and the racing line is the only dry part of it.";
    if (wx === "fog") return "Fog across the circuit — you will not see the corner until you are in it.";
    if (wx === "overcast") return "Grey overhead, cool track, and the tyres will take their time.";
    if (night) return lore.night || "And we race under the lights.";
    return "";
  }

  /** The finished lines, as {text, prio} rows — prio 0 must be spoken, higher
   *  numbers are dropped first when the budget is short (see fit). */
  function rows(info) {
    // A null info is a real call: js/game.js builds one from the picker's state,
    // and the flyby editor asks for the same object with no race set up at all.
    // It must still open with the welcome rather than throw into a boot path.
    if (!info || typeof info !== "object") info = {};
    const t = info.track || {};
    const name = broadcast(t.name);
    // The baked venue introductions omit the year, and a Sprint's suffix, in real race titles (the card keeps both).
    const title = broadcast(info.gp || t.gp);
    const gp = info.recorded && info.real ? title.replace(/^\d{4}\s+|\s+Sprint$/gi, "") : title;
    const km = +t.lengthKm || 0;
    const turns = +(info && info.turns) || 0;
    const laps = +(info && info.laps) || 0;
    const relief = +(info && info.relief) || 0;
    // NIGHT AS THE SESSION IS LIT, not as the circuit defaults: a night circuit
    // raced with TIME set to DAY (or a real race that ran in daylight, which
    // carries its own time) is lit by day, and "under the lights" was wrong.
    const tod = info.tod || "default";
    const night = M4.isNight(tod, t);
    const lore = loreFor(t.id);
    const out = [];
    const add = (text, prio) => { if (text) out.push({ text: text, prio: prio }); };

    add("Welcome to Apex 26.", 0);

    // The venue. `gp` is the event, `name` the circuit — saying both is how a
    // broadcast opens, and either alone is what a placeholder sounds like.
    // THE VENUE, VARIED. The same circuit visited twice read the same opening
    // twice; `info.variant` (the race counter) rotates the phrasing so a return
    // visit sounds like a new broadcast. Every variant still opens "This is",
    // which is the clause a squeezed budget keeps.
    const V = (+info.variant | 0) % 3;
    if (name && gp) add(V === 1 ? "This is the " + gp + ", at " + name + "."
      : V === 2 ? "This is " + name + ", and the " + gp + "." : "This is " + name + ", home of the " + gp + ".", 0);
    else if (name) add("This is " + name + (t.country ? ", " + inCountry(t.country) : "") + ".", 0);
    else if (gp) add("This is the " + gp + ".", 0);

    // The circuit's own line, and the corner it is known for. Ranked ABOVE the
    // derived numbers: a listener who hears one sentence about Spa should hear
    // the one about the Ardennes, not the one about 7.0 kilometres.
    // A REAL RACE has its own story to tell (realRows), and the circuit's lines
    // give way to it: +2 from the grid, +3 mid-race or watched back.
    const g = info.real ? (info.real.startLap > 1 || info.real.watch ? 3 : 2) : 0;
    add(lore.line, 1 + g);
    add(t.classic && !info.onCalendar ? "A circuit from the archive, back on the calendar for this one." : "", 4 + g);

    const facts = [];
    if (km > 0) facts.push(km.toFixed(3) + " kilometres");
    if (turns > 0) facts.push(turns + " corners");
    if (facts.length) add(facts.join(", ") + ".", 3 + g);

    add(lore.corner, 2 + g);

    // The derived shape of the lap, unchanged: it is a different fact from the
    // corner above (one is what the lap DOES, the other is a place), and where
    // both are too much for the budget, fit() is what decides — not a rule here
    // that would silently drop a clause on a fast machine too.
    const ch = character(km, turns, relief);
    if (ch) add(ch.charAt(0).toUpperCase() + ch.slice(1) + ".", 3 + g);

    add(conditionsLine(info.weather, night, lore), 1);
    for (const r of storyRows(info.story, info)) add(r.text, r.prio);
    add(sessionLine(info, laps), 0);
    return out;
  }

  // ── THE STORY ────────────────────────────────────────────────────────────
  // What makes THIS race different from the last one here: who you drive for,
  // where the championship stands, what the team wants, what the sky will do.
  // All of it arrives as plain data on `info.story` (create() gathers it from
  // G; the tests hand it in), every field optional, and every row is priority
  // 1-3 — the must-keep set (welcome, venue, session) is untouched, and a short
  // budget drops the story before it drops the circuit's own line.
  const WET_TO = { rain: "Rain", wet: "Rain" };
  // `n`: a name, or a car / { name, surname }: a real driver's surname is not always the last word (#16308).
  function surnameOf(n) { let held = ""; try { if (n && n.name) held = RealRacePace.carSurname(n) || ""; } catch (_) { held = ""; } if (held) return held; if (n && n.surname) return n.surname; const s = String((n && typeof n === "object" ? n.name : n) || "").trim().split(/\s+/).pop(); return s || ""; }
  function ordinal(n) {
    const v = n % 100;
    return n + (v >= 11 && v <= 13 ? "th" : ({ 1: "st", 2: "nd", 3: "rd" }[n % 10] || "th"));
  }
  /* ── A REAL RACE, AS IT STANDS WHEN YOU JOIN ───────────────────────────────
   * The Data Hub's JUMP IN / WATCH (js/race/real-race.js intro()): `r.story` is
   * RealRace.situation() — the order, the gaps, your car's place, tyres and
   * stops, the flags, the retirements, the lead, the rain, the fastest lap —
   * all of it from BEFORE the lap you join, so nothing is spoiled. Priority 1 is
   * where you are and who is around you; 2 what has happened to the race; 3
   * the colour; 4 the counts. FRACTIONS ORDER A TIER: fit() drops the FIRST of
   * equal priorities, which would lose the lap before the neighbours, so each
   * line has its own rank (your place 1, the lap 1.05, the leader 1.2, the
   * cars around you 1.3, …). fit() drops from the bottom, and a real race
   * stretches the flyby to its read (LoadingScreen.flyMsFor), so on a normal
   * run all of it is said. From lap 1 it is the grid; a replay says "Leclerc"
   * where a join says "you". Every name is the real driver, never the roster
   * seat the car was mapped to. */
  const ORD = ["", "first", "second", "third", "fourth", "fifth", "sixth", "seventh", "eighth", "ninth", "tenth", "eleventh", "twelfth",
    "thirteenth", "fourteenth", "fifteenth", "sixteenth", "seventeenth", "eighteenth", "nineteenth", "twentieth", "twenty-first", "twenty-second"];
  const ordWord = (n) => ORD[n] || ordinal(n);
  const NUMW = ["no", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten"];
  const numWord = (n) => NUMW[n] || String(n);
  const plural = (n, one, many) => (n === 1 ? one : many);
  const TYRES = { soft: "softs", medium: "mediums", hard: "hards", intermediate: "intermediates", "full wet": "full wets" };
  function gapText(g) {
    if (!g) return "";
    if (g.lapsDown > 0) return g.lapsDown === 1 ? "a lap down" : g.lapsDown + " laps down";
    return secs(g.s) + " " + plural(+secs(g.s), "second", "seconds");
  }
  function listNames(names) {
    if (names.length <= 1) return names[0] || "";
    return names.slice(0, -1).join(", ") + " and " + names[names.length - 1];
  }
  function realRows(r, recorded) {
    const out = [];
    const add = (text, prio) => { if (text) out.push({ text, prio }); };
    const S = r.story, watch = !!r.watch;
    const y = S && S.you;
    const name = (y && y.name) || r.driver || "";
    const sur = (y && y.surname) || surnameOf(name);
    // Who "you" is in a sentence: the player when joining, the driver when watching.
    const you = watch ? sur : "you", You = watch ? sur : "You";
    const isYou = (d) => !!(d && y && d.code === y.code);
    const nameFor = (d) => (isYou(d) ? you : d.surname);
    if (!S) {   // no timing to read: the plain line
      add(watch ? "Your camera follows " + name + "." : r.startLap > 1 ? "You take over " + name + "'s car on lap " + r.startLap + (r.realLaps > 0 ? " of " + r.realLaps : "") + "."
        : "You start from " + name + "'s grid slot.", 1);
      return out;
    }
    // The announcer packs share commentary fragments, not the prose below.
    // Keep each fact independent so an unfamiliar surname costs only one line.
    if (recorded) {
      if (S.toGo > 0 && !S.grid) add(S.toGo === 1 ? "Final lap." : S.toGo + " laps to go.", 1);
      if (y && (y.running || S.grid) && y.pos > 0) add(sur + ", P" + y.pos + ".", 1);
      const lead = S.top && S.top[0] || S.leader;
      if (!S.grid && lead && lead.surname) add(lead.surname + " leads.", 1.2);
      const flag = (S.cautions || []).find((c) => c.now);
      if (flag) add(flag.kind + ".", 1.1);
      if (S.fastest && S.fastest.surname) add("Fastest lap for " + S.fastest.surname + ".", 2);
      return out;
    }
    if (S.grid) {
      // ── LIGHTS OUT FROM THE REAL GRID ──
      const pole = S.pole, front = S.front;
      if (y && y.pos === 1) add((watch ? "Your camera follows " + name + ", on pole" : "You start from pole, in " + name + "'s car") + (front ? ", with " + front.surname + " alongside." : "."), 1);   // you, from pole
      else {
        if (pole) add(pole.surname + " is on pole" + (front ? ", with " + nameFor(front) + " alongside." : "."), 1.1);
        if (y && y.pos > 1) add((watch ? "Your camera follows " + name + ", " + ordWord(y.pos) + " on the grid" : "You start " + name + "'s car from " + ordWord(y.pos) + " on the grid") + (y.tyre ? ", on " + (y.tyre.age > 0 ? "a used set of " : "") + (TYRES[y.tyre.compound] || y.tyre.compound) + "." : "."), 1);
      }
      if (y && y.pos === 1 && y.tyre) add(You + " start" + (watch ? "s" : "") + " on " + (y.tyre.age > 0 ? "a used set of " : "") + (TYRES[y.tyre.compound] || y.tyre.compound) + ".", 1.5);
      if (y && y.pos > 2 && (y.ahead || y.behind)) add((y.ahead ? y.ahead.surname + " starts just ahead" + (watch ? "" : " of you") : "") + (y.ahead && y.behind ? ", and " : "") + (y.behind ? y.behind.surname + " just behind" : "") + ".", 2);
      if (S.starters > 0) add(S.starters + " cars take the start" + (S.dns && S.dns.length ? "; " + listNames(S.dns.map((d) => d.surname)) + " " + plural(S.dns.length, "does", "do") + " not." : "."), 3);
      if (!watch) add("Everyone else races it exactly as it really ran.", 3.2);
      return out;
    }
    // ── JOINING (OR WATCHING) MID-RACE ──
    add("Lap " + S.lap + " of " + S.realLaps + (watch ? ", " + S.toGo + " to go." : S.condensed ? ". At this distance, that leaves " + S.toGo + " " + plural(S.toGo, "lap", "laps") + " for you."
      : ", and " + S.toGo + " " + plural(S.toGo, "lap", "laps") + " to go."), 1.05);
    const flag = (S.cautions || []).find((c) => c.now);
    const top = S.top || [];
    if (top[0] && !isYou(top[0])) {
      add(top[0].surname + " leads" + (flag ? " under the " + flag.kind : "")
        + (top[1] ? (flag ? ", from " + nameFor(top[1]) : ", " + gapText(top[1].gap) + " clear of " + nameFor(top[1]))
          + (top[2] && !isYou(top[2]) ? ", with " + top[2].surname + " third." : ".") : "."), 1.2);
    }
    if (y && y.running) {
      const who = watch ? "Your camera follows " + name + ", " : "You take over " + name + " ";
      const where = y.pos === 1 ? (watch ? "leading" : "in the lead") + (top[1] ? ", " + gapText(top[1].gap) + " clear" : "")
        : (watch ? ordWord(y.pos) : "in " + ordWord(y.pos)) + ", " + gapText(y.gap) + (y.gap && y.gap.lapsDown ? "" : " off the lead");
      const d = y.gridPos > 0 ? y.gridPos - y.pos : 0;
      const grid = y.gridPos > 0 ? (d > 0 ? ", up " + numWord(d) + " " + plural(d, "place", "places") + " from " + ordWord(y.gridPos) + " on the grid"
        : d < 0 ? ", down " + numWord(-d) + " " + plural(-d, "place", "places") + " from " + ordWord(y.gridPos) + " on the grid" : ", right where the car started") : "";
      add(who + where + grid + ".", 1);   // the one line a short budget must keep
      const ah = y.ahead, be = y.behind;
      if (ah || be) add((ah ? ah.surname + " is " + gapText({ s: ah.gap, lapsDown: 0 }) + " ahead" + (watch ? "" : " of you") : "")
        + (ah && be ? ", and " : "") + (be ? be.surname + " " + gapText({ s: be.gap, lapsDown: 0 }) + " behind" : "") + ".", 1.3);
      if (y.tyre) {
        const tyres = TYRES[y.tyre.compound] || y.tyre.compound;
        const stops = y.stops || [];
        add(You + (watch ? " is" : " are") + " on " + (stops.length ? tyres : "the " + tyres + " the car started on") + ", " + y.tyre.age + " " + plural(y.tyre.age, "lap", "laps") + " old"
          + (stops.length ? ", after " + (stops.length === 1 ? "a stop on lap " + stops[0] : numWord(stops.length) + " stops, on laps " + listNames(stops.map(String))) : ", with no stop yet") + ".", 2);
      }
      const pens = (y.penalties || []).filter((p) => p.seconds > 0 || p.driveThrough || p.stopGo);
      if (pens.length) {
        const sec = pens.reduce((n, p) => n + (p.seconds | 0), 0);
        add(You + (watch ? " carries " : " carry ") + (sec > 0 ? "a " + sec + "-second time penalty" : pens[0].stopGo ? "a stop-go penalty" : "a drive-through penalty") + ", handed out on lap " + pens[pens.length - 1].lap + ".", 1.9);
      }
    } else if (y) add(name + "'s car is already out of this race.", 1);
    // What has happened to the race so far.
    if (flag) add("We are under the " + flag.kind + ", out since lap " + flag.from + ".", 1.1);
    const past = (S.cautions || []).filter((c) => !c.now);
    if (past.length) {
      const span = (c) => (c.to > c.from ? "laps " + c.from + " to " + c.to : "lap " + c.from);
      const reds = past.filter((c) => c.kind === "red flag");
      if (reds.length) add("The race was red-flagged on lap " + reds[0].from + ".", 2.1);
      const rest = past.filter((c) => c.kind !== "red flag");
      if (rest.length === 1) add("The " + rest[0].kind + " came out on " + span(rest[0]) + ".", 2.2);
      else if (rest.length > 1) {
        const kinds = {};
        for (const c of rest) kinds[c.kind] = (kinds[c.kind] || 0) + 1;
        const said = Object.keys(kinds).map((k) => numWord(kinds[k]) + " " + k + (kinds[k] > 1 ? "s" : "")).join(" and ");
        add(said.charAt(0).toUpperCase() + said.slice(1) + " so far: " + listNames(rest.slice(0, 3).map(span)) + ".", 2.2);
      }
    }
    const gone = S.out || [];
    if (gone.length === 1) add(gone[0].surname + " is already out, on lap " + gone[0].lap + ".", 2.3);
    else if (gone.length > 1 && gone.length <= 4) add(listNames(gone.map((d) => d.surname)) + " are already out.", 2.3);
    else if (gone.length > 4) add(numWord(gone.length).charAt(0).toUpperCase() + numWord(gone.length).slice(1) + " cars are already out, " + listNames(gone.slice(-2).map((d) => d.surname)) + " the latest.", 2.3);
    // The lead, the weather, the fastest lap.
    const L = S.lead || {};
    if (L.allTheWay && L.from) add(nameFor(L.from) === "you" ? "This car has led every lap." : L.from.surname + " has led every lap.", 3);
    else if (L.changes && L.changes.length) {
      const c = L.changes[L.changes.length - 1];
      add(c.to.surname + " took the lead from " + c.from.surname + " on lap " + c.lap + (L.changes.length > 1 ? ", and it has changed hands " + numWord(L.changes.length) + " times." : "."), 3);
    }
    const rain = S.rain;
    if (rain && rain.now && rain.since) add("It has been raining since lap " + rain.since + ".", 2.05);
    else if (rain && rain.now) add("And the rain is just arriving.", 2.05);
    else if (rain && rain.since) add("It rained from lap " + rain.since + " to " + rain.last + ", and the track is drying.", 3.1);
    const f = S.fastest;
    if (f) add(isYou(f) ? (watch ? sur + " holds" : "This car holds") + " the fastest lap so far, a " + lapTime(f.time) + "." : "Fastest lap so far: " + f.surname + ", a " + lapTime(f.time) + ", on lap " + f.lap + ".", 3.2);
    if (y && y.running && (y.passesMade || y.passesLost)) {
      add((watch ? sur + " has" : "This car has") + " made " + numWord(y.passesMade) + " " + plural(y.passesMade, "pass", "passes") + " so far" + (y.passesLost ? ", and been passed " + numWord(y.passesLost) + " " + plural(y.passesLost, "time", "times") : "") + ".", 4);
    }
    if (S.passes > 0) add(S.passes + " " + plural(S.passes, "pass", "passes") + " on track in this race so far.", 4.2);
    return out;
  }

  function storyRows(st, info) {
    const out = [];
    if (!st || typeof st !== "object") return out;
    const add = (text, prio) => { if (text) out.push({ text, prio }); };
    // The seat. "Lando Norris for McLaren, with Oscar Piastri alongside."
    if (st.driver && st.team) {
      add(st.mate ? st.driver + " for " + st.team + ", with " + surnameOf(st.mate) + " in the sister car."
        : st.driver + " at the wheel for " + st.team + ".", 3);
    }
    // A REAL RACE: the seat you took, and when.
    const r = st.real;
    if (r) for (const row of realRows(r, info && info.recorded)) add(row.text, row.prio);
    // The championship, once there is one to talk about (a round scored).
    const c = st.champ;
    if (c && c.rounds > 1 && c.round >= 1 && c.leader) {
      const roundTxt = c.round + 1 >= c.rounds ? "The final round" : "Round " + (c.round + 1) + " of " + c.rounds;
      if (c.youPos === 1) {
        add(roundTxt + ", and you lead the championship" + (c.gap > 0 ? " by " + c.gap + (c.gap === 1 ? " point." : " points.") : "."), 1);
      } else if (c.youPos > 1) {
        add(roundTxt + ". " + surnameOf(c.leader) + " leads the championship; you are " + ordinal(c.youPos)
          + (c.gap > 0 ? ", " + c.gap + (c.gap === 1 ? " point" : " points") + " back." : "."), 1);
      } else {
        add(roundTxt + ", and " + surnameOf(c.leader) + " leads the championship.", 2);
      }
      if (c.round + 1 >= c.rounds && c.youPos > 1 && c.gap > 0 && c.gap <= 25) add("It all comes down to this.", 2);
    }
    // What the team wants this season, in their words.
    if (st.goal) add("The target this season: " + String(st.goal).charAt(0).toLowerCase() + String(st.goal).slice(1) + ".", 3);
    // The sky. Only when the conditions are changeable, and only a real change.
    const f = st.forecast;
    if (f && f.to && f.to !== info.weather) {
      const mins = Math.max(1, Math.round((+f.inS || 0) / 60));
      const what = WET_TO[f.to] ? "Rain is on the way" : f.to === "dry" ? "The track should dry out"
        : f.to === "overcast" ? "Cloud is rolling in" : f.to === "fog" ? "Fog is forecast" : "";
      if (what) add(what + ", in about " + mins + (mins === 1 ? " minute." : " minutes."), 1);
    }
    // A time trial's own benchmark.
    if (st.best) add("Your best here is a " + st.best + ". Beat it.", 2);
    return out;
  }

  // ── THE WRAP-UP ──────────────────────────────────────────────────────────
  // Read over the results screen: the winner, the margin, your race against
  // your grid slot, the fastest lap. Pure over a plain summary, like rows().
  // Never "0.0": a margin under a tenth is a tenth, as on a timing screen.
  // …and 9.96 rounds up to "10", not "10.0" (the voice would say "ten point zero").
  function secs(s) {
    const r = s < 10 ? Math.max(0.1, s).toFixed(1) : String(Math.round(s));
    return r === "10.0" ? "10" : r;
  }
  function lapTime(s) {
    if (!(s > 0) || !Number.isFinite(s)) return "";
    const q = Math.round(s * 10) / 10;   // 119.97 is "2 oh 0.0", not "1 60.0"
    const m = Math.floor(q / 60), r = q - m * 60;
    return m > 0 ? m + " " + (r < 10 ? "oh " : "") + r.toFixed(1) : r.toFixed(1);
  }
  function wrapRows(sum, recorded) {
    const out = [];
    if (!sum || !sum.winner) return out;
    const add = (t) => { if (t) out.push(t); };
    const event = broadcast(sum.event) || "the race";
    const w = sum.winner, you = sum.you;
    if (recorded) {
      // Use the same short calls as TV commentary. Players may have a custom
      // name. Their classified position is always safe to read on its own.
      const win = you && you.pos === 1;
      const by = sum.margin > 0 && sum.margin <= 100 ? " by " + secs(sum.margin) + " seconds" : "";
      if (win) add("P1" + by + ".");
      else if (w.name) add(surnameOf(w) + " wins it" + by + ".");
      if (you && you.pos > 1) add("P" + you.pos + ".");
      if (sum.fastest && sum.fastest.name) {
        const who = sum.fastest.you && you && you.pos > 0 ? "P" + you.pos : surnameOf(sum.fastest);
        add("Fastest lap for " + who + ".");
      }
      return out;
    }
    if (you && !you.dsq && you.pos === 1) {
      add("And you win " + event + (sum.margin > 0 ? ", " + secs(sum.margin) + " seconds clear." : "!"));
    } else {
      add(w.name + " wins " + event + (sum.margin > 0 && sum.second ? ", " + secs(sum.margin) + " seconds ahead of " + surnameOf(sum.second) + "." : "."));
    }
    if (you && you.dsq) {
      add("You have been disqualified.");
    } else if (you && you.pos > 1) {
      const d = you.grid > 0 ? you.grid - you.pos : 0;
      const tail = d >= 3 ? ", up " + d + " places from " + ordinal(you.grid) + " on the grid."
        : d <= -3 ? ", down from " + ordinal(you.grid) + " on the grid." : ".";
      add((you.pos <= 3 && sum.n > 3 ? "A podium for you, " + ordinal(you.pos) : "You finish " + ordinal(you.pos)) + tail);
    } else if (you && you.dnf) {
      add("A retirement for you today. There is always the next one.");
    }
    if (sum.fastest && sum.fastest.name && sum.fastest.time > 0) {
      add("Fastest lap to " + (sum.fastest.you ? "you" : surnameOf(sum.fastest)) + ", a " + lapTime(sum.fastest.time) + ".");
    }
    return out;
  }

  // surnameOf and lapTime are also announcer.js's (create() builds info.story with them).
  return { rows, storyRows, wrapRows, surnameOf, lapTime };
})();
Object.freeze(AnnouncerScript);
