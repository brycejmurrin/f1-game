/* Apex 26 — HUD DAMAGE CHIP: paints Damage (js/race/damage.js) on #hud-damage,
   a small car-outline glyph whose parts are tinted by level, with a short
   text fallback ("FW L 40%") and an aria-label in words. DISPLAY ONLY, like
   the record it draws: nothing here is read back by the game.

   Shown only while some part is past Damage.SHOW. Hidden in MINIMAL, under a
   broadcast camera and by DISPLAY › HUD › DAMAGE (css/hud.css). Writes only
   on change (levels and spoken percentages quantized). */
const HudDamage = (function () {
  "use strict";

  const PARTS = [["fwL", "FW L", "front wing left"], ["fwR", "FW R", "front wing right"],
    ["rw", "RW", "rear wing"], ["floor", "FLR", "floor"]];

  /** 0 none … 3 severe. */
  function level(v) { return v >= 0.75 ? 3 : v >= 0.45 ? 2 : v >= 0.15 ? 1 : 0; }

  function worstPart(r) {
    let best = -1, bv = 0;
    for (let i = 0; i < PARTS.length; i++) { const v = r[PARTS[i][0]]; if (v > bv) { bv = v; best = i; } }
    return bv >= 0.15 ? best : -1;
  }

  /** Text fallback: the worst part in a few characters, + SUSP for a knock. */
  function text(r, best = r ? worstPart(r) : -1, separator = " ") {
    if (!r) return "";
    const t = best >= 0 ? PARTS[best][1] + " " + tenth(r[PARTS[best][0]]) * 10 + "%" : "";
    return r.knock ? (t ? t + separator + "SUSP" : "SUSP") : t;
  }
  /** Screen-reader label: every damaged part in words. */
  function label(r) {
    const out = [];
    if (r) for (let i = 0; i < PARTS.length; i++) {
      const v = r[PARTS[i][0]];
      if (v >= 0.15) out.push(PARTS[i][2] + " " + tenth(v) * 10 + "%");
    }
    if (r && r.knock) out.push(I18n.t("hud.damage.knock", null, "suspension knock"));
    return I18n.t("hud.damage.label", { parts: out.length ? out.join(", ") : I18n.t("hud.damage.none", null, "none") }, "Car damage: {parts}");
  }

  // Below the first tint nothing is spoken, even if the damage rounds to 10%.
  function tenth(v) { return v >= 0.15 ? Math.round(v * 10) : 0; }

  /** el = #hud-damage; r = Damage.get(player) or null. Returns shown. */
  function paint(el, r, show) {
    if (!el) return false;
    const on = !!(r && show);
    if (el.hidden === on) el.hidden = !on;
    if (!on) return false;
    const best = worstPart(r);
    // The diagram, worst-part text and spoken list can change independently.
    // Base 4 for tint levels, base 11 for spoken tenths (0 through 10).
    const worst = best < 0 ? 0 : r[PARTS[best][0]];
    const knock = r.knock ? 1 : 0;
    let diagram = knock, spoken = knock;
    for (let i = 0; i < PARTS.length; i++) {
      const key = PARTS[i][0];
      diagram = diagram * 4 + level(r[key]);
      spoken = spoken * 11 + tenth(r[key]);
    }
    if (el._dmgDiagram !== diagram) {
      el._dmgDiagram = diagram;
      el.toggleAttribute?.("data-damage-severe", r.knock || level(worst) === 3);
      function tint(key, value) {
        el.querySelector('[data-part="' + key + '"]')?.setAttribute("data-lvl", String(value));
      }
      for (const [key] of PARTS) tint(key, level(r[key]));
      tint("knock", r.knock ? 3 : 0);
    }
    // A side swap can change the text even at equal rounded damage.
    const summary = best * 22 + tenth(worst) * 2 + knock;
    if (el._dmgText !== summary) {
      el._dmgText = summary;
      const t = el.querySelector("[data-dmg-text]");
      if (t) t.textContent = text(r, best, "\n");
    }
    const lang = I18n.lang();
    if (el._dmgSpoken !== spoken || el._dmgLang !== lang) {
      el._dmgSpoken = spoken;
      el._dmgLang = lang;
      el.setAttribute("aria-label", label(r));
    }
    return true;
  }

  // The chip, looked up once (index.html owns it; re-looked-up if replaced).
  let _el = null;
  /** js/ui/hud.js updateHud's ONE call, at the HUD's 10 Hz tick. */
  function sync(player) {
    if (typeof Damage === "undefined" || typeof document === "undefined") return false;
    if (!_el || !_el.isConnected) _el = document.getElementById("hud-damage");
    const r = player ? Damage.get(player) : null;
    const show = Damage.worst(r) > Damage.SHOW;
    // ARRANGE HUD unhides the chip as a sample box; the race tick must not re-hide it under the editor (#5256).
    if (!show && _el && !_el.hidden && document.body.hasAttribute("data-hud-arrange")) return false;
    return paint(_el, r, show);
  }

  // label stays module-local (paint owns aria-label; tests pin paint/level/text).
  return Object.freeze({ paint, sync, level, text });
})();
