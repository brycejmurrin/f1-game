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
    try { mountSteward(bar, daily, b); } catch (_) { /* the Steward chip is optional: the Daily chip stands alone */ }
  }

  // BEAT THE STEWARD (#13581): the day's LEARN scenario, a small chip after the Daily's. StewardDaily is
  // LAZY_UI_PRESETS: loaded on the first picker visit, then the chip lands beside the Daily chip.
  let stewardLoad = null;
  const steward = () => (typeof StewardDaily === "undefined" ? null : StewardDaily);
  function mountSteward(bar, daily, after) {
    if (!daily.game) return;
    if (!steward()) {
      stewardLoad ??= ScriptLoader.create().load(["js/race/steward-daily.js"], [], { strict: true, ready: () => !!steward() })
        .catch(() => false).finally(() => { stewardLoad = null; });
      stewardLoad.then(ok => { if (ok && after.isConnected) mountSteward(bar, daily, after); });
      return;
    }
    bar.querySelector("#sel-steward")?.remove();
    const s = StewardDaily.create(daily.game()), p = s.plan(), t = s.today(), left = s.left();
    const b = document.createElement("button");
    b.type = "button";
    b.className = "sel-chip";
    b.id = "sel-steward";
    const stars = StewardDaily.starLine(t.best);
    b.textContent = "BEAT THE STEWARD · " + p.label + " · " + stars + " · " + (left > 0 ? left + "/" + StewardDaily.MAX_ATTEMPTS + " LEFT" : "DONE");
    b.setAttribute("aria-label", "Beat the Steward, today's scenario #" + p.n + " · " + p.label + " · best " + t.best
      + " of 3 stars · " + left + " of " + StewardDaily.MAX_ATTEMPTS + " attempts left");
    b.title = p.goal + " — scored in stars against the drill's fixed targets, " + StewardDaily.MAX_ATTEMPTS + " attempts a day (" + p.day + ", local date)";
    b.onclick = async (e) => {
      e.stopPropagation();
      if (s.left() <= 0) { copyShare(s.shareText()); return; }   // done (read now, not at mount): the chip shares the result line
      b.disabled = true;
      try { await s.launch(); } finally { b.disabled = false; }
    };
    after.after(b);
  }

  // The spoiler-free result line: the share sheet where there is one, else the clipboard.
  function copyShare(text) {
    try {
      if (navigator.share) navigator.share({ text }).catch(() => {});
      else navigator.clipboard?.writeText(text).catch(() => {});
    } catch (_) { /* neither: the chip's label still shows the stars */ }
  }

  function clearSelection(bar, daily) {
    const chip = bar?.querySelector("#sel-daily");
    if (chip) paint(chip, daily.plan(), false, daily.today(), fmt);
  }

  return { mount, clearSelection };
})());
