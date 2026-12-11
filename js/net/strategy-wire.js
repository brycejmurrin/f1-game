/* StrategyWire — the versioned tyre and pit payload on the reliable channel.
   Peeled from NetPlay. create() returns the codec; strategyState, applyStrategy
   and STRATEGY_VERSION stay on NetPlay. The payload's ranges, enums and nested
   validators are NetWire.STRATEGY rows (#7395 item 8); this file keeps the
   encode policy and the validate-before-mutate apply. NetWire and modelRevision
   (PhysicsConsts) are read when a packet is built or applied, so this file has
   no eval-time edge on either. The race-epoch counter stays in NetPlay: it
   numbers this peer's epochs, not the tyre payload. */
"use strict";

const StrategyWire = (function () {
  function create() {
    const STRATEGY_VERSION = 1;
    const modelRevision = () => typeof PhysicsConsts !== "undefined" ? PhysicsConsts.REVISION : "2026-09-coherence-1";
    const rows = () => NetWire.STRATEGY;
    function boundedLog(log) {
      const W = rows();
      if (!Array.isArray(log)) return [];
      if (log.length <= W.STINT_MAX) return W.log(log) || [];
      // Keep each compound's first evidence as well as the recent strip. Simply
      // taking the tail could erase a wet exemption or the second dry compound.
      const first = new Set(W.COMPOUNDS.map(code => log.findIndex(e => e && e.code === code)));
      return W.log(log.filter((e, i) => first.has(i) || i >= log.length - (W.STINT_MAX - W.COMPOUNDS.length))) || [];
    }
    const validOffset = (v) => Number.isFinite(v) && Math.abs(v) <= rows().OFFSET_MAX;
    // scalarsOnly: the 1 Hz refresh between phases. The fitted set, pending set
    // and stint log only change on a phase (pit, fit, new set), which always
    // sends the full state, so the refresh omits them — the v1 receiver keeps
    // its copy of an absent extension (applyStrategy). ~742 B/car before.
    function strategyState(c, wire, track, scalarsOnly) {
      const W = rows(), fields = {};
      for (const k of Object.keys(W.FIELDS)) if (Number.isFinite(c[k])) fields[k] = c[k];
      const d = { version: STRATEGY_VERSION, physics: modelRevision(), wire, track, fields,
        tread: c.tread, pitState: c.pitState || "none", pitArmed: !!c.pitArmed,
        pitFitted: !!c.pitFitted, tyreClass: W.tyreClass(c.tyreClass),
        compoundShortAtFinish: typeof c.compoundShortAtFinish === "boolean" ? c.compoundShortAtFinish : null,
        tyrePhysicalOffset: Number.isFinite(c.tyrePhysicalOffset) ? M4.clamp(c.tyrePhysicalOffset, -W.OFFSET_MAX, W.OFFSET_MAX) : null };
      if (!scalarsOnly) { d.tyre = W.tyre(c.tyre); d.pitNext = W.tyre(c.pitNext); d.tyreLog = boundedLog(c.tyreLog); }
      return d;
    }
    function applyStrategy(c, d) {
      if (!c || !d || d.version !== STRATEGY_VERSION || d.physics !== modelRevision() || !M4.isObj(d.fields)) return false;
      const W = rows(), tyre = W.tyre(d.tyre), next = W.tyre(d.pitNext);
      const log = d.tyreLog === undefined ? null : Array.isArray(d.tyreLog) && d.tyreLog.length <= W.STINT_MAX ? W.log(d.tyreLog) : null;
      // Extensions are optional for older v1 senders, and validate BEFORE any
      // mutation. Never merge stale pending sets/history into a newer full state.
      if ((d.tyre != null && !tyre) || (d.pitFitted !== undefined && typeof d.pitFitted !== "boolean") || (d.pitNext !== undefined && d.pitNext !== null && !next)
          || (d.tyreLog !== undefined && !log) || (d.tyreClass !== undefined && d.tyreClass !== null && !W.tyreClass(d.tyreClass))
          || (d.compoundShortAtFinish !== undefined && d.compoundShortAtFinish !== null && typeof d.compoundShortAtFinish !== "boolean")
          || (d.tyrePhysicalOffset !== undefined && d.tyrePhysicalOffset !== null && !validOffset(d.tyrePhysicalOffset))) return false;
      if (tyre) {
        c.tyre = tyre;
        c.tread = c.tyre.tread;
      } else if (Number.isInteger(d.tread) && d.tread >= 0 && d.tread <= 2) c.tread = d.tread;
      for (const [k, range] of Object.entries(W.FIELDS)) {
        if (Number.isFinite(d.fields[k])) c[k] = M4.clamp(d.fields[k], range[0], range[1]);
      }
      if (W.PIT_STATES.includes(d.pitState)) c.pitState = d.pitState;
      c.pitArmed = d.pitArmed === true;
      if (d.pitFitted !== undefined) c.pitFitted = d.pitFitted;
      if (d.pitNext !== undefined) c.pitNext = next;
      if (d.tyreClass != null) c.tyreClass = d.tyreClass;
      if (log) c.tyreLog = log;
      if (d.compoundShortAtFinish !== undefined) c.compoundShortAtFinish = d.compoundShortAtFinish;
      if (d.tyrePhysicalOffset !== undefined) c.tyrePhysicalOffset = d.tyrePhysicalOffset;
      return true;
    }
    return { strategyState, applyStrategy, STRATEGY_VERSION, modelRevision };
  }
  return { create };
})();
Object.freeze(StrategyWire);
