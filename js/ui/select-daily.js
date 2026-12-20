/* Apex 26 — the Daily Challenge chip in the Time Trial circuit picker. */
const SelectDaily = Object.freeze((function () {
  "use strict";

  // A staged Weekly Cup or Evening Run names itself; the Daily keeps its two labels (#14000).
  const KINDS = { weekly: ["WEEKLY CUP", "Weekly Cup", "This week's cup ("], evening: ["EVENING RUN", "Evening Run", "Tonight's run ("] };
  const kindOf = (p) => p && (p.weekly ? KINDS.weekly : p.evening ? KINDS.evening : null);

  // Caption, detail span, label and title all from one plan, so a cleared chip never keeps a variant's words.
  function paint(b, p, selected, done, fmtTime) {
    const kind = kindOf(p);
    b.classList.toggle("active", selected);
    const extraBits = [typeof LoadingCard !== "undefined" ? LoadingCard.wxWord(p.weather) : p.weather.toUpperCase(), p.tod.toUpperCase()];
    if (kind && p.laps) extraBits.push(p.laps + " LAPS");
    if (!kind && done && done.best != null) extraBits.push("ALL SETUPS ★ " + fmtTime(done.best));
    b.textContent = (kind?.[0] || (selected ? "DAILY STANDARD" : "TODAY'S CHALLENGE")) + " · " + p.trackName.toUpperCase();
    const extra = document.createElement("span");
    extra.textContent = " · " + extraBits.join(" · ");
    b.appendChild(extra);
    b.setAttribute("aria-label", (kind ? kind[1] : "Today's challenge, Daily Standard")
      + ", fixed McLaren · " + p.trackName + " · " + extraBits.join(" · "));
    Dom.paintPressed(b, selected);
    b.title = (kind ? kind[2] + (p.week || p.day) : "Today's challenge (" + p.day) + ", local date): fixed McLaren works build and physics; input assists are recorded separately";
  }

  let fmt = (t) => String(t);
  function mount(bar, daily, fmtTime, activate) {
    fmt = fmtTime;
    const current = daily.current();
    const b = document.createElement("button");
    b.type = "button";
    b.className = "sel-chip";
    b.id = "sel-daily";
    paint(b, current || daily.plan(), !!current && current.class === "standard", daily.today(), fmtTime);
    b.onclick = (e) => { e.stopPropagation(); activate(); };
    bar.insertBefore(b, bar.firstChild);
  }

  function clearSelection(bar, daily) {
    const chip = bar?.querySelector("#sel-daily");
    if (chip) paint(chip, daily.plan(), false, daily.today(), fmt);
  }

  return { mount, clearSelection };
})());
