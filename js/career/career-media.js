/* Apex 26 — CareerMedia: post-race press — one question, three answers (#13577).
 * Logic only: trigger rules, seeded copy, bounded rep/rival/mate effects. */
"use strict";
const CareerMedia = (function () {

  const REP_MIN = 0, REP_MAX = 100;
  const HEAT_MIN = -50, HEAT_MAX = 50;
  const MATE_MIN = -50, MATE_MAX = 50;

  function sessionContacts() {
    return typeof Career !== "undefined" && Career.mediaSessionContacts
      ? Career.mediaSessionContacts() : new Set();
  }

  function rivalDriverId(career) {
    if (!career || !career.deal || !career.deal.goal) return null;
    const g = career.deal.goal;
    return g.type === "beatRival" && typeof g.value === "string" ? g.value : null;
  }

  function bumpStat(obj, key, delta, lo, hi) {
    if (!obj || !delta || typeof obj[key] !== "number" || !Number.isFinite(obj[key])) return;
    obj[key] = Math.max(lo, Math.min(hi, obj[key] + delta));
  }

  /** Round facts for triggers and copy (pure; no save writes). */
  function roundFacts(career, settlement, player) {
    if (!career || !settlement || !player) return null;
    const round = (career.season.round | 0) - 1;
    if (round < 0) return null;
    const pos = settlement.pos | 0;
    const matePos = settlement.matePos | 0;
    const rivalId = rivalDriverId(career);
    const rivalContact = !!(rivalId && sessionContacts().has(rivalId));
    const retired = !!player.retired || !!settlement.dnf;
    const ordersRefused = matePos > 0 && pos > 0 && pos < matePos && (career.seat | 0) > 0;
    return {
      round, pos, win: pos === 1, podium: pos >= 1 && pos <= 3, retired, rivalId, rivalContact, ordersRefused,
    };
  }

  function notable(facts) {
    if (!facts) return false;
    return facts.win || facts.podium || facts.retired || facts.rivalContact || facts.ordersRefused;
  }

  function alreadyDone(career, round) {
    // Strict: null = no card answered yet, and `| 0` read it as round 0, the first race (#14745).
    return career && career.mediaRound === round;
  }

  function shouldOffer(career, settlement, player) {
    if (typeof Career === "undefined" || !Career.inCareer()) return false;
    const facts = roundFacts(career, settlement, player);
    if (!facts || alreadyDone(career, facts.round) || !notable(facts)) return false;
    return true;
  }

  const POOL = [
    {
      id: "win",
      match: (f) => f.win,
      question: "The paddock wants a word after that win. What is your message?",
      measured: { rep: 1 },
      bold: { rep: 1, rivalHeat: 1 },
      deflect: { rep: -1 },
    },
    {
      id: "podium",
      match: (f) => f.podium && !f.win,
      question: "You were on the podium today. How do you frame it for the press?",
      measured: { rep: 1 },
      bold: { rep: 1, mateRel: -1 },
      deflect: { rep: -1 },
    },
    {
      id: "retired",
      match: (f) => f.retired,
      question: "You did not see the chequered flag. What do you tell the media?",
      measured: { rep: 1 },
      bold: { rep: -1, rivalHeat: 1 },
      deflect: { rep: 1, mateRel: 1 },
    },
    {
      id: "rival-contact",
      match: (f) => f.rivalContact,
      question: "There was contact with your rival out there. Your response?",
      measured: { rep: 1, rivalHeat: -1 },
      bold: { rep: 1, rivalHeat: 1 },
      deflect: { rep: -1 },
    },
    {
      id: "team-orders",
      match: (f) => f.ordersRefused,
      question: "Your team-mate says you ignored team orders. What is your line?",
      measured: { rep: 1, mateRel: -1 },
      bold: { rep: 1, rivalHeat: 1 },
      deflect: { rep: -1, mateRel: 1 },
    },
  ];

  function pickQuestion(facts, rnd) {
    const eligible = POOL.filter((q) => q.match(facts));
    if (!eligible.length) return null;
    const i = Math.floor(rnd(facts.round, "media", "q") * eligible.length);
    const card = eligible[Math.min(i, eligible.length - 1)];
    return {
      id: card.id,
      question: card.question,
      answers: {
        measured: { label: "Measured", effects: card.measured },
        bold: { label: "Bold", effects: card.bold },
        deflect: { label: "Deflect", effects: card.deflect },
      },
    };
  }

  function packageOffer(career, settlement, player, rnd) {
    const facts = roundFacts(career, settlement, player);
    if (!facts || !notable(facts)) return null;
    const q = pickQuestion(facts, rnd);
    if (!q) return null;
    return { facts, question: q };
  }

  function applyEffects(career, effects) {
    if (!career || !effects) return { rep: 0, rivalHeat: 0, mateRel: 0 };
    const before = { rep: career.rep, rivalHeat: career.rivalHeat, mateRel: career.mateRel };
    if (typeof effects.rep === "number") {
      career.rep = Math.max(REP_MIN, Math.min(REP_MAX, career.rep + effects.rep));
    }
    bumpStat(career, "rivalHeat", effects.rivalHeat, HEAT_MIN, HEAT_MAX);
    bumpStat(career, "mateRel", effects.mateRel, MATE_MIN, MATE_MAX);
    return {
      rep: career.rep - before.rep,
      rivalHeat: typeof career.rivalHeat === "number" ? career.rivalHeat - (before.rivalHeat || 0) : 0,
      mateRel: typeof career.mateRel === "number" ? career.mateRel - (before.mateRel || 0) : 0,
    };
  }

  /** Answer key: measured | bold | deflect | skip */
  function resolve(career, offer, answerKey, persist) {
    if (!career || !offer || !offer.facts) return null;
    const round = offer.facts.round | 0;
    if (alreadyDone(career, round)) return { round, skipped: true, duplicate: true };
    let delta = { rep: 0, rivalHeat: 0, mateRel: 0 };
    if (answerKey !== "skip" && offer.question && offer.question.answers[answerKey]) {
      delta = applyEffects(career, offer.question.answers[answerKey].effects);
    }
    career.mediaRound = round;
    if (typeof persist === "function") persist();
    return { round, answer: answerKey, delta, skipped: answerKey === "skip" };
  }

  return Object.freeze({
    rivalDriverId, roundFacts, notable, alreadyDone, shouldOffer,
    pickQuestion, packageOffer, applyEffects, resolve, POOL,
  });
})();