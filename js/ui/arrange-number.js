/* ArrangeNumber: the typed value both arrange toolbars share (touch controls, HUD).
   Lazy: the toolbars' doors load it beside them, so it costs the boot nothing. */
const ArrangeNumber = (() => {
  "use strict";
  const round2 = v => Math.round(v * 100) / 100;
  /** A number input plus its unit (a % / px picker, or one fixed unit). `get(unit)` reads the value in that unit
   *  (null: mixed or auto, shown as the placeholder); `set(value, unit)` writes a typed number; `clear()` (optional)
   *  runs when the field is emptied. The input commits on change (Enter or leaving the field); `paint()` re-reads it
   *  after any other edit and never rewrites a field being typed in. The caller places both nodes. */
  function field({ key, label, units = ["%"], get, set, clear, placeholder = "Auto" }) {
    let unit = units[0];
    const input = document.createElement("input");
    input.type = "number"; input.step = "any"; input.inputMode = "decimal";
    if (key) input.dataset.k = key;
    for (const [name, value] of [["aria-label", label], ["data-arrows", "own"], ["enterkeyhint", "done"]]) input.setAttribute(name, value);
    let unitEl;
    if (units.length > 1) {
      unitEl = document.createElement("select");
      unitEl.setAttribute("aria-label", label + " unit");
      unitEl.setAttribute("data-arrows", "own");
      for (const u of units) { const o = document.createElement("option"); o.value = u; o.textContent = u; unitEl.appendChild(o); }
      unitEl.onchange = () => { unit = unitEl.value; paint(true); };
    } else {
      unitEl = document.createElement("span");
      unitEl.textContent = unit;
    }
    unitEl.setAttribute("data-unit", "");
    if (key) unitEl.dataset.k = key + "Unit";
    function paint(force = false) {
      if (unitEl.tagName === "SELECT") unitEl.value = unit;
      if (!force && document.activeElement === input) return;
      const v = get(unit);
      input.value = Number.isFinite(v) ? String(round2(v)) : "";
      input.placeholder = placeholder;
    }
    // iOS keeps focus in the field when a button is tapped, so its typed text would never commit and paint() would
    // keep skipping it: a press anywhere else blurs the field first (change commits), then that control acts.
    const away = e => { if (e.target !== input && document.activeElement === input) input.blur(); };
    input.onfocus = () => document.addEventListener("pointerdown", away, true);
    input.onblur = () => document.removeEventListener("pointerdown", away, true);
    input.onchange = () => {
      const text = String(input.value ?? "").trim(), n = Number(text);
      if (text && Number.isFinite(n)) set(n, unit);
      else if (!text && clear) clear();
      paint(true);
    };
    return { input, unitEl, paint, unit: () => unit };
  }
  /** The Step picker's choices: "" is Auto (each toolbar's shipped step). */
  const STEPS = [["", "Step: Auto"], ...[0.5, 1, 2, 5, 10].map(v => [String(v), "Step " + v])];
  return Object.freeze({ field, STEPS, round2 });
})();
