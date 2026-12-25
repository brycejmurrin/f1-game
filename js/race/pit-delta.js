/* Apex 26 — PIT-WALL DELTA (#13582): the signed seconds behind the STRATEGY
   panel's UNDERCUT and COVER cues, and the three radio replies that answer them.

   READS ONLY what the models already own — the stop's loss (G.pits.estimate(c)
   .lossS), tyre wear and laps left (G.tyres.spent / lapsLeft) and the gap chips'
   time-at-a-line gap (js/ui/hud-strategy.js measures it and hands it in). It
   never touches physics or the AI: the only writes are the player's own pit
   call (G.pits.arm) and the plan pin (G.pits.setPinnedStops), the same two
   doors SETTINGS › RACE and __apex.pit already use.

   Both forecasts judge at the LATER stopper's pit exit (same moment on track).
   Pit loss cancels head-to-head; each side then pays COLD_OUTLAP_S for the cold
   out-lap on fresh rubber.

   UNDERCUT vs the car AHEAD (undercutDelta): we box now, the rival stays out up
   to MAX_LAPS laps (its laps left, at least one). We lose COLD_OUTLAP_S on our
   out-lap; the rival keeps wearing. Positive seconds: fresh-tyre gain
   (rival wear × PACE_PER_WEAR_S a lap) beats the gap plus our cold out-lap.

   OVERCUT vs the car BEHIND (overcutDelta): it boxes, we stay out up to
   MAX_LAPS laps (our laps left, at least one). It pays COLD_OUTLAP_S; we bleed
   wear × PACE_PER_WEAR_S a lap. Positive: the gap plus its cold out-lap beats
   our wear cost — we keep the place by staying out.

   Both are live only while the rival is within one pit loss (the cues' own
   window) and the plan still has a stop; recomputed at most once per sector
   (sectorKey + createGate). Pure, unit-tested in tests/unit/hud-strategy.test.mjs.

   THE PIN: STAY OUT and COVER re-pin the plan's stop count only when the
   player ALREADY pinned one (G.pits.pinnedStops() != null): the pin is the
   per-circuit SETTINGS › RACE choice and persists, so a radio tap refreshes
   that choice and never turns AUTO into a saved count. */
