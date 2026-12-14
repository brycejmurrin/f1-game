/* Apex 26 — CareerObjectives: the round brief (#9277 m2, out of career.js). LAZY_CAREER: every door that reads a
 * brief awaits the career bundle (the career screen mounts after it; startRaceBody refuses a career race without
 * it), and Career answers null / "" / false before it lands, as era() does for Regulations. Pure reads of the save
 * Career hands in; the one write (chooseObjective) stays in Career, behind its commit(). */
const CareerObjectives = (function () {
"use strict";

const clamp = M4.clamp;

// One brief per round, drawn from the career seed so a refresh cannot reroll it.
// The save stores {round, type, value, done}, never the sentence (prose in a save
// needs a migration to reword); `round` matters because endRace() advances the
// calendar BEFORE settleRound() runs.
const KINDS = [
  { type: "finish", value: (team, api) => clamp(api.expectedFinish(team) - 1, 1, 20) },
  { type: "beatMate", value: () => 0 },
  { type: "outQualMate", value: () => 0 },
  { type: "points", value: () => 1 },
  { type: "clean", value: () => 0 },
];
const LABELS = {
  finish: (v) => `Finish P${v} or better`,
  beatMate: () => "Finish ahead of your team-mate",
  outQualMate: () => "Out-qualify your team-mate",
  points: (v) => (v > 1 ? `Score ${v} points` : "Score championship points"),
  clean: () => "Clean race — no track limits, no penalty",
};
function objectiveLabel(o) {
  const f = o && Object.hasOwn(LABELS, o.type) ? LABELS[o.type] : null;
  return f ? f(o.value) : "";
}

/** api: { data() → the live career save, CHOICES, teamOf, rnd, expectedFinish, scored, cleanRace, ahead, seasonDone } —
 *  Career's own helpers, so a rule changes in one place. */
function create(api) {
  const CHOICES = api.CHOICES;
  // THE BRIEF IS A CHOICE, NOT A DEMAND. One dealt objective makes a round
  // something that happens to you; three makes it a decision — take the safe
  // points brief in a bad car, or gamble the finish brief when the car is quick.
  // The three are drawn PURELY from the seed, exactly as the single one was, and
  // the player's pick is the only stored part. That keeps settleRound's invariant
  // intact: it recomputes the brief rather than reading `career.obj`, so the
  // settlement can never disagree with what the hub showed, and it still cannot
  // be rerolled by reloading.
  //
  // INDEX 0 IS THE LEGACY DRAW. The choices start at the kind a single-brief save
  // was dealt and walk forward through KINDS, so a save with no pick — every save
  // written before this existed — keeps precisely the brief it already had.
  function objectiveAt(r, i) {
    const career = api.data();
    const team = api.teamOf(career.team);
    const base = Math.floor(api.rnd(career.year, "obj", r) * KINDS.length);
    const kind = KINDS[(base + i) % KINDS.length];
    return { round: r, type: kind.type, value: team ? kind.value(team, api) : 0, done: null };
  }
  function objectiveChoices(r) {
    const out = [];
    for (let i = 0; i < CHOICES; i++) out.push(objectiveAt(r, i));
    return out;
  }
  // A pick is keyed on its round, so a stale one from an earlier round (or from
  // last season, after rollover resets the counter) reads as "unchosen" and falls
  // back to index 0 rather than silently applying to a round it was never for.
  function objectivePick(r) {
    const career = api.data();
    const p = career && career.objPick;
    return p && p.round === r ? clamp(p.i | 0, 0, CHOICES - 1) : 0;
  }
  function objectiveFor(r) { return objectiveAt(r, objectivePick(r)); }
  // Locked once the weekend is under way: quali or a sprint has already decided
  // part of what some of these briefs measure, so picking after that is choosing
  // with the answer in hand.
  function objectiveLocked() {
    const career = api.data();
    const s = career && career.season;
    return !!(s && (s.stage || s.qualiOrder || s.sprintOrder || s.startedRound === s.round));
  }
  function objective() {
    const career = api.data();
    if (!career) return null;
    if (api.seasonDone()) return null;
    const r = career.season.round;
    // A restored brief can match the round but disagree with the pick. Use the
    // same draw as settleRound and preserve a valid brief without writing (#7366).
    const picked = objectiveFor(r);
    const saved = career.obj;
    return saved && saved.round === r && saved.type === picked.type &&
      saved.value === picked.value && saved.done === null ? saved : picked;
  }
  function objectiveMet(o, ctx) {
    switch (o.type) {
      // #9051: an unclassified DNF or a DSQ did not finish, whatever its order slot.
      case "finish": return !ctx.player.dsq && api.scored(ctx.player) && ctx.pos <= o.value;
      case "points": return ctx.pts >= o.value;
      case "clean": return api.cleanRace(ctx.player);
      // #9098: the same gate — a player out of the race only "beats" a mate who is also out.
      case "beatMate": return !ctx.player.dsq && api.scored(ctx.player) && api.ahead(ctx.pos, ctx.matePos, /* nil */ false, ctx.mate);
      case "outQualMate": return !ctx.mate || (ctx.player.gridPos || 99) < (ctx.mate.gridPos || 99);
      default: return false;
    }
  }
  return { objective, objectiveFor, objectiveLabel, objectiveMet, objectiveChoices, objectivePick, objectiveLocked };
}

return { create, objectiveLabel };
})();
Object.freeze(CareerObjectives);
