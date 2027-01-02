/* Apex 26 — results / time-trial / championship-standings DOM builders for js/game.js. Pure DOM assembly from race + season state; no physics, no renderer. Live g… */
const GameResultsSheet = (function () {
  "use strict"; let dep;

// DEPS (#7923 m8): one call-time bag (null = a sibling that has not landed; VM harnesses drop stubs between cases).
// The assignment sits inside the translator so a source slice of that function still builds the bag. English fallback when I18n is absent.
const tr = (dep = Object.freeze({
  get Badges() { return typeof Badges !== "undefined" ? Badges : null; }, get DailyGrid() { return typeof DailyGrid !== "undefined" ? DailyGrid : null; }, get Dom() { return typeof Dom !== "undefined" ? Dom : null; }, get I18n() { return typeof I18n !== "undefined" ? I18n : null; }, get LiveRegion() { return typeof LiveRegion !== "undefined" ? LiveRegion : null; },
  get NativeDownload() { return typeof NativeDownload !== "undefined" ? NativeDownload : null; }, get RealRace() { return typeof RealRace !== "undefined" ? RealRace : null; }, get RealWeekend() { return typeof RealWeekend !== "undefined" ? RealWeekend : null; }, get ResultsStory() { return typeof ResultsStory !== "undefined" ? ResultsStory : null; },
  get ShareCardChips() { return typeof ShareCardChips !== "undefined" ? ShareCardChips : null; }, get ShareCode() { return typeof ShareCode !== "undefined" ? ShareCode : null; }, get SheetShape() { return typeof SheetShape !== "undefined" ? SheetShape : null; },
  get Teams() { return typeof Teams !== "undefined" ? Teams : null; }, get TopModal() { return typeof TopModal !== "undefined" ? TopModal : null; }, get TyreModel() { return typeof TyreModel !== "undefined" ? TyreModel : null; },
}), (key, vars, def) => { const i18n = dep.I18n; return i18n ? i18n.t(key, vars, def) : String(def).replace(/\{(\w+)\}/g, (m, k) => (vars && vars[k] != null ? vars[k] : m)); });
const trN = (x) => { const i18n = dep.I18n; return i18n ? i18n.n(x) : x.toLocaleString(); };   // prose numbers localise; lap times and gaps stay "."-formatted

const { appendCoachCards } = ResultsCoach;   // results-coach.js, LAZY_RESULTS_SHEET_EDGES

// Literal keys, so gen-locales puts each one in en.json (#12436 M1).
const MEDAL_NAMES = {
  platinum: () => tr("results.medal.platinum", null, "PLATINUM"), gold: () => tr("results.medal.gold", null, "GOLD"),
  silver: () => tr("results.medal.silver", null, "SILVER"), bronze: () => tr("results.medal.bronze", null, "BRONZE"),
};
const medalName = (medal) => (Object.prototype.hasOwnProperty.call(MEDAL_NAMES, medal) ? MEDAL_NAMES[medal]() : medal.toUpperCase());
// #10895: platinum is time-trial only (#10754). A daily session shows a stored platinum as gold.
function medalShown(medal, dailyActive) {
  return dailyActive && medal === "platinum" ? "gold" : medal;
}
function medalColour(medal) {
  // Literals, not one template: css-tokens.test.mjs only sees var(--name) written out,
  // and a platinum medal has to name --platinum or the token reads as unused.
  const colour = {
    platinum: "var(--platinum, var(--silver))",
    gold: "var(--gold, var(--silver))",
    silver: "var(--silver, var(--silver))",
    bronze: "var(--bronze, var(--silver))",
  };
  return colour[medal] || "";
}

const PODIUM = ["", " p1", " p2", " p3"];   // indexed by 1-based position; 4th place on has none

// ONE classification row for the race results and the qualifying sheet (#7052).
//   pos       text of the .res-pos span          color     CSS colour of the team swatch
//   name, pts the caller's own nodes (the results row decorates both after the fact)
//   podium    1-based position that earns p1..p3 (0 / omitted: none)
//   cls       extra classes, each with its leading space (" you q-real")
//   team      the team's name: the swatch becomes an img labelled with it (#16191)
//   swatchHidden  aria-hidden on a swatch with no team name to speak (#7198)
// Returns the row; the caller appends whatever sits between name and pts (the stint strip).
function buildRow({ pos, color, name, pts, cls = "", podium = 0, team = "", swatchHidden = false }) {
  const el = document.createElement("div");
  el.className = `res-row${PODIUM[podium] || ""}${cls}`;
  el.setAttribute("role", "listitem");
  const p = document.createElement("span"); p.className = "res-pos"; p.textContent = pos;
  const sw = document.createElement("span"); sw.className = "res-swatch";
  if (team) { sw.setAttribute("role", "img"); sw.setAttribute("aria-label", team); }
  else if (swatchHidden) sw.setAttribute("aria-hidden", "true");
  sw.style.background = color;
  el.append(p, sw, name, pts);
  return el;
}

// A label/value pair row (time-trial headline, ghost delta, medal): the sibling of buildRow for rows with no
// position or swatch. Returns { row, label, value }.
function pairRow(label, value) {
  const row = document.createElement("div");
  row.className = "res-row";
  const l = document.createElement("span"); l.className = "res-name"; l.textContent = label;
  const v = document.createElement("span"); v.className = "res-pts"; v.style.width = "auto"; v.textContent = value;
  row.append(l, v);
  return { row, label: l, value: v };
}

// THIS WEEKEND's own rows (js/race/real-weekend.js). Returns true while an event is being driven.
function weekendRows(G, o) {
  const wk = dep.RealWeekend; if (!wk || !wk.running || !wk.running()) return false;
  for (const [label, value] of wk.resultRows(G, o)) G.els.resultsTable.appendChild(pairRow(label, value).row);
  return true;
}

// Race classification timing is deliberately derived from the same fields as
// RaceControl.finishOrder (game.js): completed laps, then RaceControl.classifiedT.
// Missing fields mean the source cannot support an official elapsed/gap, so the
// results sheet leaves that part out rather than manufacturing a value.
function correctedFinish(c) {
  if (!c || typeof c.finishT !== "number" || !isFinite(c.finishT) ||
      typeof c.penalty !== "number" || !isFinite(c.penalty) || c.finishT <= 0) return null;
  return RaceControl.classifiedT(c);
}

// The ELAPSED race time: hours past the hour (a FULL-distance race read
// "92:14.53"), and thousandths like the gaps it is measured against.
function raceClock(G, seconds) {
  if (!(typeof seconds === "number" && isFinite(seconds) && seconds > 0)) return null;
  if (dep.Dom && dep.Dom.fmtRaceClock) return dep.Dom.fmtRaceClock(seconds);
  if (G && typeof G.fmtTime === "function") return G.fmtTime(seconds);
  const cs = Math.round(seconds * 100), m = Math.floor(cs / 6000), s = (cs - m * 6000) / 100;   // round first (see game.js fmtTime)
  return m + ":" + (s < 10 ? "0" : "") + s.toFixed(2);
}

function timingSummary(G, order, dnfOf, sourceOf) {
  const winner = order && order[0];
  if (!winner || dnfOf(winner)) return null;
  const data = sourceOf ? sourceOf(winner) : winner;
  if (!data || data.retired) return null;
  const winnerTime = correctedFinish(data);
  if (winnerTime == null || typeof data.lap !== "number" || !isFinite(data.lap)) return null;
  return { winner, winnerTime, winnerLap: data.lap, text: raceClock(G, winnerTime) };
}

// THE FINISH MARGIN (#16378): the player at order[at] against the closer classified neighbour, on the official
// (penalty-included) times. "" when neither neighbour has a real time on the player's lap.
function finishMargin(order, at, dnfOf, sourceOf) {
  const timed = (c) => {
    const d = c && !dnfOf(c) && c.classified !== false ? sourceOf(c) : null;
    return d && !d.retired && typeof d.lap === "number" ? { c, lap: d.lap, t: correctedFinish(d) } : null;
  };
  const me = timed(order[at]);
  if (!me || me.t == null) return "";
  const gapTo = (o) => (o && o.t != null && o.lap === me.lap ? Math.abs(o.t - me.t) : Infinity);
  const ahead = timed(order[at - 1]), behind = timed(order[at + 1]), up = gapTo(ahead), down = gapTo(behind);
  const gap = Math.min(up, down);
  if (!isFinite(gap)) return "";
  const c = (down <= up ? behind : ahead).c; let held = ""; try { held = RealRacePace.carSurname(c); } catch (_) { held = ""; }   // a replayed car's real surname (#16308)
  const name = (held || String(c.name || c.code || "").trim().split(/\s+/).pop()).toUpperCase();
  const vars = { name, gap: gap.toFixed(gap < 0.01 ? 3 : gap < 0.1 ? 2 : 1) };
  return down <= up ? tr("results.beatBy", vars, "BEAT {name} BY {gap} s") : tr("results.behindBy", vars, "{gap} s BEHIND {name}");
}

// One POS / SWATCH / NAME / PTS row, the shape every ranking list on this
// screen shares (results top-10, constructors, standings, the champion
// panel). `extraClass` appends to "res-row" (e.g. " you").
// ONE points label for every standings list. The lists are ORDERED by
// SeasonCal.rank, which ranks the counting (net) total when scores are dropped;
// two of them printed the gross, so a driver could show more points than the
// one ranked above. The counting total, with the gross beside it when they differ.
const fmtPts = (n) => n === 1 ? tr("results.point", { points: trN(n) }, "{points} pt") : tr("results.points", { points: trN(n) }, "{points} pts");
function ptsLabel(season, driverId) {
  const pts = season.pts[driverId] || 0;
  const net = SeasonCal.netPts(season, driverId);
  return net === pts ? fmtPts(pts) : tr("results.netPoints", { net: trN(net), points: trN(pts) }, "{net} ({points}) pts");
}
// THE CHAMPIONSHIP TABLE, NOT THE GRID. Season points are keyed by seat
// (team:index) and the grid holds only THIS race's teams, so a Season raced
// partly as MY TEAM / LEGENDS kept that seat's points after a team switch while
// the results list and the champion banner, sorted from G.cars, dropped it —
// and crowned the wrong driver while STANDINGS (season.pts) disagreed. Every
// seat in season.pts plus every grid car, in SeasonCal.rank order (points,
// then countback); an off-grid seat takes its code from driverCodes and its
// team from the id prefix, as buildStandings does.
function seasonTable(cars, season) {
  const ids = new Set(Object.keys(season.pts || {}));
  for (const c of cars) ids.add(c.driverId);
  return Array.from(ids).sort((a, b) => SeasonCal.rank(season, a, b)).map((id) => {
    const c = cars.find((x) => x.driverId === id);
    if (c) return c;
    const teamId = String(id).split(":")[0];
    const teams = dep.Teams; const team = (teams && teams.LIST && teams.LIST.find((t) => t.id === teamId)) || { id: teamId, name: teamId };
    return { driverId: id, code: (season.driverCodes && season.driverCodes[id]) || id, name: "", team, isPlayer: false };
  });
}
function seatColor(G, c) { return c.team && c.team.color ? G.cssCol(Teams.ink(c.team)) : "#555"; }
const seatTeam = (c) => (c && c.team && (c.team.name || c.team.id)) || "";

// OPEN AT THE TOP. This used to scrollIntoView the player's row, which on an
// 844x390 phone opened the sheet ~1260px down with the podium and the winner
// off-screen. The ranking list's .res-row.you sticks to BOTH edges of the
// scroller (css/overlays.css), so it shows once its list is in view without
// moving the sheet. On a tall sheet a --you-clear margin (the row before YOU
// gives the same margin back) keeps that pin off the neighbour it used to
// cover while the list is still entering (#10903). Double-rAF: endRace shows
// #results after buildResults returns.
function resultsAtTop(table) {
  if (!table) return;
  const run = () => { table.scrollTop = 0; };
  if (typeof requestAnimationFrame === "function") requestAnimationFrame(() => requestAnimationFrame(run));
  else run();
}
// "P1 <CODE>" beside the title: in the head, outside the scroller, so the
// winner is on screen at open. Hidden on the TT and champion views.
function winnerChip(els, code) {
  const head = els.resultsTitle && els.resultsTitle.parentElement;
  if (!head) return;
  let chip = head.querySelector("#res-winner");
  if (!chip && code) {
    chip = document.createElement("span");
    chip.id = "res-winner";
    head.appendChild(chip);
  }
  if (!chip) return;
  chip.hidden = !code;
  chip.textContent = code ? tr("results.winnerChip", { code }, "P1 {code}") : "";
}

// RUN IT BACK, left of RACE AGAIN (#16378). Each view calls it; only the race sheet passes a place (`take` = game.js
// offerRunBack). Module scope, so its click holds no finished race.
function runBackButton(els, place = 0, take = null) {
  let b = document.getElementById("res-back");
  if (!b && place && els.resNext.parentElement) {
    b = document.createElement("button");
    b.id = "res-back"; b.type = "button"; b.className = "bigbtn alt";
    els.resNext.parentElement.insertBefore(b, els.resNext);
  }
  if (!b) return;
  b.hidden = !place; b.onclick = place ? () => take() : null;
  if (place) b.textContent = tr("results.runItBack", { pos: trN(place) }, "RUN IT BACK · START P{pos}");
}

function rankingList(container, label, kind) {
  const list = document.createElement("div");
  list.setAttribute("data-results-part", "ranking");
  list.setAttribute("data-ranking", kind);
  list.setAttribute("role", "list"); list.setAttribute("aria-label", label);
  container.appendChild(list); return list;
}
// team: the name a driver row's swatch speaks; omit it when the row already prints the team.
function rankRow(container, i, color, name, ptsText, extraClass, team, autoWidth) {
  const nm = document.createElement("span"); nm.className = "res-name"; nm.textContent = name;
  const pt = document.createElement("span"); pt.className = "res-pts"; pt.textContent = ptsText;
  if (autoWidth) pt.style.width = "auto";
  const row = buildRow({ pos: trN(i + 1), color, name: nm, pts: pt, cls: extraClass || "", team, swatchHidden: true });
  container.appendChild(row);
  return row;
}

function appendConstructorStandings(G, container, season, limit) {
  const head = document.createElement("div");
  head.className = "sel-label";
  head.textContent = tr("results.constructors", null, "CONSTRUCTORS");
  container.appendChild(head);
  const ranking = rankingList(container, tr("results.constructorStandings", null, "Constructor standings"), "constructors");
  // Match Career.teamStandings: points, countback, tier, then stable ID.
  const points = season.teamPts || {};
  const ids = Object.keys(points).sort((a, b) => SeasonCal.rankTeams(season, a, b)).slice(0, limit);
  ids.forEach((id, i) => {
    const team = Teams.LIST.find((t) => t.id === id) || { color: [0.5, 0.5, 0.5], name: id };
    rankRow(ranking, i, G.cssCol(Teams.ink(team)), team.name || id, fmtPts(points[id]));
  });
}

// [data-say] cards are spoken once per result after the sheet shows (a pre-filled role=status is silent).
let saidFor = null, saidWatch = null, saidMo = null;   // saidFor holds the finished race's car array: dropped when the sheet closes
let saidPending = null;   // the ONE read waiting for the sheet to show: a newer result replaces it (clean-room audit fix 54, #5898)
function spokenText(n) {
  if (n.id === "res-practice") return "";   // an action, not a result; the press card's answers are still read
  const kids = n.children ? Array.from(n.children) : [];
  return (kids.length ? kids.map(spokenText).join(" ") : String(n.textContent || "")).replace(/\s+/g, " ").trim();
}
function sayCards(sheet, table, key) {
  const liveNow = () => (typeof dep !== "undefined" && dep ? dep.LiveRegion : LiveRegion); if (!table || !liveNow() || key === saidFor) return;
  saidFor = key;
  if (saidPending) { saidPending.disconnect(); saidPending = null; }
  if (sheet && saidWatch !== sheet && typeof MutationObserver !== "undefined") {
    if (saidMo) { saidMo.disconnect(); saidMo = null; }
    saidWatch = sheet;
    saidMo = new MutationObserver(() => { if (sheet.hidden) saidFor = null; });
    saidMo.observe(sheet, { attributes: true, attributeFilter: ["hidden"] });
  }
  const text = Array.from(table.querySelectorAll("[data-say]"), spokenText).filter(Boolean).join(". ");
  if (!text) return;
  const say = () => liveNow().say(text, "save");
  if (!sheet || !sheet.hidden || typeof MutationObserver === "undefined") { setTimeout(say, 0); return; }
  const mo = new MutationObserver(() => {
    if (sheet.hidden) return;
    mo.disconnect();
    if (saidPending === mo) saidPending = null;
    say();
  });
  saidPending = mo;
  mo.observe(sheet, { attributes: true, attributeFilter: ["hidden"] });
}

// Another view took the sheet: a race built hidden (quit after your own finish) must not be read over it (#14475).
function dropSaid() { if (saidPending) { saidPending.disconnect(); saidPending = null; } }

function create(G) {
Log.info("ui", "GameResults.create");
// Classification uses the shared thousandth formatter; isolated VM fixtures may supply only the HUD clock.
const fmtLap = dep.Dom?.fmtLap ?? ((t) => G.fmtTime(t));
// PIN COUNT FROM THE PANE (UI contract #5153 gap 12, PR D). The compact wide
// sheet pins P1 P2 P3 and YOU as 44-painted-px rows (css/overlays.css PINNED
// PODIUM); in the owner's Safari tab (852x283) the pane is 3.3 rows tall, so
// four pins left nothing to scroll. data-pins on #results-table says how many
// rows pin: 4 at >= 6.25 pane rows, 2 (P1 + YOU) at >= 4.25, else YOU alone,
// with a quarter-row hysteresis so a zoom or inset flicker never toggles it; the
// thresholds sit a quarter row above pins + 2 so a dip inside the band (the
// Home Screen window opens at 6.1 rows and settles at 5.95) still leaves two
// full scrolling rows. Units are the sheet's own px on both sides (clientHeight,
// and a row's painted height over its zoom), so the count holds at every UI
// SIZE and fit cap.
const PIN_AT = { 4: 6.25, 2: 4.25 }, PIN_BAND = 0.25;
function pinCountFor(rows, prev) {
  const want = rows >= PIN_AT[4] ? 4 : rows >= PIN_AT[2] ? 2 : 1;
  if (prev && prev !== want) {
    const edge = PIN_AT[Math.max(prev, want)];
    if (Math.abs(rows - edge) < PIN_BAND) return prev;
  }
  return want;
}
function fitPins() {
  const table = G.els && G.els.resultsTable;
  if (!table || !table.dataset || typeof table.querySelectorAll !== "function") return;
  const ch = table.clientHeight || 0;
  if (!(ch > 0)) return;   // hidden: the observer fires again when the sheet shows
  const rows = Array.from(table.querySelectorAll('[data-results-part="ranking"] > .res-row[role="listitem"]'));
  const row = rows.find((r) => !r.querySelector("[data-stint-details][open]"));   // an open fold is height: auto
  const rowH = row ? row.getBoundingClientRect().height / (row.currentCSSZoom || 1) : 0;
  if (!(rowH > 0)) return;
  const prev = parseInt(table.dataset.pins, 10) || 0;
  const next = pinCountFor(ch / rowH, prev);
  if (next !== prev) table.dataset.pins = String(next);
  // #5580: YOU bottom-sticks only once the list fills the pane (css/overlays.css --you-clear).
  if (table.style && table.style.setProperty) table.style.setProperty("--you-clear", String(Math.max(1, Math.floor(ch / rowH) - 1)));
}
// After a build the rows exist but the sheet may still be hidden; the observer covers the show.
function fitPinsSoon() {
  if (typeof requestAnimationFrame === "function") requestAnimationFrame(() => requestAnimationFrame(fitPins));
  else fitPins();
}
if (typeof ResizeObserver === "function" && G.els && G.els.resultsTable
    && typeof G.els.resultsTable.getBoundingClientRect === "function") {
  new ResizeObserver(fitPins).observe(G.els.resultsTable);
}
// #5603: LAY OUT BEFORE REVEAL. Whoever un-hides #results (ceremony, podium beat, game.js), classify the sheets and fit
// the pins in the same task, after TopModal's own observer has opened the dialog (a queued microtask runs after every
// observer callback, still before the paint), instead of waiting on ResizeObserver delivery. What still painted YOU on
// P1 for a frame or two was MOTION: REDUCED replaying the pre-compact geometry; css/overlays.css makes that instant.
if (typeof MutationObserver === "function" && typeof queueMicrotask === "function"
    && G.els && G.els.results && G.els.resultsTable && typeof G.els.resultsTable.querySelectorAll === "function") {
  new MutationObserver(() => {
    if (G.els.results.hidden) return;
    queueMicrotask(() => {
      if (G.els.results.hidden) return;
      const shape = dep.SheetShape; if (shape && shape.reclassify) shape.reclassify();
      fitPins();
    });
  }).observe(G.els.results, { attributes: true, attributeFilter: ["hidden"] });
}
// LICENCE BADGES toast through the one banner (js/career/badges.js owns the rules).
const badgesBoot = dep.Badges; if (badgesBoot) badgesBoot.setNotifier((labels) =>
  G.announce && G.announce((labels.length > 1 ? tr("results.badgesUnlocked", null, "BADGES UNLOCKED") : tr("results.badgeUnlocked", null, "BADGE UNLOCKED")) + " — " + labels.join(" · "), 3, "race"));

// The player's classified result as Badges.forRace reads it. Never in a
// practice (unscored) session or a DUEL (two cars: P2 of 2 is not a podium —
// endRace passes its own duelOn(); fewer than three cars is the same race);
// a retirement earns nothing there anyway.
// `placed` false: a JUMP IN past half distance, whose place was not driven for (#16438). It goes in as Infinity:
// no win, podium or climb, and the badges for the driving itself are still judged.
// Returns the newly unlocked ids — the toast is hidden behind this very sheet.
function awardBadges(order, duel, placed) {
  const p = order.includes(G.player) ? G.player : order.find((c) => c.driverId === G.player?.driverId);   // a late sheet orders copies
  const badges = dep.Badges; if (!badges || !p || p.classified === false || G.practice || G.timeTrial || duel || order.length < 3) return [];
  let best = Infinity;
  for (const c of order) if (!c.retired && !c.dsq && c.best < best) best = c.best;   // finished or running at the flag, as endRace finds it
  const knockedOut = !!dep.ResultsStory?.placeLabel(p, p.dnf, 0);   // LAST OUT: the place it earned, not a retirement (#14475)
  return badges.onRace({
    pos: placed ? order.indexOf(p) + 1 : Infinity, retired: (!!p.retired && !knockedOut) || !!p.dsq, finished: !!p.finished,
    cuts: p.cuts | 0, penalty: p.penalty || 0, trackId: G.track && G.track.def && G.track.def.id,
    fastest: isFinite(best) && p.best === best, grid: Number.isInteger(p.gridPos) ? p.gridPos : undefined,   // the recap's BEST OVERTAKE (#13596)
  });
}

// A JUMP IN from `startLap`, counted in the REAL race's laps (status().laps is the condensed distance):
// did the player drive at least half of it? Any other race is driven whole.
function droveHalf(real) {
  const s = real && real.status();
  return !s || !s.active || (s.realLaps - s.startLap + 1) * 2 >= s.realLaps;
}

// The points column for a car that scored nothing: DSQ or DNF, by ResultsStory's one rule (#13248).
// ResultsStory is in the eager shell, so every door has it; null (a VM harness) reads the generic DNF.
const outOf = (why) => { const story = dep.ResultsStory; return story ? story.outLabel(why) : "DNF"; };

// New LICENCE BADGES as a card on the sheet that hides the banner toast.
function badgeCard(ids) {
  const card = document.createElement("div"); card.className = "res-personal";
  card.setAttribute("data-say", "");
  const heading = document.createElement("strong"); heading.textContent = ids.length > 1 ? tr("results.badgesUnlocked", null, "BADGES UNLOCKED") : tr("results.badgeUnlocked", null, "BADGE UNLOCKED");
  const detail = document.createElement("span"); detail.textContent = ids.map(dep.Badges.labelOf).join(" · ");
  card.append(heading, detail);
  return card;
}

// A set's bar wears its COMPOUND's colour, for every car: a catalogue tyre's own `colour` is the
// team's sidewall band (a Haas HARD is red, a rival's SOFT), which belongs on the 3D tyre only.
function stintColour(s) {
  const model = dep.TyreModel, cls = model && Object.values(model.AI_CLASS).find((t) => t.code === s.code);
  return cls ? cls.colour : s.colour;
}

// The car's race as a proportional bar: one segment per set, width = its share
// of the laps that car ran. Returns NULL when TYRE WEAR is off or the car never
// got a set, so the row keeps its exact old shape — the strip is a thing the
// setting turns on, not a column that appears blank. Null rather than an empty
// fragment on purpose: every other builder in this file uses createElement and
// appendChild alone, and reaching for createDocumentFragment here would be the
// one DOM call the sheet audit's stub does not implement, for no gain.
function stintStrip(c) {
  const tyres = G.tyres;
  const list = tyres && tyres.on() ? tyres.stints(c) : [];
  if (list.length < 1) return null;
  // Denominator is the car's OWN total, not the leader's: a car that retired on
  // lap 3 shows a full bar of what it actually ran rather than a sliver of
  // somebody else's race.
  const total = list.reduce((n, s) => n + s.laps, 0);
  const strip = document.createElement("div");
  strip.className = "res-stints";
  // The bar is decoration for a sighted reader and the codes are the content,
  // so the accessible name carries the same thing in words.
  strip.setAttribute("role", "img");
  const names = { S: tr("results.tyre.S", null, "Soft"), M: tr("results.tyre.M", null, "Medium"), H: tr("results.tyre.H", null, "Hard"), I: tr("results.tyre.I", null, "Intermediate"), W: tr("results.tyre.W", null, "Wet"), SS: tr("results.tyre.SS", null, "Super soft"), HS: tr("results.tyre.HS", null, "Hyper soft") };
  const description = list.map((s) => tr("results.stints.range", { compound: names[s.code] || s.code, from: trN(s.lap0), to: trN(s.lap1) }, "{compound} — completed laps {from}-{to}")).join("; ");
  strip.setAttribute("aria-label", tr("results.stints.label", { stints: description }, "Tyre stints: {stints}"));
  list.forEach((s) => {
    const seg = document.createElement("div");
    seg.className = "res-stint";
    // An equal split while total is 0 (every car on lap 0 — a race abandoned
    // before a lap was completed) rather than a division by zero.
    seg.style.flex = String(total > 0 ? s.laps : 1);
    seg.style.background = G.cssCol(stintColour(s));
    seg.title = tr("results.stints.tooltip", { code: s.code, from: trN(s.lap0), to: trN(s.lap1) }, "{code} — laps {from}-{to}");
    strip.appendChild(seg);
  });
  const details = document.createElement("details"); details.setAttribute("data-stint-details", "");
  const summary = document.createElement("summary"); summary.textContent = tr("results.stints.title", null, "TYRE STINTS");
  // 22 disclosures with one name are 22 identical tab stops: name each for its driver.
  const who = c && (c.name || c.code);
  if (who) summary.setAttribute("aria-label", summary.textContent + " — " + who);
  const text = document.createElement("div"); text.setAttribute("data-stint-text", ""); text.textContent = description;
  details.append(summary, text);
  return { strip, details };
}

// `race` is endRace's own read of the session ({ sprint, duel }). The sprint
// flag must not come from SeasonCal.lastLeg() alone: award() returns early on a
// save conflict and leaves the weekend's sprint marker, so a Grand Prix read
// back as a sprint. Callers without it fall back to lastLeg().
function noteLastSession(session) {
  const share = dep.ShareCode; if (!share || !share.recordSession || !G.store || !G.track) return;
  share.recordSession(G.store, {
    trackId: G.track.def.id,
    trackName: G.track.def.name,
    session: session === "tt" ? "tt" : "race",
    // The run's best lap, for CONTINUE. An event (Daily, Weekly Cup) sets its own rules, so its lap is not free play's.
    time: session === "tt" && !G.daily?.current?.() ? G.player?.best : null,
    flow: G.flow || "gp",
  });
}

// One label/value settlement row, appended straight to `box`.
function settleRow(box, cls, label, valueText) {
  const r = document.createElement("div");
  r.className = cls;
  const a = document.createElement("span"); a.textContent = label;
  const b = document.createElement("span"); b.className = "res-settle-v"; b.textContent = valueText;
  r.append(a, b);
  box.appendChild(r);
}

// What went well (when the race proves it), then what cost race craft, with PRACTICE THIS under the biggest cause a
// solo Practice goal trains. Outside buildResults so the button's closure holds a goal id, never the finished race
// (race-retain-vm.test.mjs).
function appendCraft(box, self, place) {
  const insights = G.coach && G.coach.insights;
  if (!insights) return;
  const well = insights.wentWell(self, place);
  if (well) settleRow(box, "res-settle-row craft", "Went well", well);
  const causes = insights.debrief(), train = causes.find((d) => d.goal);
  for (const d of causes) {
    settleRow(box, "res-settle-row craft", tr("results.craftCount", { label: d.label, count: trN(d.count) }, "{label} × {count}"),
      tr("results.craftLaps", { laps: d.laps.slice(0, 4).map(trN).join(", ") + (d.laps.length > 4 ? "…" : "") }, "lap {laps}"));
    if (d === train) box.appendChild(practiceButton(d.goal, d.label));
  }
}
// The same quit as MENU, then the title's own PRACTICE door with the goal picked. It starts no session.
function practiceButton(goal, label) {
  const b = document.createElement("button");
  b.type = "button"; b.id = "res-practice"; b.className = "bigbtn alt";
  b.textContent = "PRACTICE THIS";
  b.setAttribute("aria-label", "Practice this: " + label);
  b.onclick = () => G.quitToMenu(() => { G.coach.setPracticeGoal(goal); UiExperience.openPractice(); });
  return b;
}

function buildResults(order, race) {
  Log.info("ui", `GameResults.buildResults n=${order && order.length}`);
  // A FORMAT that scores its own order (LAST OUT, #9563 m2) reorders endRace's array in place through its
  // GameModes results hook, so the ceremony and announcer that read the same array after this agree.
  const ranked = GameModes.resultsHook(G, "order"); if (ranked) ranked.order(G, order);
  if (!G.practice) noteLastSession("race");   // a drill driven to the flag is not the race CONTINUE offers (#15719)
  const els = G.els;
  if (els.results) els.results.dataset.resultsView = "race";
  const season = G.season;
  const track = G.track;
  const cars = G.cars;
  els.resultsTable.textContent = "";
  els.resultsTitle.style.color = "";   // buildChampion tints it; #res-menu never reset it
  // A FRIEND race ends with NetPlay sometimes still live (the guest may BYE while the sheet is up):
  // RACE AGAIN is a solo race and MENU drops the connection (game.js resNext/resMenu stop NetPlay).
  // Name both, and offer a fresh room. The click reads dataset.friend, never the live peer, so the
  // label and the action agree even after the guest leaves.
  // status().active: a host whose last friend dropped has no live peer (active() false), and still came from a room (#16130).
  const net = G.netPlay, friend = !!(race && race.late) || !!(net && ((net.active && net.active()) || (net.status && net.status().active)));
  if (els.resMenu) {
    els.resMenu.textContent = friend ? tr("results.newFriendRoom", null, "NEW FRIEND ROOM") : tr("results.menu", null, "MENU");
    els.resMenu.dataset.friend = friend ? "1" : "";
  }
  const sprint = race && typeof race.sprint === "boolean" ? race.sprint
    : G.seasonMode && SeasonCal.lastLeg() === "sprint";
  // A career round whose save was refused (another tab, a lost writer lock) is rolled back by
  // Career.scoreRound: no settlement, and season.round still names the round just raced (#14940).
  const unsavedWhy = !G.careerSettlement && G.seasonMode && !sprint && !G.practice && Career.inCareer?.() ? Career.saveStatus() : null;
  // A standalone season's refused save comes from endRace: `scored` is what award() added in memory, null when it
  // refused too (another tab changed the championship), so the round counter moved only for "race" (#16434).
  const lost = (race && race.unsaved) || null;
  const refused = !!lost || (!!unsavedWhy && unsavedWhy.ok === false);
  const uncounted = refused && !(lost && lost.scored);
  const raced = G.seasonMode ? season.round + (refused && !(lost && lost.scored === "race") ? 1 : 0) : 0;
  els.resultsTitle.textContent = sprint ? tr("results.sprintTitle", { track: track.def.name }, "SPRINT — {track}")
    : G.seasonMode ? tr("results.roundTitle", { round: trN(raced), track: track.def.name }, "ROUND {round} — {track}")
    : tr("results.raceTitle", { track: track.def.name }, "{track} RESULT");
  // A WATCHED real race (REAL REPLAY / HIGHLIGHTS, js/race/real-race.js) ends here too, with the
  // followed car as G.player (G.followCar) — nobody drove it: no badge, no YOUR RACE card.
  // isWatch(), not status().watch: endRace holds that one true for a DRIVEN race too, for the published DSQs (#16438).
  const real = dep.RealRace; const watched = !!(real && real.isWatch());
  // The table SeasonCal.award / Career.scoreRound paid: a race nobody took the
  // flag in (the only human retired) pays the shortened-race scale.
  const table = SeasonCal.payTable(sprint ? SeasonCal.SPRINT_POINTS : G.seasonMode ? SeasonCal.pointsTable() : Teams.POINTS,
    sprint ? "sprint" : "race", RaceControl.shortRun(order, G.lapsTarget));
  const selfAt = order.findIndex((c) => c.isPlayer), self0 = order[selfAt];
  const weekend = weekendRows(G, { place: self0 && !self0.retired && !self0.dsq && self0.classified !== false ? selfAt + 1 : 0, of: order.length });
  // A guest's sheet that opened before the host's result is PROVISIONAL, and a badge is never taken back: results-late.js
  // gives them once, when the result arrives, the link ends or the player leaves. `late`: this IS that redraw (#16372 n2).
  const award = (o) => (sprint || watched || weekend ? [] : awardBadges(o, !!(race && race.duel), droveHalf(real)));   // a sprint is not a Grand Prix result
  const late = (race && race.late) || null;
  const provisional = !late && !!G.netPlay?.onLateResult && ResultsLate.watch(G, order, { award, redraw: (o, l) => buildResults(o, Object.assign({}, race, { late: l, runBack: null })) });
  const badges = late ? late.badges : provisional ? [] : award(order);
  const unshared = !late && !!G.netPlay?.unshared?.();   // the link ended before this sheet opened
  if (late || provisional || unshared) ResultsLate.label(els.resultsTable, late || (unshared ? { shared: false } : null), tr);
  // On a GUEST the order is the host's (NetPlay.netOrder, js/net/netplay.js) but `retired`/`dnf`
  // were still this peer's own: each peer arms reliability off its OWN seed
  // and race counter (game.js armReliability), so the guest parked different
  // AI cars than the host and its sheet said "(dnf)" / "DNF" beside cars the
  // host had classified as finishers, and points beside ones it had retired.
  // The verdict is the only source: a car the host timed (`t` > 0) finished
  // whatever this peer saw; `r` (the reason, when the host sends one) names
  // the retirements among the untimed. An untimed car with no `r` keeps the
  // local flag — the best a guest can do until the payload says.
  const np = G.netPlay;
  const kept = np && np.lastResult && np.lastResult();   // the host left after its RESULT (#2199)
  const guest = !!kept || !!late || (np && np.active && np.active() && !np.ownsClassification());
  const verdict = guest && (kept || np.peerResult());
  // Element-guarded, like the adopt path in js/game.js: a wire payload of
  // [null] satisfies Array.isArray and throws on e.d.
  const hostRow = new Map(Array.isArray(verdict)
    ? verdict.filter((e) => e && e.d != null).map((e) => [e.d, e]) : []);
  const hasCanonicalHost = Array.isArray(verdict) && verdict.length === order.length && order.length > 0
    && hostRow.size === order.length && order.every((c, i) => verdict[i] && verdict[i].d === c.driverId);
  const dnfOf = (c) => {
    const e = hostRow.get(c.driverId);
    // A DISQUALIFICATION says why in the same place (FIA 2026 SR B6.3.6: one dry compound).
    const local = c.retired ? (c.dnf || "dnf") : c.dsq ? "DSQ — " + c.dsq : null;
    if (!e) return local;
    if (e.r != null) return e.r || null;
    return e.t > 0 ? null : local;
  };
  // A guest's order and verdict are host-owned. Use those same timing, penalty,
  // and lap fields for the official summary; local reliability can classify a
  // different car and must never leak into the host's result arithmetic.
  const sourceOf = (c) => {
    if (!hasCanonicalHost) return c;
    const e = hostRow.get(c.driverId);
    if (!e) return null;
    const data = Object.assign({}, c);
    data.finishT = typeof e.t === "number" && isFinite(e.t) ? e.t : null;
    data.penalty = typeof e.p === "number" && isFinite(e.p) ? e.p : null;
    data.penaltyWhy = typeof e.w === "string" && e.w ? e.w : null;
    data.lap = typeof e.lap === "number" && isFinite(e.lap) ? e.lap : null;
    data.retired = !!e.r;
    data.finished = !data.retired && data.finishT > 0;   // RESULT can arrive before the finishing pose
    return data;
  };
  const timing = guest && !hasCanonicalHost ? null : timingSummary(G, order, dnfOf, sourceOf);
  if (timing) {
    const box = document.createElement("div");
    box.className = "sel-label";
    box.setAttribute("data-say", "");
    box.textContent = tr("results.winnerElapsed", { code: timing.winner.code || tr("results.winner", null, "WINNER"), name: timing.winner.name || "", time: timing.text }, "OFFICIAL WINNER ELAPSED — {code}  {name}: {time}");
    els.resultsTable.appendChild(box);
  }
  const storyMod = dep.ResultsStory; if (storyMod) {
    const story = storyMod.render(G, order, { dnfOf, watched, duel: race && race.duel, points: table,
      fastestLap: !sprint && G.seasonMode && season ? season.lastFl : null });
    if (story) els.resultsTable.appendChild(story);
  }
  const raceChips = dep.ShareCardChips; if (!watched && !G.practice && order.length && raceChips && raceChips.available()) {
    // Plain data built now, not at tap: a chip closure over `order` (the cars) and G.track kept the
    // finished race's built track reachable after the next circuit was built (race-cycle-memory.spec.js).
    const raceCard = ShareCardData.fromRace(order, { dnfOf, points: table, title: sprint ? "SPRINT RESULT" : G.seasonMode ? "ROUND " + raced + " RESULT" : "RACE RESULT",
      trackId: track.def.id, trackName: track.def.name, color: (c) => seatColor(G, c), fastestLap: !sprint && G.seasonMode && season ? season.lastFl : null });
    // Keep sharing above the podium on short screens, with the table as fallback when there is no story.
    const shareHost = els.resultsTable.querySelector('[data-results-part="head"]') || els.resultsTable;
    raceChips.append(shareHost, "res-race-card", () => raceCard, "race-" + raceCard.trackId);
  }
  const playerPlace = order.findIndex((c) => c.isPlayer);
  if (playerPlace >= 0 && !watched) {
    const self = order[playerPlace], verdict = sourceOf(self), elapsed = correctedFinish(verdict);
    const placed = dep.ResultsStory?.placeLabel(self, dnfOf(self), playerPlace + 1);
    const card = document.createElement("div"); card.className = "res-personal";
    const heading = document.createElement("strong"); heading.textContent = tr("results.yourRace", null, "YOUR RACE") + " · " + (placed || (dnfOf(self) ? outOf(dnfOf(self)) : self.classified === false ? "NC" : "P" + (playerPlace + 1)));
    const detail = document.createElement("span");
    // The card the player reads without scrolling to their row: where they
    // started (gridPos, game.js's grid build) and the places gained, their best
    // lap (★ when it is the race's fastest, the badge rule's field above) and
    // the penalty time the classification carried.
    const parts = [self.name];
    if (elapsed != null) parts.push(raceClock(G, elapsed));
    const classified = (!dnfOf(self) || !!placed) && self.classified !== false;
    if (self.gridPos > 0) {
      const gained = classified ? self.gridPos - (playerPlace + 1) : 0;
      parts.push(tr("results.fromGrid", { pos: trN(self.gridPos) }, "FROM P{pos}") + (gained ? " (" + (gained > 0 ? "▲" : "▼") + Math.abs(gained) + ")" : ""));
    }
    if (isFinite(self.best) && self.best > 0) {
      let fl = Infinity;
      for (const c of order) if (!dnfOf(c) && c.best < fl) fl = c.best;   // host-aware, like the heading (#11843 R3)
      parts.push(tr("results.best", null, "BEST") + " " + fmtLap(self.best, "-") + (self.best === fl ? " ★" : ""));
    }
    const pen = verdict && verdict.penalty;
    const penWhy = verdict && verdict.penaltyWhy;
    if (pen > 0) parts.push("PEN +" + pen + "s" + (penWhy ? " (" + penWhy + ")" : ""));
    detail.textContent = parts.join(" · ");
    card.append(heading, detail);
    const margin = friend ? "" : finishMargin(order, playerPlace, dnfOf, sourceOf);   // two phones' clocks do not agree to hundredths
    if (margin) { const m = document.createElement("strong"); m.id = "res-margin"; m.textContent = margin; card.appendChild(m); }
    els.resultsTable.appendChild(card);
  }
  if (badges && badges.length) els.resultsTable.appendChild(badgeCard(badges));
  appendCoachCards(G, els.resultsTable, watched, tr, trN, {
    friend, order, sourceOf, dnfOf,
  });   // STEWARDS + COACH INSIGHT (results-coach.js)
  // A NUMBER, read out here: a closure that names `track` pins the built circuit for as long as any chip or
  // button of this sheet lives, since closures share one scope (race-retain-vm.test.mjs).
  const L = track && track.total > 0 ? track.total : 0;
  const classification = rankingList(els.resultsTable, tr("results.raceClassification", null, "Race classification"), "race");
  order.forEach((c, i) => {
    const dnf = dnfOf(c);
    const nc = c.classified === false && !dnf;   // a guest's c.classified is the host verdict (game.js adopt path), as YOUR RACE reads it
    const nm = document.createElement("div"); nm.className = "res-name";
    const pt = document.createElement("span"); pt.className = "res-pts";
    const other = c.human && !c.local ? " q-real" : "";
    const row = buildRow({ pos: nc ? "NC" : i + 1, color: seatColor(G, c), name: nm, pts: pt, podium: nc ? 0 : i + 1,
      cls: `${c.isPlayer ? " you" : ""}${other}`, team: c.team.name || c.team.id, swatchHidden: true });
    row.style.setProperty("--i", i);   // settle stagger, css/components.css
    // A retirement says WHY in the place a penalty would say how much: the two
    // never co-occur (a car that stopped was not given time back).
    // Set textContent FIRST — it replaces ALL children, so the PLAYER tag must
    // append after it (appending first silently destroyed the tag every race).
    // A lapped finisher is flagged at its next crossing (RaceControl.flagOut),
    // so its lap count is what separates it from the winner — say so.
    const winnerData = order[0] ? sourceOf(order[0]) : null;
    const carData = sourceOf(c) || {};
    // When neither side took the flag, lap counters trail progress on the road
    // (#14995); once flagged, keep the crossing counters (RaceControl.classify).
    const lapsAt = (d) => (d.lap | 0) + (d.finished ? 0 : 1);
    // A result taken back to an earlier lap (RaceControl.countback) counts the gap there, not where the cars are now.
    const backW = hasCanonicalHost || !order[0] ? null : RaceControl.resultLap(order[0]), backC = RaceControl.resultLap(c);
    let down = 0;
    if (!dnf && backW !== null && backC !== null) down = Math.max(0, backW - backC);
    else if (!dnf && winnerData && typeof winnerData.lap === "number" && isFinite(winnerData.lap) &&
        typeof carData.lap === "number" && isFinite(carData.lap)) {
      if (!winnerData.finished && !carData.finished && L > 0 &&
          Number.isFinite(winnerData.prog) && Number.isFinite(carData.prog)) {
        down = Math.max(0, Math.floor((winnerData.prog - carData.prog) / L));
      } else {
        down = Math.max(0, lapsAt(winnerData) - lapsAt(carData));
      }
    }
    const suffix = dnf ? `  (${dnf})` : carData.penalty ? `  (+${carData.penalty}s${carData.penaltyWhy ? " " + carData.penaltyWhy : ""})` : "";
    const downSuffix = down ? "  (" + (down > 1 ? tr("results.lapsDown", { laps: trN(down) }, "+{laps} LAPS") : tr("results.lapDown", { laps: trN(down) }, "+{laps} LAP")) + ")" : "";
    nm.textContent = `${c.code}  ${c.name}${suffix}${downSuffix}`;
    if (other) {
      // Text as well as colour, for the same reason the quali sheet does it.
      const tag = document.createElement("span");
      tag.className = "q-real-tag"; tag.textContent = " " + tr("results.player", null, "PLAYER");
      nm.appendChild(tag);
    }
    // "+FL": this round's fastest-lap point (SeasonCal.award sets lastFl only
    // when the format pays it, and only to a top-ten finisher).
    const fl = !sprint && G.seasonMode && season && season.lastFl === c.driverId && !dnf ? 1 : 0;
    // A CLASSIFIED retirement (past 90 % of the winner's laps, endRace sets
    // c.classified) is paid by SeasonCal.award / Career.settleRound: the row
    // shows those points, and its reason stays in the name suffix above.
    // NOT CLASSIFIED: still running below 90 % of the winner's laps (RaceControl.classify).
    const paid = c.classified !== false && ((!dnf && !nc) || (c.classified && !c.dsq));
    pt.textContent = G.practice && !watched ? tr("results.unscored", null, "Unscored")
      : paid ? fmtPts((table[i] || 0) + fl) + (fl ? " +FL" : "") : nc ? fmtPts(0) : outOf(dnf);
    if (timing && !dnf && c !== timing.winner && typeof carData.lap === "number" &&
        isFinite(carData.lap) && carData.lap === timing.winnerLap) {
      const official = correctedFinish(carData);
      const gap = official == null ? null : official - timing.winnerTime;
      if (gap != null && isFinite(gap) && gap >= 0) {
        const gapText = "+" + gap.toFixed(3) + "s";
        const gapEl = document.createElement("span");
        gapEl.className = "q-time"; gapEl.textContent = gapText;
        gapEl.setAttribute("aria-label", tr("results.gapBehind", { gap: gapText }, "{gap} behind winner"));
        nm.appendChild(gapEl);
      }
    }
    const strip = stintStrip(c);
    if (strip) { row.insertBefore(strip.strip, pt); nm.appendChild(strip.details); }
    classification.appendChild(row);
  });
  // THE ROUND'S EARNINGS. Career only, and only for a round that just settled.
  // Every figure here comes straight off Career.settleRound()'s return, so the
  // player is told by how much the balance moved and for what.
  const st = G.careerSettlement;
  if (st) {
    const box = document.createElement("div");
    box.className = "res-settle";
    box.setAttribute("data-say", "");
    const h = document.createElement("div");
    h.className = "res-settle-head";
    h.textContent = st.dnf ? tr("results.roundSettledDNF", { reason: st.dnf }, "ROUND SETTLED — DNF ({reason})") : tr("results.roundSettled", null, "ROUND SETTLED");
    box.appendChild(h);
    const addRow = (cls, label, valueText) => settleRow(box, cls, label, valueText);
    // Signed, and only when non-zero: a driver career has no wage bill and a
    // missed brief pays nothing, and a column of zeroes reads as a bug.
    const line = (k, v, cls) => {
      if (!v) return;
      addRow(`res-settle-row${cls ? ` ${cls}` : ""}`, (typeof k === "function" ? k() : k), `${v > 0 ? "+" : "\u2212"}${trN(Math.abs(v))} cr`);
    };
    line(() => tr("results.prizeMoney", { position: trN(st.pos) }, "Prize money — P{position}"), st.prize);
    line(() => tr("results.matePrizeMoney", { position: trN(st.matePos) }, "Prize money — team-mate P{position}"), st.matePrize);   // MY TEAM owns both cars
    line(tr("results.salary", null, "Salary"), st.salary);
    line(() => tr("results.pointsBonus", { points: trN(st.pts) }, "Points bonus — {points} pts"), st.bonus);
    if (st.obj) {
      line(Career.objectiveLabel(st.obj), st.obj.done ? Career.OBJ_BONUS : 0);
      if (!st.obj.done) addRow("res-settle-row missed", Career.objectiveLabel(st.obj), tr("results.missed", null, "MISSED"));
    }
    line(st.stakeNet > 0 ? tr("results.stakeWon", null, "Stake won") : tr("results.stakeLost", null, "Stake lost"), st.stakeNet);
    line(tr("results.sponsorBonus", null, "Sponsor bonus"), st.sponsorPay);
    if (st.sponsorVerdict) {
      const v = st.sponsorVerdict;
      addRow("res-settle-row" + (v.met ? "" : " missed"), tr("results.sponsorTarget", { target: v.label }, "Sponsor target — {target}"),
        (v.met ? tr("results.met", null, "MET") : tr("results.missed", null, "MISSED")) + (v.reason ? " · " + v.reason : ""));
    }
    line(tr("results.driverWages", null, "Driver wages"), -(st.wagesPaid ?? st.wages));   // what the zero floor let them take
    addRow("res-settle-row total", tr("results.balance", null, "BALANCE"), `${trN(st.money)} cr`);
    addRow("res-settle-row rep", tr("results.reputation", null, "Reputation"), `${trN(Math.round(st.rep))} / ${trN(100)}`);
    // Craft pays reputation, never money, so it sits BELOW the balance line and
    // outside the credit column — a percentage there would read as an unpaid fee.
    // A bare percentage is a score with no explanation, which is the thing this
    // sheet already got wrong once, so the round debrief follows it: the same
    // events RaceInsights logged all race, condensed to the ones that cost craft,
    // with the laps to go and look at. Nothing when the race was faultless.
    if (typeof st.craft === "number") {
      addRow("res-settle-row rep", tr("results.raceCraft", null, "Race craft"), `${trN(Math.round(st.craft * 100))}%`);
      appendCraft(box, self0, selfAt + 1);
    }
    if (st.unsaved) {
      const unsaved = document.createElement("div");
      unsaved.id = "res-settle-unsaved";
      unsaved.textContent = tr("results.sessionOnly", null, "SESSION ONLY — this result has not been saved to this device.");
      box.appendChild(unsaved);
    }
    if (typeof CareerMediaUi !== "undefined" && CareerMediaUi.append) CareerMediaUi.append(G, box, tr);
    els.resultsTable.appendChild(box);
  } else if (refused) {
    const box = document.createElement("div");
    box.className = "res-settle";
    box.setAttribute("data-say", "");
    const h = document.createElement("div");
    h.className = "res-settle-head";
    h.textContent = tr("results.roundNotSaved", { round: trN(raced) }, "ROUND {round} NOT SAVED");
    const why = document.createElement("div");
    why.id = "res-settle-unsaved";
    const r = (lost || unsavedWhy).reason;
    why.textContent = lost ? (r === "conflict" ? tr("results.seasonConflict", null, "This championship changed in another tab.")
      : tr("results.seasonNotSaved", null, "This championship could not be saved."))
      + " " + (uncounted ? tr("results.seasonNotAdded", null, "This result was not added to the standings.")
        : tr("results.seasonPointsLost", null, "The points below are lost when you reload."))
      : (r === "conflict" ? tr("results.notSavedConflict", null, "This career changed in another tab.")
      : /^writer-/.test(r) ? tr("results.notSavedWriter", null, "Another tab or window is saving this career.")
      : r === "newer-version" ? tr("results.notSavedNewer", null, "A newer version of the game saved this career. Reload to update.")
      : tr("results.notSavedOther", null, "This career could not be saved."))
      + " " + tr("results.notSavedEffect", null, "No points or credits were paid; the round is still to race.");
    box.append(h, why);
    appendCraft(box, self0, selfAt + 1);   // the save was refused, but the race was still driven
    els.resultsTable.appendChild(box);
  }

  if (G.seasonMode) {
    // Driver championship (top 10)
    const head = document.createElement("div");
    head.className = "sel-label";
    head.textContent = uncounted ? tr("results.driversUnchanged", null, "DRIVERS — THIS ROUND NOT COUNTED") : sprint ? tr("results.driversAfterSprint", null, "DRIVERS — AFTER THE SPRINT") : tr("results.driversAfterRound", { round: trN(season.round) }, "DRIVERS — AFTER ROUND {round}");
    els.resultsTable.appendChild(head);
    // SeasonCal.rank, not a bare points sort: equal points fall to countback
    // there and the STANDINGS sheet already used it — this list put whoever
    // was earlier in the field order first and the two screens disagreed.
    const driverRanking = rankingList(els.resultsTable, tr("results.driverStandings", null, "Driver standings"), "drivers");
    const all = seasonTable(cars, season).slice(0, 10);
    all.forEach((c, i) => {
      rankRow(driverRanking, i, seatColor(G, c), c.name ? `${c.code}  ${c.name}` : c.code,
        ptsLabel(season, c.driverId), c.isPlayer ? " you" : "", seatTeam(c));
    });
    appendConstructorStandings(G, els.resultsTable, season, 5);
    // The view marker distinguishes a race result from the champion panel;
    // navigation never depends on this translated action label. The label names the mode's NEXT hook (GameModes, #9562 m3).
    els.resNext.textContent = GameModes.resultsHook(G, "next").mode === "career" ? tr("results.returnToCareer", null, "RETURN TO CAREER")
      : sprint ? tr("results.toGrandPrix", null, "TO THE GRAND PRIX")
      : season.round >= SeasonCal.rounds(season) ? tr("results.viewChampion", null, "VIEW CHAMPION") : tr("results.nextRound", null, "NEXT ROUND");
  } else {
    els.resNext.textContent = watched ? tr("results.watchAgain", null, "WATCH AGAIN") : friend ? tr("results.raceAgainSolo", null, "RACE AGAIN (SOLO)") : tr("results.raceAgain", null, "RACE AGAIN");   // a watched real race re-runs the replay, it is not a new race
    if (friend) {
      const hint = document.createElement("div");
      hint.className = "res-personal";
      hint.setAttribute("data-results-part", "room");
      const note = document.createElement("span");
      note.textContent = tr("results.friendRoomClosed", null, "The friend room closes when you leave. NEW FRIEND ROOM, or RACE A FRIEND on the title screen, starts another.");
      hint.appendChild(note);
      els.resultsTable.appendChild(hint);
    }
  }
  winnerChip(els, order.length && !dnfOf(order[0]) ? order[0].code || "" : "");
  // After the ranking hook above, so a format's own order is the one run back (game.js offerRunBack).
  runBackButton(els, race && race.runBack ? race.runBack(order) : 0, race && race.runBack);
  if (!late) resultsAtTop(els.resultsTable);   // a late redraw keeps the reader's place
  fitPinsSoon();
  sayCards(els.results, els.resultsTable, order);
}

function buildTTResults() {
  dropSaid();
  noteLastSession("tt");
  const els = G.els;
  if (els.results) els.results.dataset.resultsView = "tt";
  const track = G.track;
  els.resultsTable.textContent = "";
  const ghostStrip = GhostChallengeCard.strip(G); if (ghostStrip) els.resultsTable.appendChild(ghostStrip);   // #13569: a #ghost= link's verdict leads
  els.resultsTitle.style.color = "";
  if (els.resMenu) { els.resMenu.textContent = tr("results.menu", null, "MENU"); els.resMenu.dataset.friend = ""; }   // a friend race's NEW FRIEND ROOM label (and action) must not outlive it
  const daily = G.daily?.current?.();
  const standard = daily?.class === "standard", titleVars = { track: track.def.name };
  if (daily?.weekly) els.resultsTitle.textContent = standard
    ? tr("results.weeklyStandard", titleVars, "{track} — WEEKLY CUP STANDARD")
    : tr("results.weeklyOpen", titleVars, "{track} — WEEKLY CUP OPEN");
  else if (daily?.evening) els.resultsTitle.textContent = standard
    ? tr("results.eveningStandard", titleVars, "{track} — EVENING RUN STANDARD")
    : tr("results.eveningOpen", titleVars, "{track} — EVENING RUN OPEN");
  else if (daily) els.resultsTitle.textContent = standard
    ? tr("results.dailyStandard", titleVars, "{track} — DAILY STANDARD")
    : tr("results.dailyOpen", titleVars, "{track} — DAILY OPEN");
  else els.resultsTitle.textContent = tr("results.ttTitle", titleVars, "{track} — TIME TRIAL");
  winnerChip(els, ""); runBackButton(els);
  const best = G.records.acceptedBest ? G.records.acceptedBest() : G.player.best;
  const newRecord = G.records.acceptedNewRecord ? G.records.acceptedNewRecord() : G.ttNewRecord;

  const { row: head } = pairRow(newRecord ? tr("results.newRecord", null, "★ NEW RECORD") : tr("results.sessionBest", null, "SESSION BEST"),
    isFinite(best) ? fmtLap(best, "-") : tr("results.noValidLap", null, "NO VALID LAP"));
  head.className = "res-row you";
  head.style.fontSize = "var(--fs-5)";   // follows TEXT SIZE; a px here did not (UI contract gap 23)
  els.resultsTable.appendChild(head);

  const weekend = weekendRows(G, { best });
  function comparison(label, reference) {
    const delta = +(best - reference).toFixed(3);
    const value = delta === 0 ? tr("results.tied", null, "TIED") : `${delta > 0 ? "+" : ""}${delta.toFixed(3)}s`;
    const { row, value: marker } = pairRow(label, value);
    if (delta) marker.style.color = delta < 0 ? "var(--faster)" : "var(--slower-ink)";
    els.resultsTable.appendChild(row);
  }

  if (isFinite(best) && G.records.acceptedPriorBest) {
    const prior = G.records.acceptedPriorBest();
    if (isFinite(prior)) comparison(tr("results.priorPB", null, "VS PRIOR PB"), prior);
    else if (!weekend) els.resultsTable.appendChild(pairRow(tr("results.personalBest", null, "PERSONAL BEST"),
      tr("results.firstComparableLap", null, "FIRST COMPARABLE LAP")).row);
  }

  const guestGhost = GhostShare.hasGuest();
  let cardRival = null;
  if (guestGhost) {
    const guest = GhostShare.guest();
    const matches = G.records.matchesContext?.(guest.context);
    if (matches !== false) cardRival = guest.ghost;
    const note = document.createElement("p");
    note.className = "res-row";
    note.textContent = GhostShare.contextNotice(matches ? G.records.key() : guest.context, G.records.key());
    els.resultsTable.appendChild(note);
    const rival = GhostShare.bestTime();
    if (isFinite(best) && isFinite(rival) && matches !== false) comparison(tr("results.rivalGhost", null, "RIVAL GHOST"), rival);
  }
  if (daily && G.daily.shareResult) {
    const dailyBest = G.daily.shareResult().best;
    els.resultsTable.appendChild(pairRow(tr("results.dailyBest", { day: daily.day }, "{day} BEST WITH THIS SETUP"),
      isFinite(dailyBest) ? fmtLap(dailyBest, "-") : tr("results.noValidLap", null, "NO VALID LAP")).row);
  }

  // MEDAL. Thresholds from the model's pole for this circuit at this pace and
  // difficulty (Quali.referencePole("medal")): platinum beats it by 1 %, gold beats it, silver within 3 %, bronze
  // within 7 %. The medal held is the GHOST lap's (Ghost.medal), so it is
  // always the lap the player can race against.
  const pole = G.referencePole ? G.referencePole("medal") : 0;
  const dailyOn = !!(G.daily && G.daily.isActive && G.daily.isActive());
  if (pole > 0 && !weekend) {   // an event earns no medal
    const held = medalShown(Ghost.medal(), dailyOn);
    // A daily cannot earn platinum (#10754), so the next target stays on the three-tier ladder.
    const ladder = dailyOn ? Quali.MEDALS.filter(([m]) => m !== "platinum") : Quali.MEDALS;
    const next = ladder.slice().reverse().find(([m]) => !held || Quali.MEDAL_RANK[m] > Quali.MEDAL_RANK[held]);
    const { row: mr, label: ml } = pairRow(tr("results.replayMedal", { medal: held ? medalName(held) : tr("results.noMedal", null, "NONE YET") }, "REPLAY MEDAL — {medal}"),
      next ? tr("results.nextMedal", { medal: medalName(next[0]), time: fmtLap(pole * next[1], "-") }, "NEXT {medal} ≤ {time}") : tr("results.poleTime", { time: fmtLap(pole, "-") }, "POLE {time}"));
    if (held) ml.style.color = medalColour(held);
    els.resultsTable.appendChild(mr);
  }
  // BEST EVER (#9564): the class's stored medal (apex26.ttMedals.v1) outlives a cleared or replaced ghost.
  const ever = medalShown(G.records.classMedal ? G.records.classMedal() : null, dailyOn);
  if (ever) {
    const { row: er, value: ev } = pairRow(tr("results.bestEverMedal", null, "BEST EVER MEDAL"), medalName(ever));
    er.id = "res-tt-best-medal";
    ev.style.color = medalColour(ever);
    els.resultsTable.appendChild(er);
  }

  // leaderboard header
  const lbHead = document.createElement("div");
  lbHead.className = "sel-label";
  lbHead.id = "res-tt-board";
  lbHead.textContent = tr("results.matchingSetup", { track: track.def.name }, "MATCHING SETUP & CONDITIONS — {track}");
  els.resultsTable.appendChild(lbHead);

  const leaderboard = rankingList(els.resultsTable, tr("results.ttLeaderboard", null, "Time trial leaderboard"), "laps");
  const trackId = track.def.id, trackName = track.def.name;   // strings: no closure on this sheet may hold G.track
  const board = G.records.board(trackId);
  board.forEach((e, i) => {
    const team = G.teamById(e.teamId);
    const name = `${e.code}  ${e.name}${team ? `  · ${team.short}` : ""}`;
    rankRow(leaderboard, i, G.cssCol(Teams.ink(team) || [0.5, 0.5, 0.5]), name,
      fmtLap(e.t, "-"), e.ts >= G.ttSessionTs ? " you" : "", "", true);
  });

  // DAILY: the shareable line, copied on tap (clipboard needs a secure
  // context; a refused copy shows the text in a selectable line, #14412).
  if (G.daily && G.daily.isActive()) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "sel-chip";
    btn.id = "res-daily-share";
    btn.textContent = daily?.weekly ? tr("results.copyWeeklyResult", null, "COPY WEEKLY RESULT")
      : daily?.evening ? tr("results.copyEveningResult", null, "COPY EVENING RESULT") : tr("results.copyDailyResult", null, "COPY DAILY RESULT");
    const label = btn.textContent;
    btn.onclick = () => {
      const text = G.daily.shareText() + (dep.DailyGrid ? dep.DailyGrid.playLine(daily) : "");   // today's medal, from today's best (daily-challenge.js)
      const settle = (ok) => GhostChallengeCard.copyResult(btn, ok, text, label, tr("results.copied", null, "COPIED"));
      ApexClipboard.write(text).then(settle, () => settle(false));
    };
    els.resultsTable.appendChild(btn);
    if (dep.DailyGrid) dep.DailyGrid.mount(els.resultsTable, G, tr, { medals: Quali.MEDALS, clipboard: ApexClipboard });   // COPY RESULT GRID + SHOW TIME (#13568)
    const dailyChips = dep.ShareCardChips; if (typeof G.daily.card === "function" && dailyChips) {
      let daily = null;   // one card() per tap: the builder and the share text read the same result
      dailyChips.append(els.resultsTable, "res-card-share", () => (daily = G.daily.card()).model,
        () => daily ? daily.name : "daily", () => daily ? daily.text : "");
    }
    if (!daily?.weekly && !daily?.evening && dep.ShareCode?.encode) {
      const codeBtn = document.createElement("button");
      codeBtn.type = "button";
      codeBtn.className = "sel-chip";
      codeBtn.id = "res-daily-share-code";
      codeBtn.textContent = tr("results.copyDailyCode", null, "COPY DAILY CODE");
      codeBtn.onclick = () => {
        const encoded = dep.ShareCode.encode("daily", G.daily.shareResult());
        if (!encoded.ok) { codeBtn.textContent = tr("results.unavailable", null, "UNAVAILABLE"); return; }
        const settle = (ok) => GhostChallengeCard.copyResult(codeBtn, ok, encoded.code,
          tr("results.copyDailyCode", null, "COPY DAILY CODE"), tr("results.copied", null, "COPIED"));
        ApexClipboard.write(encoded.code).then(settle, () => settle(false));
      };
      els.resultsTable.appendChild(codeBtn);
    }
    const pad = !daily?.evening ? G.paddock : null;   // null until LAZY_RESULTS_SHEET's paddock.js is in
    const league = pad ? pad.activeLeague() : null;
    if (league) {
      const padBtn = document.createElement("button");
      padBtn.type = "button";
      padBtn.className = "sel-chip";
      padBtn.id = "res-paddock-post";
      padBtn.textContent = tr("results.paddockPost", null, "POST TO PADDOCK");
      padBtn.onclick = () => {
        const built = pad.buildDailyResult(G, Ghost.snapshot());
        if (!built.ok) { padBtn.textContent = built.reason === "no-lap" ? tr("results.paddockNoLap", null, "NO LAP YET") : tr("results.unavailable", null, "UNAVAILABLE"); return; }
        const decoded = Paddock.decodeResult(built.code);
        if (decoded && decoded.ok) pad.applyResult(decoded);
        const settle = (ok) => GhostChallengeCard.copyResult(padBtn, ok, built.code,
          tr("results.paddockPost", null, "POST TO PADDOCK"), tr("results.copied", null, "COPIED"));
        ApexClipboard.write(built.code).then(settle, () => settle(false));
      };
      els.resultsTable.appendChild(padBtn);
      const nudge = pad.postedTodayNudge(league, daily.day);
      const padNote = document.createElement("p");
      padNote.className = "res-row";
      padNote.textContent = tr("results.paddockNote", { posted: nudge.label }, "{posted} · paste codes or use invite links to sync tables (honour system)");
      els.resultsTable.appendChild(padNote);
    }
  }

  // Portable PB export. The guest slot is deliberately not exported here:
  // results share the lap this player owns, and installGuest never writes it.
  const shareGhost = weekend ? null : Ghost.snapshot();   // an event's lap is not saved: these would send an older one
  if (shareGhost) {
    const shareOpts = {
      track: trackId,
      context: Ghost.context(),
      // A day tag only restages the plain Daily on the receiving side (#8664).
      day: daily && !daily.evening && !daily.weekly ? daily.day : null,
      class: daily?.class,   // open or standard: the link restages the same one (#14888)
      cond: { weather: G.weatherArc ? G.weatherArc.from : G.raceWeather, tod: G.raceTimeOfDay },   // the lap's start, restaged by the link (#6884 A3)
    };
    const ghostChips = dep.ShareCardChips; if (ghostChips) ghostChips.append(els.resultsTable, "res-ghost-card", () => {
      const shareLap = dep.ShareCode; const lap = shareLap ? shareLap.encode("lap", { track: trackId, day: shareOpts.day, time: shareGhost.time,
        ...(shareOpts.day && shareOpts.class === "open" ? { class: "open" } : {}) }) : {};
      return ShareCardData.fromGhost(shareGhost, cardRival, { trackId,
        trackName, day: shareOpts.day, link: lap.ok ? lap.url : null, rivalName: cardRival ? tr("results.rival", null, "RIVAL") : "" });
    }, "lap-" + trackId);
    // Encoded on the first COPY tap, not per build: encode thins/deflates up to five passes (#11843 R2).
    let encoded = null;
    const getEncoded = () => encoded || (encoded = Promise.resolve().then(() => GhostShare.encode(shareGhost, shareOpts))
      .catch(() => ({ ok: false, reason: "error" })));
    let fallbackBox = null;   // ONE box per sheet: each refused tap reuses it (it stacked a duplicate id)
    const fallback = (btn, value, label) => {
      const box = fallbackBox || (fallbackBox = document.createElement("textarea"));
      box.id = "res-ghost-copy-fallback";
      box.className = "sel-chip";
      box.readOnly = true;
      box.value = value;
      box.setAttribute("aria-label", tr("results.selectCopyLabel", { label }, "{label} — select and copy"));
      btn.insertAdjacentElement ? btn.insertAdjacentElement("afterend", box) : els.resultsTable.appendChild(box);
      if (box.focus) box.focus();
      if (box.select) box.select();
      ApexClipboard.copySelection();
      btn.textContent = tr("results.selectCopy", null, "SELECT & COPY");
    };
    const copy = async (btn, field, label) => {
      const shared = await getEncoded();
      if (!shared.ok) {
        btn.textContent = shared.reason === "too-large" ? tr("results.tooLargeDownload", null, "TOO LARGE — DOWNLOAD") : tr("results.unavailable", null, "UNAVAILABLE");
        return;
      }
      const value = shared[field];
      const ok = await ApexClipboard.write(value);
      if (ok) btn.textContent = tr("results.copied", null, "COPIED");
      else fallback(btn, value, label);
    };
    const action = (id, text) => {
      const btn = document.createElement("button");
      btn.type = "button"; btn.className = "sel-chip"; btn.id = id; btn.textContent = text;
      if (lapNote) btn.setAttribute("aria-describedby", lapNote.id);
      els.resultsTable.appendChild(btn);
      return btn;
    };
    // These send the stored lap, not the headline's session best: name it when the two print differently (#14919).
    const savedLap = fmtLap(shareGhost.time, "-");
    const lapNote = savedLap !== fmtLap(best, "-") ? document.createElement("p") : null;
    if (lapNote) {
      lapNote.className = "res-row"; lapNote.id = "res-ghost-lap";
      lapNote.textContent = tr("results.sendsSavedLap", { time: savedLap }, "SENDS YOUR SAVED LAP {time}");
      els.resultsTable.appendChild(lapNote);
    }
    const link = action("res-ghost-copy-link", tr("results.copyLink", null, "COPY LINK"));
    link.onclick = () => copy(link, "url", tr("results.ghostLink", null, "Ghost link"));
    const code = action("res-ghost-copy-code", tr("results.copyCode", null, "COPY CODE"));
    code.onclick = () => copy(code, "code", tr("results.ghostCode", null, "Ghost code"));
    const download = action("res-ghost-download", tr("results.download", null, "DOWNLOAD"));
    download.onclick = async () => {
      if (download.disabled) return;
      const file = GhostShare.fileExport(shareGhost, shareOpts);
      if (!file.ok) { download.textContent = tr("results.unavailable", null, "UNAVAILABLE"); return; }
      download.disabled = true;
      download.textContent = tr("results.saving", null, "SAVING…");
      try {
        const blob = new Blob([file.text], { type: "application/json" });
        if (dep.NativeDownload.viable()) await dep.NativeDownload.saveBlob(blob, file.name);
        else dep.NativeDownload.saveLink(blob, file.name);
        download.textContent = tr("results.downloaded", null, "DOWNLOADED");
      } catch (e) {
        download.textContent = dep.NativeDownload.isCancelled(e) ? tr("results.cancelled", null, "CANCELLED") : tr("results.downloadFailed", null, "DOWNLOAD FAILED");
      } finally { download.disabled = false; }
    };
  }

  // Ghost clear link
  if (guestGhost || (!weekend && Ghost.hasGhost())) {   // an event did not set the saved lap
    const clrBtn = document.createElement("button");
    clrBtn.type = "button";
    clrBtn.className = "sel-chip";
    clrBtn.id = "res-ghost-clear";
    clrBtn.textContent = guestGhost ? tr("results.clearRivalGhost", null, "✕ CLEAR RIVAL GHOST") : tr("results.clearGhost", null, "✕ CLEAR GHOST");
    // Arm-then-confirm (G.armConfirm): one tap deleted the PB ghost AND its medal (#5672).
    clrBtn.onclick = () => G.armConfirm(clrBtn, dep.Dom && dep.Dom.isDesktop() ? "PRESS AGAIN TO CLEAR" : tr("results.clearGhostConfirm", null, "TAP AGAIN TO CLEAR"), () => {
      if (guestGhost) GhostShare.clearGuest();
      else if (!(G.records.clearGhost && G.records.clearGhost())) {   // this class only (#14888)
        clrBtn.textContent = tr("results.clearGhostFailed", null, "GHOST KEPT — RETRY CLEAR");
        return;
      }
      const remaining = G.records.board(trackId);
      G.ttRecord = remaining.length ? remaining[0].t : Infinity;
      // The rebuild destroys this button: keep focus on its slot (js/ui/modal.js).
      const modal = dep.TopModal; if (modal && modal.keepFocus) modal.keepFocus(els.results, buildTTResults);
      else buildTTResults();
    });
    els.resultsTable.appendChild(clrBtn);
  }

  els.resNext.textContent = tr("results.tryAgain", null, "TRY AGAIN");
  fitPinsSoon();
}

function buildStandings() {
  const season = G.season;
  const body = G.$("standings-body");
  body.textContent = "";
  function emptyStandings(message) {
    G.$("standings-title").textContent = tr("results.championshipStandings", null, "CHAMPIONSHIP STANDINGS");
    const note = document.createElement("div");
    note.setAttribute("data-results-part", "empty");
    note.textContent = message;
    body.appendChild(note);
  }
  if (!season) {
    emptyStandings(tr("results.noChampionship", null, "No championship is running — standings appear in a Season or a Career."));
    return;
  }
  const round = season.round;
  // Mid-weekend the sprint has scored but the round has not advanced, so
  // "AFTER ROUND r" would name the previous round while showing this one's
  // sprint points. Say which half of the weekend the table is standing on.
  const midWeekend = SeasonCal.midWeekend(season);
  const rounds = SeasonCal.rounds(season);
  // Until the first scoring session there are no rankings to share.
  if (round === 0 && !midWeekend && !Object.keys(season.pts).length && !Object.keys(season.teamPts || {}).length) {
    emptyStandings(tr("results.awaitingStandings", null, "Standings will appear after the first sprint or Grand Prix."));
    appendRoundInfo(body, season, rounds, midWeekend);
    return;
  }
  G.$("standings-title").textContent = round >= rounds
    ? tr("results.finalChampionship", null, "FINAL CHAMPIONSHIP")
    : midWeekend ? tr("results.championshipSprint", { round: trN(round + 1), rounds: trN(rounds) }, "CHAMPIONSHIP — AFTER THE SPRINT, ROUND {round} / {rounds}")
    : tr("results.championshipRound", { round: trN(round), rounds: trN(rounds) }, "CHAMPIONSHIP — AFTER ROUND {round} / {rounds}");

  const cars = G.cars;
  // Driver standings — all cars sorted by pts
  const drHead = document.createElement("div");
  drHead.className = "sel-label";
  drHead.textContent = tr("results.drivers", null, "DRIVERS");
  body.appendChild(drHead);

  const driverRanking = rankingList(body, tr("results.driverStandings", null, "Driver standings"), "drivers");
  const drList = Object.entries(season.pts)
    .sort((a, b) => SeasonCal.rank(season, a[0], b[0]));   // points, then countback
  const cardRows = [];
  drList.forEach(([driverId, pts], i) => {
    const c = cars.find((x) => x.driverId === driverId);
    const code = c ? c.code : ((season.driverCodes && season.driverCodes[driverId]) || driverId);
    const color = c ? seatColor(G, c) : "#555";
    // The title screen can still hold a one-off GP's grid: the save's own seat wins, and a career or older save has none (#15719).
    const you = season.you ? driverId === season.you : !!(c && c.isPlayer);
    cardRows.push({ code, name: c ? c.name : "", teamColor: color, value: ptsLabel(season, driverId), you });
    rankRow(driverRanking, i, color, `${code}${c ? `  ${c.name}` : ""}`,
      ptsLabel(season, driverId), you ? " you" : "",
      seatTeam(c || { team: Teams.LIST.find((t) => t.id === driverId.split(":")[0]) }));   // off this grid: the seat id names the team
  });
  const standChips = dep.ShareCardChips; if (standChips) {
    // The card stands where the title above stands: after the sprint, or at the season's end (#15380).
    const cardOpts = { round, rounds, sprint: midWeekend };
    if (round >= rounds && cardRows[0]) cardOpts.headline = tr("results.championHeadline", { code: cardRows[0].code }, "{code} IS WORLD CHAMPION");
    standChips.append(body, "standings-card", () => ShareCardData.fromSeason(cardRows, cardOpts),
      midWeekend ? "standings-sprint-" + (round + 1) : "standings-round-" + round);
  }

  appendConstructorStandings(G, body, season);
  appendRoundInfo(body, season, rounds, midWeekend);
}

function appendRoundInfo(body, season, rounds, midWeekend) {
  // Next round info. As SeasonCal.rounds(season): a season's own calendar wins, because on
  // the title screen SeasonCal.track() reads the setup draft (#14744). A career has no config.
  const round = season.round;
  const ids = G.flow !== "career" && season.config && season.config.trackIds;
  const own = Array.isArray(ids) && ids.length ? ids : undefined;
  const nextTrack = round >= rounds ? null : own ? Tracks.LIST.find((t) => t.id === own[round]) : SeasonCal.track(round);
  if (nextTrack) {
    const info = document.createElement("div");
    info.style.cssText = "margin-top:12px;font-size:var(--fs-micro);color:var(--round-info-ink,#9a9aa5);text-align:center";   // TEXT SIZE reaches it (gap 23)
    // From the pause menu this round is the one being driven, not the next.
    const live = G.state === "race" || G.state === "count";
    const lead = live ? tr("results.roundInProgress", { round: trN(round + 1) }, "IN PROGRESS: ROUND {round}") : midWeekend ? tr("results.nextGrandPrixRound", { round: trN(round + 1) }, "NEXT: GRAND PRIX, ROUND {round}") : tr("results.nextRoundN", { round: trN(round + 1) }, "NEXT: ROUND {round}");
    info.textContent = tr("results.nextRoundDetails", { round: lead, track: nextTrack.name, grandPrix: SeasonCal.gpName ? SeasonCal.gpName(nextTrack, own) : nextTrack.gp }, "{round} — {track} ({grandPrix})");
    body.appendChild(info);
  }
}

function buildChampion() {
  dropSaid();
  const els = G.els;
  if (els.results) els.results.dataset.resultsView = "champion";
  const season = G.season;
  // Countback decides a tie for the title (SeasonCal.rank); a points-only sort
  // crowned whichever tied driver came first in the field order.
  const sorted = seasonTable(G.cars, season);
  const champ = sorted[0];
  const champColor = seatColor(G, champ);
  els.resultsTitle.textContent = tr("results.worldChampion", null, "WORLD CHAMPION");
  winnerChip(els, ""); runBackButton(els);
  els.resultsTitle.style.color = champColor;
  els.resultsTable.textContent = "";
  const banner = document.createElement("div");
  banner.style.cssText = `text-align:center;padding:18px 0 10px;font-weight:900;font-style:italic;font-size:1.4em;color:${champColor}`;
  banner.textContent = champ.name ? `${champ.code}  ${champ.name}` : champ.code;
  const teamBanner = document.createElement("div");
  // Theme tokens, not a hard-coded #aaa: the LIGHT theme drew grey on a light sheet.
  teamBanner.style.cssText = "text-align:center;font-size:0.8em;color:var(--dim);margin-bottom:14px;letter-spacing:var(--ls-5)";
  teamBanner.textContent = String(champ.team.name || "").toUpperCase();
  els.resultsTable.append(banner, teamBanner);
  const head = document.createElement("div");
  head.className = "sel-label";
  head.textContent = tr("results.finalStandings", null, "FINAL STANDINGS");
  els.resultsTable.appendChild(head);
  const driverRanking = rankingList(els.resultsTable, tr("results.finalDriverStandings", null, "Final driver standings"), "drivers");
  sorted.forEach((c, i) => {   // p1: on a phone a first row that is only `you` is pushed a screen down (css/overlays.css --you-clear)
    rankRow(driverRanking, i, seatColor(G, c), c.code, ptsLabel(season, c.driverId), c.isPlayer ? (i ? " you" : " p1 you") : "", seatTeam(c));
  });
  const champChips = dep.ShareCardChips; if (champChips) {
    const champRows = sorted.map((c) => ({ code: c.code, name: c.name, teamColor: seatColor(G, c), value: ptsLabel(season, c.driverId), you: !!c.isPlayer }));   // plain rows: the chip must not hold the cars
    const champOpts = { round: season.round, rounds: SeasonCal.rounds(season), headline: tr("results.championHeadline", { code: champ.code }, "{code} IS WORLD CHAMPION") };
    champChips.append(els.resultsTable, "res-champion-card", () => ShareCardData.fromSeason(champRows, champOpts), "champion");
  }
  els.resNext.textContent = G.flow === "career" ? tr("results.returnToCareer", null, "RETURN TO CAREER") : tr("results.mainMenu", null, "MAIN MENU");
  G.announce(tr("results.championAnnouncement", { code: champ.code }, "{code} IS WORLD CHAMPION!"), 4);
  fitPinsSoon();
  // endRace already played the finish fanfare; a second finish() here stacked blips on the season finale.
}

return { buildResults, buildTTResults, buildStandings, buildChampion };
}

return { create, row: buildRow };
})();
Object.freeze(GameResultsSheet);