const PitDelta = (function () {
  "use strict";

  const PACE_PER_WEAR_S = 2.5;   // lap time a whole set's life of wear costs (s / lap)
  const COLD_OUTLAP_S = 1.0;     // what a cold set costs on its out-lap (s)
  const MAX_LAPS = 3;            // how far ahead either call looks
  const ACTIONS = Object.freeze(["box", "stay", "cover"]);

  const fin = (v) => typeof v === "number" && Number.isFinite(v);
  const r1 = (v) => Math.round(v * 10) / 10 || 0;   // || 0: never "-0.0"
  const lapsOf = (left) => fin(left) ? Math.max(1, Math.min(MAX_LAPS, Math.round(left))) : 1;

  /** Signed undercut seconds vs the car ahead, or null when no fight is live. */
  function undercutDelta(o) {
    if (!o || !o.hasRival || o.rivalInPit || o.rivalLapped || !o.stopLeft) return null;
    if (!(o.gapS > 0) || !(o.lossS > 0) || o.gapS > o.lossS) return null;
    const laps = lapsOf(o.rivalLapsLeft);
    const gain = Math.max(0, fin(o.rivalWear) ? o.rivalWear : 0) * PACE_PER_WEAR_S * laps;
    return { s: r1(gain - o.gapS - COLD_OUTLAP_S), laps };
  }
  /** Signed overcut seconds vs the car behind (and the laps to stay out), or null. */
  function overcutDelta(o) {
    if (!o || !o.hasBehind || o.behindInPit || !o.stopLeft) return null;
    if (!(o.gapS > 0) || !(o.lossS > 0) || o.gapS > o.lossS) return null;
    const laps = lapsOf(o.myLapsLeft);
    const cost = Math.max(0, fin(o.myWear) ? o.myWear : 0) * PACE_PER_WEAR_S * laps;
    return { s: r1(o.gapS + COLD_OUTLAP_S - cost), laps };
  }
  /** "+1.8 s" / "−0.4 s" (a true minus sign: a hyphen reads as a dash at --fs-micro). */
  function fmt(s) {
    if (!fin(s)) return "--";
    return (s >= 0 ? "+" : "\u2212") + Math.abs(s).toFixed(1) + " s";
  }
  /** One number per sector of a race: lap × 3 + sector index (0-2). */
  function sectorKey(lap, idx) {
    return (fin(lap) ? Math.max(0, Math.floor(lap)) : 0) * 3 + (fin(idx) ? Math.max(0, Math.min(2, Math.floor(idx))) : 0);
  }
  /** due(key) is true the first time it sees a sector key, false after; reset() forgets. */
  function createGate() {
    let seen = null;
    return {
      due(key) { if (key === seen) return false; seen = key; return true; },
      reset() { seen = null; },
    };
  }
  /** The reply strip shows only while a delta is live. */
  const live = (uc, oc) => !!(uc || oc);
  /** Between sector repaints (#14135 P1): forget a painted delta whose fight is
   *  gone (our own stop done, the rival changed or out of reach, a red flag),
   *  hide its row, and show the strip only while one is live and we are not
   *  mid-stop. dl: the panel's { uc, oc, ucWho, ocWho }; uc/oc: this tick's
   *  deltas; nodes: its ucdRow/ocdRow/replyRow. True when a delta went. */
  function settle(dl, uc, oc, ahead, behind, nodes, mid) {
    let gone = false;
    if (dl.uc && (!uc || dl.ucWho !== ahead)) { dl.uc = dl.ucWho = null; nodes.ucdRow.hidden = gone = true; }
    if (dl.oc && (!oc || dl.ocWho !== behind)) { dl.oc = dl.ocWho = null; nodes.ocdRow.hidden = gone = true; }
    const hide = mid || !live(dl.uc, dl.oc);
    if (nodes.replyRow.hidden !== hide) nodes.replyRow.hidden = hide;
    return gone;
  }

  /** One radio reply. ctx: { plan: PitLane.planInfo row, laps, who }. Returns
   *  { ok, action } — the pit/plan act done; the engineer says the line. */
  function apply(action, G, player, ctx) {
    const pits = G && G.pits;
    if (!pits || !player || ACTIONS.indexOf(action) < 0) return { ok: false, action };
    // The plan is re-read at the tap (#14135 P1): a strip painted before our own
    // stop must never arm a second one. No stop left: nothing done, nothing said.
    if (pits.planInfo) {
      const now = pits.planInfo(player);
      if (!now || now.next == null) return { ok: false, action, stale: true };
      ctx = { ...ctx, plan: now };
    }
    const stops = ctx && ctx.plan && fin(ctx.plan.stops) && ctx.plan.stops > 0 ? ctx.plan.stops : null;
    const pinned = pits.pinnedStops ? pits.pinnedStops() : null;   // never create a persistent pin (see THE PIN)
    const pin = () => { if (stops != null && pinned != null && pits.setPinnedStops) pits.setPinnedStops(stops); };
    let ok = true;
    if (action === "box") ok = !!(pits.arm && pits.arm(player, true));
    else if (action === "cover") { pin(); ok = !!(pits.arm && pits.arm(player, true)); }
    // STAY OUT past the entry line: the lane refuses the disarm (#14136 P2), so the reply is NEGATIVE.
    else if (player.pitState === "lane" || player.pitState === "box") ok = false;
    else { if (player.pitArmed && pits.arm) pits.arm(player, false); pin(); }
    return { ok, action };
  }

  /** apply() then the engineer's one line (RaceEngineer.confirm): COPY, or
   *  NEGATIVE when the lane refused. engineer.js loads just before this file in
   *  LAZY_RACE_SESSION (tools/manifest.cjs), so it is always there with PitDelta. */
  function answer(action, G, player, ctx) {
    const res = apply(action, G, player, ctx);
    if (res.stale) return res;
    RaceEngineer.confirm(G, action, { who: ctx && ctx.who || "", laps: ctx && ctx.laps || 0, refused: !res.ok });
    return res;
  }

  return Object.freeze({ PACE_PER_WEAR_S, COLD_OUTLAP_S, MAX_LAPS, ACTIONS,
    undercutDelta, overcutDelta, fmt, sectorKey, createGate, live, settle, apply, answer });
})();
