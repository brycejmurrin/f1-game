/* Apex 26 — HUD tyre temperature state.
   The physics model is axle-level with one shared surface temperature, so the
   HUD shows ONE fact about heat: whether the set is cold, working or hot
   against the compound's window. It paints that as a colour on the compound
   letter (data-temp on #hud-tyre, css/hud.css) — no extra cells, no number —
   AND as a glyph after the letter (❄ cold, ▲ hot; the sheet's ::after), because
   blue-vs-red is a colour-only cue. The aria-label carries all of it in words.
   Pure: no DOM until paint(). */
const HudTyres = (function () {
  "use strict";

  // Band edges as fractions of T_WINDOW around optTemp (tyre-model.js).
  // Inside ±0.55·window = working; below = cold; above = hot.
  const BAND_FRAC = 0.55;

  /** cold | ok | hot from surface temp vs the compound's window. */
  function band(ts, opt, window) {
    if (!(ts > 0) || !(opt > 0) || !(window > 0)) return "ok";
    const d = ts - opt;
    const half = window * BAND_FRAC;
    if (d < -half) return "cold";
    if (d > half) return "hot";
    return "ok";
  }

  /** Band for TyreModel.info(player) — tempS/tempOpt/tempWindow. */
  function state(info) {
    if (!info || info.tempS == null || info.tempOpt == null) return "ok";
    const win = info.tempWindow != null ? +info.tempWindow : 15;
    return band(+info.tempS, +info.tempOpt, win);
  }

  // Put the next action first so a narrow card never clips the box lap.
  function compactPlan(plan) {
    if (plan.next === undefined) return plan.text;
    if (plan.next === null) return plan.stops ? "PLAN DONE" : "NO STOP";
    if (plan.state === "soon") return "BOX NEXT LAP";
    const box = plan.state === "now" || plan.state === "cheap" ? "BOX NOW" : "BOX L" + plan.next;
    return plan.code ? box + " · " + plan.code : box;
  }

  const NAMES = {
    S: () => I18n.t("hud.tyre.name.soft", null, "Soft"),
    M: () => I18n.t("hud.tyre.name.medium", null, "Medium"),
    H: () => I18n.t("hud.tyre.name.hard", null, "Hard"),
    I: () => I18n.t("hud.tyre.name.intermediate", null, "Intermediate"),
    W: () => I18n.t("hud.tyre.name.wet", null, "Wet"),
  };

  /** The spoken twin of the chip: "Medium tyres, cold, about 5 laps left".
   *  temp ok says nothing (the normal state is not news); a worn-out set says so. */
  function label(code, temp, lapsLeft, spent) {
    const name = NAMES[code] ? NAMES[code]() : (code ? String(code) : I18n.t("hud.tyre.unknown", null, "Unknown"));
    let out = I18n.t("hud.tyre.label", { name }, "{name} tyres");
    if (temp === "cold") out += ", " + I18n.t("hud.tyre.cold", null, "cold");
    else if (temp === "hot") out += ", " + I18n.t("hud.tyre.hot", null, "hot");
    if (spent >= 1) out += ", " + I18n.t("hud.tyre.worn", null, "worn out");
    else if (lapsLeft != null && isFinite(lapsLeft)) {
      const n = Math.max(0, Math.min(99, Math.round(lapsLeft)));
      out += ", " + (lapsLeft < 0.5 ? I18n.t("hud.tyre.underLap", null, "under a lap left")
        : I18n.t("hud.tyre.lapsLeft", { n }, "about {n, plural, one {# lap} other {# laps}} left"));
    }
    return out;
  }

  function cbCuesOn() {
    return typeof A11yOpts !== "undefined" && A11yOpts.cuesOn && A11yOpts.cuesOn();
  }

  /** S/M/H/I/W chip letter when COLOURBLIND CUES is on (A11yOpts.compoundLetter). */
  function compoundChip(code) {
    const raw = code ? String(code) : "";
    if (!cbCuesOn()) return raw;
    if (typeof A11yOpts !== "undefined" && A11yOpts.compoundLetter) {
      const L = A11yOpts.compoundLetter(raw);
      if (L) return L;
    }
    return raw ? raw.charAt(0) : "-";
  }

  let _chipOf = null, _chip = null, _key = "";   // paint()'s #hud-tyre-code, cached per widget; _key = last label inputs
  /** Write data-temp on #hud-tyre; the compound letter takes the colour and
   *  the glyph. With `extra` ({code, lapsLeft, spent, plan}) also writes the
   *  aria-label (#hud-tyre is role="img", so the label is all a reader gets). */
  function paint(tyreEl, info, extra) {
    if (!tyreEl || !tyreEl.dataset) return false;
    const s = state(info);
    if (tyreEl.dataset.temp !== s) tyreEl.dataset.temp = s;
    // The chip is queried once per widget, not per 10 Hz paint: re-query only when it left the tree.
    if (tyreEl !== _chipOf || !_chip || !_chip.isConnected) { if (tyreEl !== _chipOf) _key = ""; _chipOf = tyreEl; _chip = tyreEl.querySelector ? tyreEl.querySelector("#hud-tyre-code") : null; }
    const chip = _chip;
    if (chip) {
      if (cbCuesOn() && extra && extra.code) {
        const L = compoundChip(extra.code);
        if (chip.textContent !== L) chip.textContent = L;
        if (chip.dataset && chip.dataset.compound !== L) chip.dataset.compound = L;
      } else if (chip.dataset && chip.dataset.compound != null) delete chip.dataset.compound;
    }
    if (extra && typeof tyreEl.setAttribute === "function") {
      // label() reads only these: laps round to what it speaks, so a 10 Hz paint with the same words skips it.
      const k = [I18n.lang(), extra.code, s, extra.lapsLeft == null ? "" : Math.round(extra.lapsLeft), extra.spent >= 1, extra.plan].join("|");
      if (k !== _key) {
        _key = k;
        const l = label(extra.code, s, extra.lapsLeft, extra.spent) + (extra.plan ? ", " + extra.plan : "");
        if (tyreEl.getAttribute("aria-label") !== l) tyreEl.setAttribute("aria-label", l);
      }
    }
    return true;
  }

  // BAND_FRAC / NAMES stay module-local — paint/label/band cover the chip API.
  return { band, state, label, compoundChip, compactPlan, paint };
})();
Object.freeze(HudTyres);
