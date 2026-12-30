/* Apex 26 — RivalHeat: the contract rival's grudge against the player (#13592).
 * Save side: career.rivalHeat (−50..50, the CareerMedia range: one stat, two writers) rises when
 * the rival beats you or you touch, falls when you beat them, halves each winter.
 * Race side: mul() is a bounded defend/attack factor for THAT ONE AI car against the PLAYER only;
 * a pure read of the save (no draw), so a seeded race stays deterministic. Never touches the player. */
"use strict";
const RivalHeat = (function () {
  const MIN = -50, MAX = 50;
  const AHEAD = 6;        // the rival finished ahead of you
  const BEHIND = -3;      // you finished ahead of the rival
  const CONTACT = 8;      // you touched this race (Career.mediaSessionContacts)
  const BRIEF = 10;       // a new contract rival starts warm
  const WINTER = 0.5;     // rollover keeps half
  const DEFEND_MAX = 0.25; // defendPull magnitude ×1..1.25 at full heat
  const ATTACK_MAX = 0.2;  // otWant margin ×1..0.8 at full heat (attacks sooner)

  const clamp = M4.clamp;
  const num = (v) => (typeof v === "number" && Number.isFinite(v) ? v : 0);

  function rivalId(career) {
    const g = career && career.deal && career.deal.goal;
    return g && g.type === "beatRival" && typeof g.value === "string" ? g.value : null;
  }
  function carId(car) {
    return car && car.team && car.team.id && Number.isInteger(car.seat) ? car.team.id + ":" + car.seat : null;
  }
  function heat(career) { return clamp(num(career && career.rivalHeat), MIN, MAX); }

  // Settle one race. facts: {pos, rivalPos, contact}; 0 = not classified/not on the grid.
  // Returns the applied delta. A changed rival (new contract) resets to BRIEF first.
  function settle(career, facts) {
    if (!career || !facts) return 0;
    const id = rivalId(career);
    if (!id) return 0;
    if (career.rivalHeatId !== id) {
      // No earlier rival: keep media answers given before the first race. A swapped rival starts clean.
      career.rivalHeat = career.rivalHeatId ? BRIEF : Math.max(heat(career), BRIEF);
      career.rivalHeatId = id;
    }
    const before = heat(career);
    let d = 0;
    if (facts.pos > 0 && facts.rivalPos > 0) d += facts.rivalPos < facts.pos ? AHEAD : BEHIND;
    if (facts.contact) d += CONTACT;
    career.rivalHeat = clamp(before + d, MIN, MAX);
    return career.rivalHeat - before;
  }
  // Career.scored's gate: a retired or DSQ car has no finishing position to compare.
  const classified = (c) => !!c && !c.dsq && (c.classified != null ? !!c.classified : !c.retired);
  // The facts settleRound needs, from its finishing order and the session contacts.
  function factsFrom(career, order, player, contacts) {
    const id = rivalId(career);
    const pos = classified(player) ? order.indexOf(player) + 1 : 0;
    let rivalPos = 0;
    if (id) for (let i = 0; i < order.length; i++) if (order[i] !== player && carId(order[i]) === id) { rivalPos = classified(order[i]) ? i + 1 : 0; break; }
    return { pos, rivalPos, contact: !!(id && contacts && contacts.has(id)) };
  }
  function rollover(career) {
    if (!career) return;
    career.rivalHeat = Math.trunc(heat(career) * WINTER);
  }

  // Hot path (per AI car per tick, only when the other car is the player): no allocation.
  let _key = null, _team = null, _seat = -1;
  function heat01(team, seat) {
    if (typeof Career === "undefined" || !Career.inCareer()) return 0;
    const c = Career.data();
    const id = rivalId(c);
    if (!id) return 0;
    if (id !== _key) {
      _key = id;
      const at = id.lastIndexOf(":");
      _team = at > 0 ? id.slice(0, at) : null;
      _seat = at > 0 ? Number(id.slice(at + 1)) : -1;
    }
    if (!team || team.id !== _team || seat !== _seat) return 0;
    // A rival signed since the last settle has not inherited the old one's grudge: it races at BRIEF.
    return (c.rivalHeatId === id ? clamp(num(c.rivalHeat), 0, MAX) : BRIEF) / MAX;
  }
  // kind "defend": ×1..1+DEFEND_MAX; kind "attack": ×1..1−ATTACK_MAX (a pass margin). Else 1.
  function mul(team, seat, kind) {
    const h = heat01(team, seat);
    if (!h) return 1;
    return kind === "defend" ? 1 + DEFEND_MAX * h : kind === "attack" ? 1 - ATTACK_MAX * h : 1;
  }

  // AiDrive's racecraft ctx (team, seat, other): only against the PLAYER.
  function vs(ctx, kind) {
    const o = ctx.other;
    return o && o.human ? mul(ctx.team, ctx.seat, kind) : 1;
  }

  return Object.freeze({
    MIN, MAX, AHEAD, BEHIND, CONTACT, BRIEF, WINTER, DEFEND_MAX, ATTACK_MAX,
    rivalId, carId, heat, settle, factsFrom, rollover, heat01, mul, vs,
  });
})();
