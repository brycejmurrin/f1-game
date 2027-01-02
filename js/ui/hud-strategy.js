/* Apex 26 — the opt-in STRATEGY panel for GameHud.
   SETTINGS › DISPLAY › HUD › STRATEGY (js/ui/hud-elements.js, shipped off), placed by
   MOVE & SIZE (js/ui/hud-layout.js "strat"). Only in a RACE with TYRE WEAR on
   — no wear, no strategy.

   Five lines, all READ from the models that already own them:
     TYRES     the compound and the laps left at this driver's rate
               (G.tyres.lapsLeft / spent — js/physics/tyre-model.js)
     PIT LOSS  the stop's cost in seconds, caution-aware
               (G.pits.estimate(c).lossS, else lossS() — js/race/pit-lane.js)
     NEXT      the plan's next box lap and compound (G.pits.planInfo)
     UNDERCUT  a cue, shown only when the rule below says so
     COVER     the car directly BEHIND is due in on fresher rubber

   THE UNDERCUT CUE (undercut(), pure): the car directly AHEAD in race order is
   within one pit loss (gap <= lossS, so a stop now and a faster out-lap is the
   way past), on the same lap, not already stopping, on OLDER tyres (more wear
   by at least UNDERCUT_WEAR of a set's life), and the player still has a stop
   in the plan — the cue never invents a stop the race cannot pay for. The gap
   is the gap chips' own measure (js/ui/hud.js): race distance over
   max(the player's speed, 0.26 x vTop).

   THE COVER CUE (behindThreat(), pure; js/race/engineer.js shares it): our
   stop within THREAT_REACH laps on a set worn >= COVER_MIN_WEAR (coverReady),
   and the car directly BEHIND, not in the lane, within one pit loss + 2 s,
   window P<lap> due this lap or next, less worn by UNDERCUT_WEAR. Red flag:
   no loss to price, so every cue hides.

   Pure core unit-tested in tests/unit/hud-strategy.test.mjs. tick(G, player)
   is the one js/ui/hud.js call, at the 10 Hz HUD tick; the rows are built at
   runtime inside the static #hud-strat (index.html). Reads only — except the
   PIT-WALL reply (#13582): with js/race/pit-delta.js loaded it adds UNDERCUT /
   OVERCUT ±x.x s rows (once per sector) and a BOX / STAY OUT / COVER strip,
   shown only while a delta is live, whose tap is PitDelta.apply (the player's
   own pit arm / plan pin) and the engineer's COPY (RaceEngineer.confirm). */
