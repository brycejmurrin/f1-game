/* Apex 26 — the Daily Challenge chip in the Time Trial circuit picker. */
const SelectDaily = Object.freeze((function () {
  "use strict";

  function mount(bar, daily, fmtTime, activate) {
    const p = daily.plan(), done = daily.today(), current = daily.current();
    const selected = !!current && current.day === p.day && current.class === "standard";
    const b = document.createElement("button");
    b.type = "button";
    b.className = "sel-chip" + (selected ? " active" : "");
    b.id = "sel-daily";
    const extraBits = [typeof LoadingCard !== "undefined" ? LoadingCard.wxWord(p.weather) : p.weather.toUpperCase(), p.tod.toUpperCase()];
    if (done && done.best != null) extraBits.push("ALL SETUPS ★ " + fmtTime(done.best));
    b.textContent = (selected ? "DAILY STANDARD" : "TODAY'S CHALLENGE") + " · " + p.trackName.toUpperCase();
    const extra = document.createElement("span");
    extra.textContent = " · " + extraBits.join(" · ");
    b.appendChild(extra);
    b.setAttribute("aria-label", "Today's challenge, Daily Standard, fixed McLaren · " + p.trackName + " · " + extraBits.join(" · "));
    Dom.paintPressed(b, selected);
    b.title = "Today's challenge (" + p.day + ", local date): fixed McLaren works build and physics; input assists are recorded separately";
    b.onclick = (e) => { e.stopPropagation(); activate(); };
    bar.insertBefore(b, bar.firstChild);
  }

  function clearSelection(bar, daily) {
    const chip = bar?.querySelector("#sel-daily");
    if (!chip) return;
    chip.classList.remove("active");
    Dom.paintPressed(chip, false);
    chip.firstChild.nodeValue = "TODAY'S CHALLENGE · " + daily.plan().trackName.toUpperCase();
  }

  return { mount, clearSelection };
})());
