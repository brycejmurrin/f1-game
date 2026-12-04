/* Apex 26 — HUD DAMAGE CHIP: paints Damage (js/race/damage.js) on #hud-damage,
   a small car-outline glyph whose parts are tinted by level, with a short
   text fallback ("FW L 40%") and an aria-label in words. DISPLAY ONLY, like
   the record it draws: nothing here is read back by the game.

   Shown only while some part is past Damage.SHOW. Hidden in MINIMAL, under a
   broadcast camera and by DISPLAY › HUD › DAMAGE (css/hud.css). Writes only
   on change (levels quantized), so a steady state costs one compare a frame. */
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
    const t = best >= 0 ? PARTS[best][1] + " " + Math.round(r[PARTS[best][0]] * 10) * 10 + "%" : "";
    return r.knock ? (t ? t + separator + "SUSP" : "SUSP") : t;
  }
  /** Screen-reader label: every damaged part in words. */
  function label(r) {
    const out = [];
    if (r) for (let i = 0; i < PARTS.length; i++) {
      const v = r[PARTS[i][0]];
      if (v >= 0.15) out.push(PARTS[i][2] + " " + Math.round(v * 10) * 10 + "%");
    }
    if (r && r.knock) out.push(I18n.t("hud.damage.knock", null, "suspension knock"));
    return I18n.t("hud.damage.label", { parts: out.length ? out.join(", ") : I18n.t("hud.damage.none", null, "none") }, "Car damage: {parts}");
  }

  // Quantized signature of what is drawn; a repaint only when it changes.
  // Every part's tenth, not only the worst one's: the label names each part's
  // percent, so a non-worst part moving 10 % within its level left it stale.
  function sig(r) {
    return r ? level(r.fwL) + level(r.fwR) * 4 + level(r.rw) * 16 + level(r.floor) * 64 + (r.knock ? 256 : 0)
      + (Math.round(r.fwL * 10) + Math.round(r.fwR * 10) * 11 + Math.round(r.rw * 10) * 121 + Math.round(r.floor * 10) * 1331) * 512 : -1;
  }

  /** el = #hud-damage; r = Damage.get(player) or null. Returns shown. */
  function paint(el, r, show) {
    if (!el) return false;
    const on = !!(r && show);
    if (el.hidden === on) el.hidden = !on;
    if (!on) return false;
    const best = worstPart(r);
    const s = sig(r) * (PARTS.length + 1) + best;
    if (el._dmgSig === s) return true;
    el._dmgSig = s;
    el.toggleAttribute?.("data-damage-severe", r.knock || (best >= 0 && level(r[PARTS[best][0]]) === 3));
    for (let i = 0; i < PARTS.length; i++) {
      const p = el.querySelector('[data-part="' + PARTS[i][0] + '"]');
      if (p) p.setAttribute("data-lvl", String(level(r[PARTS[i][0]])));
    }
    const k = el.querySelector('[data-part="knock"]');
    if (k) k.setAttribute("data-lvl", r.knock ? "3" : "0");
    const t = el.querySelector("[data-dmg-text]");
    if (t) t.textContent = text(r, best, "\n");
    el.setAttribute("aria-label", label(r));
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