const HudStrategy = (function () {
  "use strict";
  /** HudReadouts.inPit (loads first, tools/manifest.cjs); false in a bare unit load without it. */
  const inPit = (c) => typeof HudReadouts !== "undefined" && HudReadouts.inPit(c);

  const UNDERCUT_WEAR = 0.05;   // the rival's set must be this much more worn (share of life)
  const THREAT_REACH = 3;     // own stop must be this near
  const COVER_MIN_WEAR = 0.4; // the set's work floor before a cover counts

  /** "12 L" laps left, "GONE" past the set's life, "--" unknown. No "~": at
   *  --fs-micro on a 1x phone it read as a minus ("-12 L"; UI hunt 2026-10-29). */
  function fmtLaps(left, spent) {
    if (spent >= 1) return "GONE";
    if (!Number.isFinite(left)) return "--";
    if (left < 0.5) return "<1 L";
    return Math.max(0, Math.min(99, Math.round(left))) + " L";
  }
  /** "21 s" — a stop's cost, whole seconds (no "~", as fmtLaps). */
  function fmtLoss(s) {
    return Number.isFinite(s) && s > 0 ? Math.round(s) + " s" : "--";
  }
  /** The NEXT line from PitLane.planInfo's {next, code, stops}. */
  function fmtNext(pl) {
    if (!pl) return "--";
    if (pl.next == null) return pl.stops ? "DONE" : "NO STOP";
    return "L" + pl.next + (pl.code ? " " + pl.code : "");
  }
  /** Only PitLane's car-behind estimate can describe the pit window. */
  function fmtWindow(est) {
    if (!est || !Number.isFinite(est.lossS) || est.lossS <= 0) return "";
    if (est.gapS === undefined) return "";
    if (est.gapS === null) return "EST WINDOW --" + (est.caution ? " · CAUTION" : "");
    if (!Number.isFinite(est.gapS) || est.gapS < 0) return "";
    const margin = Math.round(est.gapS - est.lossS);
    return "EST WINDOW " + (margin >= 0 ? "+" : "") + margin + " s" + (est.caution ? " · CAUTION" : "");
  }
  /** Hysteresis in estimated laps: enter half a lap short, clear at the plan. */
  function tyresShort(left, pl, wasShort) {
    if (!Number.isFinite(left) || left < 0 || !pl || !Number.isFinite(pl.next)
      || !Number.isFinite(pl.lapsToStop) || pl.lapsToStop <= 0) return false;
    return wasShort ? left < pl.lapsToStop : left < pl.lapsToStop - 0.5;
  }
  /** The undercut rule (see the header). Every input a number or a bool. */
  function undercut(o) {
    if (!o || !o.hasRival || o.rivalInPit || o.rivalLapped || !o.stopLeft) return false;
    if (!(o.gapS > 0) || !(o.lossS > 0) || o.gapS > o.lossS) return false;
    return (o.rivalWear || 0) - (o.myWear || 0) >= UNDERCUT_WEAR;
  }
  /** Our side of the cover rule. */
  function coverReady(o) {
    if (!o || !o.stopLeft || !(o.lossS > 0)) return false;
    const lts = o.lapsToStop;
    if (!(lts >= 1) || lts > THREAT_REACH) return false;
    return (o.myWear || 0) >= COVER_MIN_WEAR;
  }
  /** The cover rule (see the header). */
  function behindThreat(o) {
    if (!coverReady(o) || !o.hasBehind || o.behindInPit) return false;
    if (!(o.gapS > 0) || o.gapS > o.lossS + 2) return false;
    const w = o.behindWindow;
    if (!w || w[0] !== "P") return false;
    const due = +w.slice(1) - (o.behindLap || 0);
    if (!(due >= 0) || due > 1) return false;
    return (o.myWear || 0) - (o.behindWear || 0) >= UNDERCUT_WEAR;
  }

  const doc = typeof document !== "undefined" ? document : null;
  let root = null, nodes = null, put = (el, v) => { if (el) el.textContent = v; };
  const last = { tyre: "", loss: "", next: "", uc: null, ucWho: null, cov: null, covWho: null };
  let short = false, shortPlayer = null, shortNext = null;
  const ctx = { hasRival: false, rivalInPit: false, rivalLapped: false, stopLeft: false, gapS: 0, lossS: 0, rivalWear: 0, myWear: 0 };
  const bctx = { hasBehind: false, behindInPit: false, stopLeft: false, gapS: 0, lossS: 0, behindWear: 0, myWear: 0, lapsToStop: null, behindWindow: "", behindLap: 0 };

  function build() {
    if (!(root ||= doc.getElementById("hud-strat"))) return false;
    try { put = Dom.writer().hText; } catch (_) { put = (el, v) => { if (el) el.textContent = v; }; }
    nodes = {};
    const row = (k, head) => {
      const el = doc.createElement("div");
      el.setAttribute("data-k", k);
      const h = doc.createElement("span"); h.textContent = head; el.appendChild(h);
      const v = doc.createElement("b"); el.appendChild(v);
      // Estimate wording wraps inside this panel instead of widening a phone HUD.
      if (k === "loss" || k === "next") { v.style.maxWidth = "24ch"; v.style.overflowWrap = "anywhere"; }
      root.appendChild(el);
      nodes[k] = v; nodes[k + "Row"] = el;
    };
    row("tyre", "TYRES"); row("loss", "PIT LOSS"); row("next", "NEXT");
    row("uc", "▲ UNDERCUT"); row("cov", "▼ COVER");
    nodes.ucRow.hidden = nodes.covRow.hidden = true;
    if (pd()) buildReply(row);
    return true;
  }
  // ---- PIT-WALL DELTA + RADIO REPLY (#13582, js/race/pit-delta.js) ----
  // Built only beside PitDelta (a bare unit load keeps the five rows). The two
  // delta rows and the BOX / STAY OUT / COVER strip recompute at most once per
  // sector; the strip shows only while a delta is live.
  const pd = () => (typeof PitDelta !== "undefined" ? PitDelta : null);
  const REPLIES = [["box", "BOX", "Box this lap"], ["stay", "STAY OUT", "Stay out"], ["cover", "COVER", "Cover the car behind"]];
  const dl = { G: null, player: null, plan: null, uc: null, oc: null, ucWho: null, ocWho: null };
  let gate = null;
  function buildReply(row) {
    row("ucd", "UNDERCUT"); row("ocd", "OVERCUT");
    nodes.ucdRow.hidden = nodes.ocdRow.hidden = true;
    const strip = doc.createElement("div");
    strip.setAttribute("data-k", "reply");
    strip.setAttribute("role", "group");
    strip.setAttribute("aria-label", I18n.t("hud.strategy.reply", null, "Radio reply"));
    strip.hidden = true;
    for (const [act, label, aria] of REPLIES) {
      const btn = doc.createElement("button");
      btn.setAttribute("type", "button");
      btn.setAttribute("data-act", act);
      btn.setAttribute("aria-label", aria);
      btn.textContent = label;
      const on = () => reply(act);
      if (btn.addEventListener) btn.addEventListener("click", on); else btn.onclick = on;
      // iOS sends no click for a second finger: with one on GAS only the touch itself can answer (#16432).
      InputHoldButtons.hudTouchTap(btn);
      strip.appendChild(btn);
      nodes["btn_" + act] = btn;
    }
    root.appendChild(strip);
    nodes.replyRow = strip;
  }
  /** A tap on the strip: the pit/plan act (PitDelta.apply), then the engineer's one-line COPY. */
  function reply(act) {
    const P = pd(), G = dl.G, player = dl.player;
    if (!P || !G || G.paused || !player || nodes.replyRow.hidden) return null;   // paused: INSTANT REPLAY owns the screen (#15945)
    return P.answer(act, G, player, { plan: dl.plan,
      who: act === "cover" && dl.ocWho ? dl.ocWho.code : "", laps: act === "stay" && dl.oc ? dl.oc.laps : 0 });
  }
  /** Once per sector: the signed deltas, their rows and the strip. Returns true when it painted. */
  function paintDelta(G, player, a, behind, left, pl, tyres) {
    const P = pd();
    if (!P || !nodes.ucd) return false;
    dl.G = G; dl.plan = pl;
    const mid = !!player.pitState && player.pitState !== "none";   // in the lane: nothing to answer (armed only: STAY OUT can still cancel)
    if (!gate) gate = P.createGate();
    if (player !== dl.player) { dl.player = player; gate.reset(); }
    // The fight is re-judged every tick; only the painted NUMBERS wait a sector.
    const uc = P.undercutDelta({ hasRival: ctx.hasRival, rivalInPit: ctx.rivalInPit, rivalLapped: ctx.rivalLapped, stopLeft: ctx.stopLeft,
      gapS: ctx.gapS, lossS: ctx.lossS, rivalWear: ctx.rivalWear, rivalLapsLeft: ctx.hasRival && tyres.lapsLeft ? tyres.lapsLeft(a) : null });
    const oc = P.overcutDelta({ hasBehind: bctx.hasBehind, behindInPit: bctx.behindInPit, stopLeft: bctx.stopLeft,
      gapS: bctx.gapS, lossS: bctx.lossS, myWear: bctx.myWear, myLapsLeft: left });
    if (!gate.due(P.sectorKey(player.lap, G.sectorIdx))) return P.settle(dl, uc, oc, a, behind, nodes, mid);
    dl.uc = uc; dl.oc = oc; dl.ucWho = uc ? a : null; dl.ocWho = oc ? behind : null;
    nodes.ucdRow.hidden = !uc;
    put(nodes.ucd, uc ? P.fmt(uc.s) + (a.code ? " " + a.code : "") : "");
    nodes.ocdRow.hidden = !oc;
    put(nodes.ocd, oc ? P.fmt(oc.s) + " · " + oc.laps + " L" + (behind.code ? " " + behind.code : "") : "");
    nodes.replyRow.hidden = mid || !P.live(uc, oc);
    return true;
  }
  const isOn = () => typeof HudElements === "undefined" || HudElements.isOn("strat");
  function set(k, v) {
    if (last[k] === v) return false;
    last[k] = v;
    put(nodes[k], v);
    return true;
  }

  /** js/ui/hud.js, once per HUD tick. Reads G; never writes a car. */
  function tick(G, player, readouts) {
    if (!doc || !player) return;
    const tyres = G.tyres, pit = G.pits;
    const race = G.state === "race" && !G.timeTrial && !G.practice && G.session !== "quali";   // PRACTICE is the G.practice flag on a race session, never G.session
    // Gate first: an off panel builds no rows (#13112).
    if (!isOn() || !race || !tyres || !tyres.on() || player.retired) { short = false; shortPlayer = null; if (gate) gate.reset(); if ((root ||= doc.getElementById("hud-strat")) && !root.hidden) root.hidden = true; return; }
    const b = doc.body;
    if (b && (b.classList.contains("hud-prof-minimal") || b.classList.contains("hud-bcam") || b.classList.contains("bc-on"))) return;
    if (!nodes && !build()) return;
    if (root.hidden) root.hidden = false;
    // A rotation in INSTANT REPLAY forces a tick over replayed poses: a paused race keeps the strip it stopped on; an online one runs on (#15945).
    if (G.paused && player === shortPlayer && !G.netPlay?.active?.()) return;
    // A caller may share reads from this same synchronous HUD tick.
    const shared = readouts && readouts.player === player ? readouts : { player };
    const spent = shared.spent !== undefined ? shared.spent : tyres.spent(player);
    const left = shared.left !== undefined ? shared.left : tyres.lapsLeft ? tyres.lapsLeft(player) : null;
    const code = (player.tyre && player.tyre.code) || "";
    let dirty = set("tyre", (code ? code + " " : "") + fmtLaps(left, spent));
    if (shared.estimate === undefined) shared.estimate = pit && pit.estimate ? pit.estimate(player) : null;
    const est = shared.estimate;
    // A null estimate (red flag, no lane) prices no stop: never the green-flag lossS() (#14135 P5).
    const lossS = est && est.lossS > 0 ? est.lossS : pit && pit.lossS && (est || !pit.estimate) ? pit.lossS() : NaN;
    const window = fmtWindow(est);
    dirty = set("loss", fmtLoss(lossS) + (window ? " · " + window : "")) || dirty;
    const pl = shared.plan !== undefined ? shared.plan : pit && pit.planInfo ? pit.planInfo(player, shared) : null;
    if (player !== shortPlayer || pl?.next !== shortNext) short = false;
    shortPlayer = player; shortNext = pl?.next;
    short = tyresShort(left, pl, short);
    dirty = set("next", fmtNext(pl) + (short ? " · EST TYRES SHORT OF L" + pl.next : "")) || dirty;
    // Both cues need a stop. Still update their rows below to clear a previous cue.
    ctx.stopLeft = pl?.next != null;
    let a, behind, vFloor;
    const ranked = ctx.stopLeft && G.ranked;
    if (ranked) {
      let i = (player.rank || 0) - 1;
      if (ranked[i] !== player) i = ranked.indexOf(player);
      if (i > 0) a = ranked[i - 1];
      if (i >= 0) behind = ranked[i + 1];
      vFloor = Math.max(player.speed || 0, (G.vTop ? G.vTop() : PaceMath.V_FALLBACK) * 0.26);
    }
    const total = G.track?.total ?? 0, gc = typeof HudReadouts !== "undefined" && HudReadouts.gaps;   // the chips' time-at-a-line clock (#5678)
    ctx.hasRival = !!a && !a.retired;
    if (ctx.hasRival) {
      const dist = (a.prog || 0) - (player.prog || 0);
      ctx.gapS = gc ? gc.gapOr(a, player, dist / vFloor) : dist / vFloor;
      ctx.rivalLapped = total > 0 && dist >= total;   // a lap or more up the road: not a fight for this place
      ctx.rivalInPit = inPit(a);
      ctx.rivalWear = tyres.spent(a);
    }
    ctx.myWear = spent;
    ctx.lossS = lossS;
    const uc = undercut(ctx);
    if (uc !== last.uc || (uc && a !== last.ucWho)) {
      last.uc = uc; last.ucWho = uc ? a : null; dirty = true;
      nodes.ucRow.hidden = !uc;
      nodes.uc.textContent = uc ? (a.code || "") : "";
    }
    bctx.hasBehind = !!behind && !behind.retired;
    bctx.stopLeft = ctx.stopLeft;
    bctx.myWear = spent;
    bctx.lossS = lossS;
    bctx.lapsToStop = Number.isFinite(pl?.lapsToStop) ? pl.lapsToStop : null;
    if (bctx.hasBehind) {
      const backDist = (player.prog || 0) - (behind.prog || 0);
      bctx.gapS = gc ? gc.gapOr(player, behind, backDist / vFloor) : backDist / vFloor;
      bctx.behindInPit = inPit(behind);
      bctx.behindWear = tyres.spent(behind);
      bctx.behindLap = behind.lap || 0;
      bctx.behindWindow = pit && pit.windowOf ? pit.windowOf(behind) : "";
    }
    const cov = behindThreat(bctx);
    if (cov !== last.cov || (cov && behind !== last.covWho)) {
      last.cov = cov; last.covWho = cov ? behind : null; dirty = true;
      nodes.covRow.hidden = !cov;
      nodes.cov.textContent = cov ? (behind.code || "") : "";
    }
    dirty = paintDelta(G, player, a, behind, left, pl, tyres) || dirty;
    if (dirty) {
      const d = dl.uc || dl.oc ? ", " + [dl.uc ? "undercut " + nodes.ucd.textContent : "", dl.oc ? "overcut " + nodes.ocd.textContent : ""].filter(Boolean).join(", ") : "";
      root.setAttribute("aria-label", I18n.t("hud.strategy.label", { tyre: last.tyre, loss: last.loss, next: last.next }, "Strategy: tyres {tyre}, pit loss {loss}, next stop {next}")
        + (uc ? ", " + I18n.t("hud.strategy.undercut", { who: a.code || I18n.t("hud.strategy.carAhead", null, "the car ahead") }, "undercut on {who}") : "")
        + (cov ? ", " + I18n.t("hud.strategy.cover", { who: behind.code || I18n.t("hud.strategy.carBehind", null, "the car behind") }, "cover from {who}") : "") + d);
    }
  }

  return Object.freeze({ UNDERCUT_WEAR, THREAT_REACH, COVER_MIN_WEAR, fmtLaps, fmtLoss, fmtNext, fmtWindow, tyresShort, undercut, coverReady, behindThreat, tick, reply });
})();
